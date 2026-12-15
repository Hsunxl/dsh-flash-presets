#!/usr/bin/env node
/**
 * recompute_claim_b.mjs — 复算主张 A 第 2 条：`run_in_background` 误用 1 次（报错）→ 0 / 561。
 *
 * 口径：
 *   误用 = 模型把 run_in_background 参数传给一个不支持它的 shell 工具（本批是 fl_bash 老版本），
 *          宿主以 "unknown argument(s)" 拒绝、该次调用 isError=true。
 *   分母 = F 臂（F-bg-slim）的 fl_bash 调用总次数（README §3.3 的 561）。
 *
 * 数据来源（只读）：
 *   1. research/issue-129/data/clean29/results_*.jsonl → rid 到 (arm, task_id, rep) 的映射
 *   2. D:/lib/dsh-bench-v1.3.1/runs/_logs/<rid>/session 下的会话事件 → 每次工具调用的 name/arguments/callId + 对应 result 的 isError/content
 *
 * 用法：
 *   node research/issue-129/verification/recompute_claim_b.mjs
 *   node research/issue-129/verification/recompute_claim_b.mjs --runs D:/lib/dsh-bench-v1.3.1/runs --clean29 <dir>
 *
 * 退出码：0 = 与归档口径一致；1 = 不一致（会打印明细）。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLEAN29 = path.resolve(HERE, '..', 'data', 'clean29');
const DEFAULT_RUNS = 'D:/lib/dsh-bench-v1.3.1/runs';
const EXPECT = {
  'A-original': { fl_bash_calls: 543, bg_misuse: 1 },
  'F-bg-slim': { fl_bash_calls: 561, bg_misuse: 0 },
};

function parseArgs(argv) {
  const out = { clean29: DEFAULT_CLEAN29, runs: DEFAULT_RUNS };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--clean29') out.clean29 = argv[++i];
    else if (a === '--runs') out.runs = argv[++i];
    else throw new Error('unknown argument: ' + a);
  }
  return out;
}

function forEachJsonLine(file, fn) {
  const buf = fs.readFileSync(file);
  const text = /\.(zstd|zst)$/i.test(file) ? zlib.zstdDecompressSync(buf).toString('utf8') : buf.toString('utf8');
  for (const line of text.split(/\r?\n/)) {
    const s = line.replace(/^\s+/, '');
    if (!s.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(s); } catch { continue; }
    if (obj && typeof obj === 'object') fn(obj);
  }
}

function walkSessionFiles(dir) {
  const found = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (/\.jsonl($|\.zstd$|\.zst$)/i.test(e.name)) found.push(p);
    }
  }
  found.sort();
  return found;
}

function parseArgsDict(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try { const v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
  }
  return null;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (c && typeof c.text === 'string' ? c.text : '')).join(' ');
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text;
  return '';
}

function loadArmIndex(clean29) {
  const files = fs.readdirSync(clean29).filter((f) => /^results_.*\.jsonl$/.test(f)).sort();
  const byRid = new Map();
  for (const f of files) {
    forEachJsonLine(path.join(clean29, f), (o) => {
      if (!o.rid) return;
      byRid.set(o.rid, { arm: o.arm, task_id: o.task_id, rep: o.rep });
    });
  }
  return byRid;
}

function main() {
  const cfg = parseArgs(process.argv.slice(2));
  const armIndex = loadArmIndex(cfg.clean29);
  const stats = new Map();
  const misuse = [];
  const missing = [];

  for (const [rid, meta] of armIndex) {
    const sdir = path.join(cfg.runs, '_logs', rid, 'session');
    if (!fs.existsSync(sdir)) { missing.push(rid); continue; }
    const s = stats.get(meta.arm) || { arm: meta.arm, pwsh_calls: 0, fl_bash_calls: 0, run_code_calls: 0, bg_calls: 0, bg_misuse: 0, bg_ok: 0 };
    stats.set(meta.arm, s);
    const calls = [];
    const results = new Map();
    for (const fp of walkSessionFiles(sdir)) {
      forEachJsonLine(fp, (ev) => {
        const d = ev.data || {};
        if (ev.type === 'tool/call' || ev.type === 'tool/ptc-dispatch-start') {
          const args = parseArgsDict(d.arguments);
          calls.push({ name: d.name, callId: String(d.callId || d.subCallId || ''), args });
        } else if (ev.type === 'tool/result') {
          const msg = d.message || {};
          const cid = msg.toolCallId || msg.callId || msg.id;
          if (cid !== undefined) results.set(String(cid), { isError: Boolean(msg.isError), content: msg.content });
        } else if (ev.type === 'tool/ptc-dispatch') {
          if (d.subCallId !== undefined) results.set(String(d.subCallId), { isError: Boolean(d.isError), content: d.content });
        }
      });
    }
    for (const c of calls) {
      if (c.name === 'pwsh') s.pwsh_calls += 1;
      else if (c.name === 'fl_bash') s.fl_bash_calls += 1;
      else if (c.name === 'run_code') s.run_code_calls += 1;
      const bg = c.args && c.args.run_in_background === true;
      if (!bg) continue;
      s.bg_calls += 1;
      const res = results.get(c.callId);
      const isErr = res ? res.isError : null;
      const txt = res ? textOf(res.content) : '';
      const rejected = /unknown argument\(s\)[^\n]*run_in_background/i.test(txt);
      if (rejected || isErr === true) {
        s.bg_misuse += 1;
        misuse.push({ arm: meta.arm, task_id: meta.task_id, rep: meta.rep, rid, tool: c.name, callId: c.callId, command: (c.args && c.args.command) || '', isError: isErr, rejected, snippet: txt.slice(0, 240) });
      } else s.bg_ok += 1;
    }
  }

  console.log('clean29 records      : ' + armIndex.size);
  if (missing.length) console.log('runs w/o session dir : ' + missing.length + ' (' + missing.slice(0, 5).join(',') + ')');
  console.log('');
  console.log('arm          run_code  fl_bash  pwsh   run_in_background(误用/正常)');
  for (const arm of Object.keys(EXPECT)) {
    const s = stats.get(arm) || { pwsh_calls: 0, fl_bash_calls: 0, run_code_calls: 0, bg_misuse: 0, bg_ok: 0 };
    console.log([arm.padEnd(12), String(s.run_code_calls).padStart(8), String(s.fl_bash_calls).padStart(8), String(s.pwsh_calls).padStart(5), ('  ' + s.bg_misuse + ' / ' + s.bg_ok)].join(' '));
  }
  console.log('');
  console.log('run_in_background 误用明细（全部臂）：' + misuse.length + ' 条');
  for (const m of misuse) {
    console.log('  ' + m.arm + ' / ' + m.task_id + ' r' + m.rep + ' / ' + m.tool + ' / callId=' + m.callId);
    console.log('    command : ' + m.command.slice(0, 120));
    console.log('    isError : ' + m.isError + '   rejected: ' + m.rejected);
    console.log('    result  : ' + m.snippet.replace(/\s+/g, ' '));
  }

  const problems = [];
  for (const [arm, exp] of Object.entries(EXPECT)) {
    const s = stats.get(arm) || { fl_bash_calls: 0, bg_misuse: 0 };
    if (s.fl_bash_calls !== exp.fl_bash_calls) problems.push(arm + ': fl_bash_calls=' + s.fl_bash_calls + ' expected ' + exp.fl_bash_calls);
    if (s.bg_misuse !== exp.bg_misuse) problems.push(arm + ': run_in_background 误用=' + s.bg_misuse + ' expected ' + exp.bg_misuse);
  }
  if (problems.length) {
    console.error('\\nMISMATCH:');
    for (const p of problems) console.error('  ' + p);
    process.exitCode = 1;
  } else {
    console.log('\\nOK: A-original 1 次误用（报错）→ F-bg-slim 0 次 / 561 次 fl_bash 调用，与归档口径一致');
  }
}

main();