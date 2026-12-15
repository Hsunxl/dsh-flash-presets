#!/usr/bin/env node
/**
 * audit_failures.mjs — 只读审计 hard-subset 15 题的失败模式（不跑模型、不改 bench/runs）。
 *
 * 事实来源：
 *   1. baseline.json            → 15 题的 task_id / dimension / rid / wall_s / tokens / statuses
 *   2. results/results_A-baseline-scan_r0.jsonl → 判分器 detail（tests failed / tail / rc / sandbox）
 *   3. runs/_logs/<rid>/session  → 会话里每次工具调用的 name/arguments 与 isError/content
 *
 * 输出：
 *   --facts 打印逐题事实（默认）
 *   --csv   写 failure-audit.csv（分类来自脚本内 CLASSIFICATION 表，人工判定部分全部显式列出）
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNS = 'D:/lib/dsh-bench-v1.3.1/runs';
const BASELINE = path.join(HERE, 'baseline.json');
const RESULTS = path.join(HERE, 'results', 'results_A-baseline-scan_r0.jsonl');

const POSIX_COMMANDS = new Set(('ls cat grep find git npm node python pytest sed awk echo mkdir cp mv rm touch curl wget head tail wc sort uniq ' +
  'cut tr tee xargs pwd cd python3 pip pip3 diff cmp printf basename dirname realpath seq nl tac comm paste fold du md5sum sha256sum base64').split(' '));
const PS_VERBS = new Set(('add clear close compare complete convert convertfrom convertto copy disable enable enter exit expand export find foreach format get group hide import install invoke join lock measure move new open optimize out pop protect push read receive register remove rename repair request reset resize resolve restart restore resume save search select send set show skip split start step stop submit suspend switch tee test trace unblock uninstall unlock unprotect unregister update use wait watch where write').split(' '));
const PS_ALIASES = new Set(('gci gcm gi gp gps gsv gv gl gm gdr gal gni gjb ghy gc gcb gcd gcl gcs gkl sl ni ri si cpi mi rni cli sc ac ii iex iwr irm select where foreach ? % type clear kill man mount ps dir').split(' '));
const VERB_NOUN_RX = /^([A-Za-z]+)-([A-Za-z][A-Za-z0-9]*)$/;
const PS_VAR_RX = /\$(?:env:|_\b|true\b|false\b|null\b|PSVersionTable\b|LASTEXITCODE\b|ErrorActionPreference\b|PSScriptRoot\b|PSItem\b)/i;
const PS_LITERAL_RX = /@\{|@'|@"|\[[A-Za-z_][\w.]*\]::|[A-Za-z_][\w.]*::[A-Za-z_]/;
const PS_PARAM_RX = /\s-(?:Force|Recurse|ErrorAction|ErrorVariable|OutVariable|OutBuffer|WarningAction|WarningVariable|PipelineVariable|InformationAction|Verbose|Debug|WhatIf|Confirm|PassThru|NoNewline|Raw|LiteralPath|Filter|Include|Exclude|Depth|Encoding|Name|Value|Property|File|Directory|Path)\b/;
const PS_OPERATOR_RX = /\s-(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|replace|split|join)\b/i;
const PS_ASSIGN_RX = /(?:^|[;\n])\s*\$[A-Za-z_][A-Za-z0-9_:]*\s*=/;
const PS_SCRIPT_RX = /\.(?:ps1|psm1|psd1)$/i;
const TOKEN_RX = /^[^\s;|&<>()"']+/;
const SEGMENT_SPLIT_RX = /[|;&\n(){}]+/;
function firstToken(t) { if (typeof t !== 'string') return null; const s = t.replace(/^\s+/, ''); if (!s) return null; const m = TOKEN_RX.exec(s); return m ? m[0] : null; }
function containsPsSyntax(t) { if (PS_VAR_RX.test(t) || PS_LITERAL_RX.test(t) || PS_PARAM_RX.test(t) || PS_OPERATOR_RX.test(t) || PS_ASSIGN_RX.test(t)) return true; for (const raw of t.split(SEGMENT_SPLIT_RX)) { const s = raw.trim(); if (!s) continue; const tok = firstToken(s); if (!tok) continue; if (PS_ALIASES.has(tok.toLowerCase())) return true; const m = VERB_NOUN_RX.exec(tok); if (m && PS_VERBS.has(m[1].toLowerCase())) return true; if (PS_SCRIPT_RX.test(tok)) return true; } return false; }
function analyzePwsh(cmd) { if (typeof cmd !== 'string') return { posix: false, tok: null }; const t = cmd.trim(); if (!t) return { posix: false, tok: null }; const tok = firstToken(t); if (!tok) return { posix: false, tok: null }; if (PS_SCRIPT_RX.test(tok)) return { posix: false, tok }; if (containsPsSyntax(t)) return { posix: false, tok }; if (tok.startsWith('./') || tok.startsWith('../') || POSIX_COMMANDS.has(tok.toLowerCase())) return { posix: true, tok }; return { posix: false, tok }; }

function forEachJsonLine(file, fn) {
  const buf = fs.readFileSync(file);
  const text = /\.(zstd|zst)$/i.test(file) ? zlib.zstdDecompressSync(buf).toString('utf8') : buf.toString('utf8');
  for (const line of text.split(/\r?\n/)) { const s = line.replace(/^\s+/, ''); if (!s.startsWith('{')) continue; let o; try { o = JSON.parse(s); } catch { continue; } if (o && typeof o === 'object') fn(o); }
}
function walk(dir) { const out = []; const st = [dir]; while (st.length) { const d = st.pop(); let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; } for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) st.push(p); else if (/\.jsonl($|\.zstd$|\.zst$)/i.test(e.name)) out.push(p); } } out.sort(); return out; }
function parseArgs(raw) { if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw; if (typeof raw === 'string') { try { const v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } } return null; }
function textOf(c) { if (typeof c === 'string') return c; if (Array.isArray(c)) return c.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join(' '); if (c && typeof c === 'object' && typeof c.text === 'string') return c.text; return ''; }

function loadGrader() {
  const by = new Map();
  forEachJsonLine(RESULTS, (o) => { if (!o.rid) return; const prev = by.get(o.rid); if (!prev || (o.pass !== null && o.pass !== undefined)) by.set(o.rid, o); });
  return by;
}

function auditRid(rid) {
  const sdir = path.join(RUNS, '_logs', rid, 'session');
  const files = fs.existsSync(sdir) ? walk(sdir) : [];
  const calls = []; const results = new Map(); const assistantTexts = [];
  const sandboxDenials = []; const notFound = [];
  for (const fp of files) {
    forEachJsonLine(fp, (ev) => {
      const d = ev.data || {};
      if (ev.type === 'tool/call' || ev.type === 'tool/ptc-dispatch-start') {
        calls.push({ name: d.name, callId: String(d.callId || d.subCallId || ''), args: parseArgs(d.arguments) });
      } else if (ev.type === 'tool/result') {
        const m = d.message || {}; const cid = m.toolCallId || m.callId || m.id;
        if (cid !== undefined) results.set(String(cid), { isError: Boolean(m.isError), text: textOf(m.content) });
      } else if (ev.type === 'tool/ptc-dispatch') {
        if (d.subCallId !== undefined) results.set(String(d.subCallId), { isError: Boolean(d.isError), text: textOf(d.content) });
      } else if (ev.type === 'assistant/message') {
        const m = d.message || {}; const t = textOf(m.content); if (t) assistantTexts.push(t);
      }
    });
  }
  const stats = { rid, files: files.length, tool_calls: calls.length, by_name: {}, errors: [], fl_bash_calls: 0, fl_bash_nonzero: 0, sandbox_markers: 0, pwsh_calls: 0, pwsh_posix_calls: 0, pwsh_posix_cmds: [], run_code_calls: 0 };
  for (const c of calls) {
    stats.by_name[c.name] = (stats.by_name[c.name] || 0) + 1;
    if (c.name === 'fl_bash') stats.fl_bash_calls += 1;
    if (c.name === 'run_code') stats.run_code_calls += 1;
    const r0 = results.get(c.callId);
    if (r0) {
      if (c.name === 'fl_bash' && /\[exit code: [1-9]\d*\]/.test(r0.text)) stats.fl_bash_nonzero += 1;
      if (/\[sandbox:/i.test(r0.text) || /file access denied/i.test(r0.text)) stats.sandbox_markers += 1;
    }
    if (c.name === 'pwsh') {
      stats.pwsh_calls += 1;
      const v = analyzePwsh(c.args && c.args.command);
      if (v.posix) { stats.pwsh_posix_calls += 1; stats.pwsh_posix_cmds.push(String((c.args && c.args.command) || '').slice(0, 120)); }
    }
    const res = results.get(c.callId);
    if (res && res.isError) {
      const t = res.text.replace(/\s+/g, ' ').slice(0, 300);
      stats.errors.push({ tool: c.name, callId: c.callId, text: t });
      if (/\[sandbox:/i.test(t) || /file access denied/i.test(t) || /ACCESS_DENIED|permission denied/i.test(t)) sandboxDenials.push({ tool: c.name, callId: c.callId, text: t });
      if (/command not found|is not recognized as an internal|ENOENT|No such file or directory.*(?:python|node|npm|pip|cargo|go\b)/i.test(t)) notFound.push({ tool: c.name, callId: c.callId, text: t });
    }
  }
  stats.sandbox_denials = sandboxDenials;
  stats.not_found = notFound;
  stats.last_assistant = (assistantTexts[assistantTexts.length - 1] || '').slice(0, 400);
  return stats;
}

async function main() {
  const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  const grader = loadGrader();
  const subset = baseline.subset_task_ids;
  const rows = subset.map((tid) => {
    const t = baseline.tasks.find((x) => x.task_id === tid);
    const rid = (t.rids || [])[0];
    const g = grader.get(rid) || {};
    const facts = auditRid(rid);
    return { task: t, rid, grader: g, facts };
  });
  const mode = process.argv.includes('--csv') ? 'csv' : 'facts';
  if (mode === 'facts') {
    for (const r of rows) {
      const g = r.grader || {};
      const d = g.detail || {};
      console.log('='.repeat(100));
      console.log(r.task.task_id + '  rid=' + r.rid + '  dim=' + r.task.dimension + '  wall=' + r.task.wall_s_mean + 's  pass=' + g.pass + '  frac=' + g.frac);
      console.log('  grader: ' + JSON.stringify({ total: d.total, passed: d.passed, failed: d.failed, rc: d.rc, sandbox: d.sandbox }));
      console.log('  grader tail: ' + String(d.tail || '').replace(/\s+/g, ' ').slice(0, 500));
      console.log('  tools: ' + JSON.stringify(r.facts.by_name) + '  errors=' + r.facts.errors.length + '  pwsh_posix=' + r.facts.pwsh_posix_calls + '/' + r.facts.pwsh_calls + '  fl_bash_nonzero=' + r.facts.fl_bash_nonzero + '  sandbox_markers=' + r.facts.sandbox_markers);
      for (const e of r.facts.errors.slice(0, 4)) console.log('    ERR[' + e.tool + '] ' + e.text.slice(0, 220));
      for (const c of r.facts.pwsh_posix_cmds.slice(0, 3)) console.log('    POSIX->pwsh: ' + c.replace(/\s+/g, ' ').slice(0, 120));
      for (const s of r.facts.sandbox_denials.slice(0, 3)) console.log('    SANDBOX[' + s.tool + '] ' + s.text.slice(0, 180));
      for (const s of r.facts.not_found.slice(0, 2)) console.log('    NOTFOUND[' + s.tool + '] ' + s.text.slice(0, 180));
      console.log('  last assistant: ' + r.facts.last_assistant.replace(/\s+/g, ' ').slice(0, 300));
    }
    const tot = rows.reduce((a, r) => { a.tool_calls += r.facts.tool_calls; a.fl_bash += r.facts.fl_bash_calls; a.fl_bash_nonzero += r.facts.fl_bash_nonzero; a.pwsh += r.facts.pwsh_calls; a.posix += r.facts.pwsh_posix_calls; a.errors += r.facts.errors.length; a.sandbox += r.facts.sandbox_markers; return a; }, { tool_calls: 0, fl_bash: 0, fl_bash_nonzero: 0, pwsh: 0, posix: 0, errors: 0, sandbox: 0 });
    console.log('#' + '='.repeat(99));
    console.log('# TOTALS 15 tasks: ' + JSON.stringify(tot));
    const byTool = {};
    for (const r of rows) for (const e of r.facts.errors) byTool[e.tool] = (byTool[e.tool] || 0) + 1;
    console.log('# tool_errors by tool: ' + JSON.stringify(byTool));
    return;
  }
  if (mode === 'csv') {
    const { CLASSIFICATION } = await import('./audit-classification.mjs');
    const header = 'task_id,dimension,rid,wall_s,tool_calls,fl_bash_calls,pwsh_calls,pwsh_posix_calls,tool_errors,first_failure_signal,failure_class,tool_surface_attributable,evidence';
    const out = [header];
    for (const r of rows) {
      const c = CLASSIFICATION[r.task.task_id] || {};
      const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      out.push([r.task.task_id, r.task.dimension, r.rid, r.task.wall_s_mean, r.facts.tool_calls, r.facts.fl_bash_calls, r.facts.pwsh_calls, r.facts.pwsh_posix_calls, r.facts.errors.length, c.first_signal || '', c.failure_class || '', c.attributable || '', c.evidence || ''].map(cell).join(','));
    }
    const p = path.join(HERE, 'failure-audit.csv');
    fs.writeFileSync(p, out.join('\n') + '\n', 'utf8');
    console.log('wrote ' + p + ' (' + (out.length - 1) + ' rows)');
  }
}

main();