// 实验 3B：真实 fl_bash 代码路径下 400ms 退出排空宽限的分布（含砂箱封装路径）。
// 用 mock ctx.sandbox.confine 返回 [node, root-runner.js, ...]，让 startBackgroundFlashSh 直启 node 根进程，
// 根进程派生继承 stdout/stderr 的孙进程后立即退出，孙进程延迟 delay ms 写尾行 TAIL。
// 测量 grace 100/200/400ms 下：尾输出是否被抓到、是否触发强制关管、结算时刻。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');
const GRACES = (process.env.EXP3_GRACES || '100,200,400').split(',').map(Number);
const DELAYS = (process.env.EXP3_DELAYS || '0,50,100,150,200,250,300,350,400,500,700').split(',').map(Number);
const REPS = Number(process.env.EXP3_REPS || 2);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exp3b-'));
fs.copyFileSync(path.join(ROOT, 'lib/fl-bash.js'), path.join(tmp, 'fl-bash.js'));
fs.cpSync(path.join(ROOT, 'lib/fl-bash'), path.join(tmp, 'fl-bash'), { recursive: true });
const srcPath = path.join(tmp, 'fl-bash.js');
let src = fs.readFileSync(srcPath, 'utf8');
const re = /settleExit\(ch, code, sig, true\);\s*\}, 400\);/;
if (!re.test(src)) throw new Error('400ms drain literal not found');
src = src.replace(re, (m) => m.replace('}, 400);', '}, Number(process.env.FLB_EXIT_DRAIN_MS ?? 400));'));
fs.writeFileSync(srcPath, src);
const flBashMod = await import(pathToFileURL(srcPath).href);

const rootRunner = path.join(tmp, 'root-runner.js');
fs.writeFileSync(rootRunner, [
  "const { spawn } = require('child_process');",
  "const fs = require('fs');",
  "const path = require('path');",
  "const [delay, tag, exitFile, tailFile] = process.argv.slice(2);",
  "const c = spawn(process.execPath, [path.join(__dirname, 'tail-writer.js'), delay, tag, tailFile], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });",
  "c.unref();",
  "process.stdout.write('ROOT:' + tag + '\\n', () => { try { fs.writeFileSync(exitFile, String(Date.now())); } catch (e) {} process.exit(0); });",
].join('\n'));
fs.writeFileSync(path.join(tmp, 'tail-writer.js'), [
  "const fs = require('fs');",
  "const [delay, tag, tailFile] = process.argv.slice(2);",
  "setTimeout(() => {",
  "  try { fs.writeFileSync(tailFile, String(Date.now())); } catch (e) {}",
  "  process.stdout.write('TAIL:' + tag + '\\n', () => process.exit(0));",
  "}, Number(delay));",
].join('\n'));

function makeMockJobs() {
  let seq = 0;
  const records = new Map();
  return {
    records,
    start(spec) {
      const id = 'job_' + (++seq);
      const tStart = Date.now();
      const handle = spec.run();
      const rec = { id, handle, stdout: '', stderr: '', cursors: spec.output.map(() => 0), tStart };
      const drain = () => {
        spec.output.forEach((s, i) => {
          const r = s.read(rec.cursors[i]);
          rec.cursors[i] = r.nextOffset;
          if (r.text) { if (s.channel === 'stderr') rec.stderr += r.text; else rec.stdout += r.text; }
        });
      };
      const timer = setInterval(drain, 10);
      rec.done = handle.done.then((outcome) => { clearInterval(timer); drain(); rec.outcome = outcome; rec.tDone = Date.now(); return outcome; });
      records.set(id, rec);
      return id;
    },
  };
}

const results = [];
let seq = 0;
for (const grace of GRACES) {
  process.env.FLB_EXIT_DRAIN_MS = String(grace);
  for (const delay of DELAYS) {
    for (let rep = 0; rep < REPS; rep++) {
      const tag = 'g' + grace + '_d' + delay + '_r' + rep + '_' + (++seq);
      const exitFile = path.join(tmp, 'exit-' + tag);
      const tailFile = path.join(tmp, 'tail-' + tag);
      const jobs = makeMockJobs();
      const sandboxPolicy = { resolve: () => ({ mode: 'workspace-write', workspaceRoot: tmp, sessionId: 's1' }) };
      const sandbox = {
        confine: async () => ({ argv: [process.execPath, rootRunner, String(delay), tag, exitFile, tailFile], enforcement: 'full' }),
      };
      const ctx = { get: (k) => (k === 'jobs' ? jobs : k === 'sandbox' ? sandbox : k === 'sandboxPolicy' ? sandboxPolicy : undefined) };
      const cfg = flBashMod.resolveConfig({ enabled: true, approval: 'off', sandbox: 'auto' }, {});
      const def = flBashMod.toolDefinition(ctx, cfg, path.join(ROOT, 'vendor/win32-x64/flash-sh.exe'));
      const t0 = Date.now();
      let res;
      try {
        res = await def.execute({ command: 'ignored-sandbox-argv', run_in_background: true }, { callId: 'c' + seq, agent: { id: 'a1', session: { cwd: os.tmpdir() } } });
      } catch (error) {
        const row = { grace, delay, rep, error: String((error && error.message) || error) };
        results.push(row); console.log(JSON.stringify(row)); continue;
      }
      const rec = jobs.records.get(res.jobId);
      const outcome = await rec.done;
      const rootExit = fs.existsSync(exitFile) ? Number(fs.readFileSync(exitFile, 'utf8')) : null;
      const tailAt = fs.existsSync(tailFile) ? Number(fs.readFileSync(tailFile, 'utf8')) : null;
      const row = {
        grace, delay, rep, status: outcome.status, detail: outcome.detail || '',
        rootCaptured: rec.stdout.includes('ROOT:' + tag),
        tailCaptured: rec.stdout.includes('TAIL:' + tag),
        pipeForced: /output pipes closed after process exit/.test(outcome.detail || ''),
        actualTailLagMs: rootExit !== null && tailAt !== null ? tailAt - rootExit : null,
        settleMsFromRootExit: rootExit === null ? null : rec.tDone - rootExit,
        settleMsFromStart: rec.tDone - rec.tStart,
        stdout: rec.stdout.trim(),
      };
      results.push(row);
      console.log(JSON.stringify(row));
    }
  }
}
delete process.env.FLB_EXIT_DRAIN_MS;
fs.writeFileSync(path.join(HERE, 'mechanism-results.json'), JSON.stringify({ generatedAt: new Date().toISOString(), graces: GRACES, delays: DELAYS, reps: REPS, results }, null, 1));
fs.rmSync(tmp, { recursive: true, force: true });
console.log('written mechanism-results.json rows=' + results.length);
