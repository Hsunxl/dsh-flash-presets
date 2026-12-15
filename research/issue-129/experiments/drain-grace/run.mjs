// 实验 3：fl_bash run_in_background 的 400ms 退出后管道排空宽限。
// 做法：把仓库 lib/fl-bash.js + lib/fl-bash/ 复制到临时目录，仅把 exitDrainTimer 的 400 改成可配置，
// 然后用真实 flash-sh.exe 与 fl_bash 工具定义（mock ctx.jobs，与 research/issue-129/test_three_features.mjs 同款）驱动：
// 根进程 node runner 立即退出，孙进程继承 stdout/stderr 写端并在 delay ms 后写尾行 TAIL:<tag>。
// 观察：作业何时结算（close 还是宽限触发强制关管）、尾输出是否被抓到、结算耗时。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');
const BIN = path.join(ROOT, 'vendor/win32-x64/flash-sh.exe');
const GRACES = (process.env.EXP3_GRACES || '100,200,400').split(',').map(Number);
const DELAYS = (process.env.EXP3_DELAYS || '0,50,100,150,200,250,300,350,400,500,800').split(',').map(Number);
const REPS = Number(process.env.EXP3_REPS || 2);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exp3-drain-'));
fs.copyFileSync(path.join(ROOT, 'lib/fl-bash.js'), path.join(tmp, 'fl-bash.js'));
fs.cpSync(path.join(ROOT, 'lib/fl-bash'), path.join(tmp, 'fl-bash'), { recursive: true });
const srcPath = path.join(tmp, 'fl-bash.js');
let src = fs.readFileSync(srcPath, 'utf8');
const re = /settleExit\(ch, code, sig, true\);\s*\}, 400\);/;
if (!re.test(src)) throw new Error('400ms drain literal not found');
src = src.replace(re, (m) => m.replace('}, 400);', '}, Number(process.env.FLB_EXIT_DRAIN_MS ?? 400));'));
fs.writeFileSync(srcPath, src);
const flBashMod = await import(pathToFileURL(srcPath).href);

const runnerJs = path.join(tmp, 'root-runner.js');
fs.writeFileSync(runnerJs, [
  "const { spawn } = require('child_process');",
  "const fs = require('fs');",
  "const [delay, tag, exitFile] = process.argv.slice(2);",
  "const c = spawn(process.execPath, [require('path').join(__dirname, 'tail-writer.js'), delay, tag], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });",
  "c.unref();",
  "process.stdout.write('ROOT:' + tag + '\\n', () => { try { fs.writeFileSync(exitFile, String(Date.now())); } catch (e) {} process.exit(0); });",
].join('\n'));
fs.writeFileSync(path.join(tmp, 'tail-writer.js'), [
  "const [delay, tag] = process.argv.slice(2);",
  "setTimeout(() => { process.stdout.write('TAIL:' + tag + '\\n', () => process.exit(0)); }, Number(delay));",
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
      const rec = { id, spec, handle, stdout: '', stderr: '', cursors: spec.output.map(() => 0), outcome: null, tStart };
      const drain = () => {
        spec.output.forEach((src, i) => {
          const r = src.read(rec.cursors[i]);
          rec.cursors[i] = r.nextOffset;
          if (r.text) {
            if (src.channel === 'stderr') rec.stderr += r.text; else rec.stdout += r.text;
          }
        });
      };
      const timer = setInterval(drain, 10);
      rec.done = handle.done.then((outcome) => {
        clearInterval(timer);
        drain();
        rec.outcome = outcome;
        rec.tDone = Date.now();
        return outcome;
      });
      records.set(id, rec);
      return id;
    },
  };
}

const cfg = flBashMod.resolveConfig({ enabled: true, approval: 'off', sandbox: 'off' }, {});
const results = [];
let seq = 0;
for (const grace of GRACES) {
  process.env.FLB_EXIT_DRAIN_MS = String(grace);
  for (const delay of DELAYS) {
    for (let rep = 0; rep < REPS; rep++) {
      const tag = 'g' + grace + '_d' + delay + '_r' + rep + '_' + (++seq);
      const exitFile = path.join(tmp, 'exit-' + tag);
      const jobs = makeMockJobs();
      const ctx = { get: (k) => (k === 'jobs' ? jobs : undefined) };
      const def = flBashMod.toolDefinition(ctx, cfg, BIN);
      const cmd = 'node "' + runnerJs.replace(/\\/g, '/') + '" ' + delay + ' ' + tag + ' "' + exitFile.replace(/\\/g, '/') + '"';
      const t0 = Date.now();
      let res;
      try {
        res = await def.execute({ command: cmd, run_in_background: true }, { callId: 'c' + seq, agent: { id: 'a1', session: { cwd: os.tmpdir() } } });
      } catch (error) {
        results.push({ grace, delay, rep, error: String(error && error.message || error) });
        continue;
      }
      const rec = jobs.records.get(res.jobId);
      const outcome = await rec.done;
      const rootExit = fs.existsSync(exitFile) ? Number(fs.readFileSync(exitFile, 'utf8')) : null;
      const row = {
        grace, delay, rep, status: outcome.status, detail: outcome.detail || '',
        tailCaptured: rec.stdout.includes('TAIL:' + tag),
        rootCaptured: rec.stdout.includes('ROOT:' + tag),
        pipeForced: /output pipes closed after process exit/.test(outcome.detail || ''),
        settleMsFromStart: rec.tDone - rec.tStart,
        settleMsFromRootExit: rootExit === null ? null : rec.tDone - rootExit,
        stdout: rec.stdout.trim(),
        stderr: rec.stderr.trim().slice(0, 200),
      };
      results.push(row);
      console.log(JSON.stringify(row));
    }
  }
}
delete process.env.FLB_EXIT_DRAIN_MS;
fs.writeFileSync(path.join(HERE, 'results.json'), JSON.stringify({ generatedAt: new Date().toISOString(), graces: GRACES, delays: DELAYS, reps: REPS, results }, null, 1));
fs.rmSync(tmp, { recursive: true, force: true });
console.log('written results.json, rows=' + results.length);
