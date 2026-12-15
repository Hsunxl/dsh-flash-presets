#!/usr/bin/env node
/**
 * collect_cases.mjs — 复算 issue #129 主张 A 的“误路由逐案表”（cases.csv）。
 *
 * 口径（写死，与 experiments/pwsh-slim-ablation/analyze_exp1.py 完全一致）：
 *   pwsh 调用 = 会话事件里模型请求 name=='pwsh' 的次数（tool/call 顶层 + tool/ptc-dispatch-start 嵌套，两者都算）。
 *   is_posix  = 该次 pwsh 调用的 command 首 token 命中 POSIX 白名单（或 ./ ../ 相对路径），且不含 PowerShell 语法/cmdlet/别名。
 *   误路由率   = is_posix==true 的行数 / 全部行数（POSIX 命令投给 pwsh / pwsh 调用总次数）。
 *   redirected = 该 callId 在插件运行日志里出现过 event=='redirect'（pwsh→fl_bash 实际重定向）。
 *
 * 数据来源（只读）：
 *   1. <ablation>/results/results_<arm>_r<k>.jsonl 与 attempts_*.jsonl → rid 到 (arm, task_id, rep) 的映射
 *   2. <runs>/_logs/<rid>/session 下递归的 jsonl / jsonl.zstd → 每次 pwsh 调用的 name/arguments/callId
 *   3. <ablation>/logs/pwsh-ab-eval.stage1.ndjson             → event=='redirect' 的 callId 集合
 *
 * 用法：
 *   node research/issue-129/verification/collect_cases.mjs
 *   node research/issue-129/verification/collect_cases.mjs --runs D:/lib/dsh-bench-v1.3.1/runs --out cases.csv
 *   node research/issue-129/verification/collect_cases.mjs --check-only   # 只对账 summary.json，不写 CSV
 *
 * 可重复执行：脚本只读输入、输出确定为同一 CSV（按 arm,task_id,rep,callId 排序），无时间戳字段。
 * 对账模式（默认开启校验）会把每个臂的 pwsh_calls / pwsh_posix_calls / redirect_hits 与 summary.json 比较，
 * 任一不符则退出码 1。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ABLATION = path.resolve(HERE, '..', 'experiments', 'pwsh-slim-ablation');
const DEFAULT_RUNS = 'D:/lib/dsh-bench-v1.3.1/runs';

function parseArgs(argv) {
  const out = {
    ablation: DEFAULT_ABLATION,
    runs: DEFAULT_RUNS,
    pluginLog: null,
    out: path.join(HERE, 'cases.csv'),
    checkOnly: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--ablation') out.ablation = argv[++i];
    else if (a === '--runs') out.runs = argv[++i];
    else if (a === '--plugin-log') out.pluginLog = argv[++i];
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--check-only') out.checkOnly = true;
    else if (a === '--help' || a === '-h') {
      console.log('usage: collect_cases.mjs [--ablation DIR] [--runs DIR] [--plugin-log FILE] [--out FILE] [--check-only]');
      process.exit(0);
    } else throw new Error('unknown argument: ' + a);
  }
  if (!out.pluginLog) out.pluginLog = path.join(out.ablation, 'logs', 'pwsh-ab-eval.stage1.ndjson');
  return out;
}

const chunk = (s) => String(s).replace(/^\s+/, '');
const TOKEN_RX = /^[^\s;|&<>()"']+/;
const SEGMENT_SPLIT_RX = /[|;&\n(){}]+/;
const POSIX_COMMANDS = new Set(
  ('ls cat grep find git npm node python pytest sed awk echo mkdir cp mv rm touch curl wget head tail wc sort uniq ' +
    'cut tr tee xargs pwd cd python3 pip pip3 diff cmp printf basename dirname realpath seq nl tac comm paste fold du ' +
    'md5sum sha256sum base64').split(' '),
);
const PS_VERBS = new Set(
  ('add clear close compare complete convert convertfrom convertto copy disable enable enter exit expand export find foreach ' +
    'format get group hide import install invoke join lock measure move new open optimize out pop protect push read receive ' +
    'register remove rename repair request reset resize resolve restart restore resume save search select send set show skip split ' +
    'start step stop submit suspend switch tee test trace unblock uninstall unlock unprotect unregister update use wait watch where write').split(' '),
);
const PS_ALIASES = new Set(
  ('gci gcm gi gp gps gsv gv gl gm gdr gal gni gjb ghy gc gcb gcd gcl gcs gkl sl ni ri si cpi mi rni cli sc ac ii iex iwr irm ' +
    'select where foreach ? % type clear kill man mount ps dir').split(' '),
);
const VERB_NOUN_RX = /^([A-Za-z]+)-([A-Za-z][A-Za-z0-9]*)$/;
const PS_VAR_RX = /\$(?:env:|_\b|true\b|false\b|null\b|PSVersionTable\b|LASTEXITCODE\b|ErrorActionPreference\b|PSScriptRoot\b|PSItem\b)/i;
const PS_LITERAL_RX = /@\{|@'|@"|\[[A-Za-z_][\w.]*\]::|[A-Za-z_][\w.]*::[A-Za-z_]/;
const PS_PARAM_RX = /\s-(?:Force|Recurse|ErrorAction|ErrorVariable|OutVariable|OutBuffer|WarningAction|WarningVariable|PipelineVariable|InformationAction|Verbose|Debug|WhatIf|Confirm|PassThru|NoNewline|Raw|LiteralPath|Filter|Include|Exclude|Depth|Encoding|Name|Value|Property|File|Directory|Path)\b/;
const PS_OPERATOR_RX = /\s-(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|replace|split|join)\b/i;
const PS_ASSIGN_RX = /(?:^|[;\n])\s*\$[A-Za-z_][A-Za-z0-9_:]*\s*=/;
const PS_SCRIPT_RX = /\.(?:ps1|psm1|psd1)$/i;

function firstToken(text) {
  if (typeof text !== 'string') return null;
  const s = text.replace(/^\s+/, '');
  if (!s) return null;
  const m = TOKEN_RX.exec(s);
  return m ? m[0] : null;
}

function containsPsSyntax(text) {
  if (PS_VAR_RX.test(text) || PS_LITERAL_RX.test(text) || PS_PARAM_RX.test(text) || PS_OPERATOR_RX.test(text) || PS_ASSIGN_RX.test(text)) return true;
  for (const raw of text.split(SEGMENT_SPLIT_RX)) {
    const seg = raw.trim();
    if (!seg) continue;
    const tok = firstToken(seg);
    if (!tok) continue;
    if (PS_ALIASES.has(tok.toLowerCase())) return true;
    const m = VERB_NOUN_RX.exec(tok);
    if (m && PS_VERBS.has(m[1].toLowerCase())) return true;
    if (PS_SCRIPT_RX.test(tok)) return true;
  }
  return false;
}

function analyzePwshCommand(command) {
  if (typeof command !== 'string') return { posix: false, firstToken: null, reason: 'invalid-command' };
  const text = command.trim();
  if (!text) return { posix: false, firstToken: null, reason: 'empty-command' };
  const tok = firstToken(text);
  if (!tok) return { posix: false, firstToken: null, reason: 'unparseable-first-token' };
  if (PS_SCRIPT_RX.test(tok)) return { posix: false, firstToken: tok, reason: 'powershell-script' };
  if (containsPsSyntax(text)) return { posix: false, firstToken: tok, reason: 'powershell-syntax' };
  if (tok.startsWith('./') || tok.startsWith('../') || POSIX_COMMANDS.has(tok.toLowerCase())) return { posix: true, firstToken: tok, reason: 'ok' };
  return { posix: false, firstToken: tok, reason: 'not-whitelisted' };
}

function toPosix(p) { return p.replace(/\\/g, '/'); }

function forEachJsonLine(file, fn) {
  const buf = fs.readFileSync(file);
  let text;
  if (/\.(zstd|zst)$/i.test(file)) text = zlib.zstdDecompressSync(buf).toString('utf8');
  else text = buf.toString('utf8');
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

function loadArmIndex(ablation) {
  const resultsDir = path.join(ablation, 'results');
  const files = fs.readdirSync(resultsDir).filter((f) => /^(results|attempts)_.*\.jsonl$/.test(f)).sort();
  const byRid = new Map();
  for (const f of files) {
    forEachJsonLine(path.join(resultsDir, f), (o) => {
      if (!o || !o.rid) return;
      const prev = byRid.get(o.rid);
      const row = { arm: o.arm, task_id: o.task_id, rep: o.rep, rid: o.rid };
      if (!prev) byRid.set(o.rid, row);
      else if (prev.arm !== row.arm || prev.task_id !== row.task_id || prev.rep !== row.rep) {
        throw new Error('rid metadata conflict for ' + o.rid);
      }
    });
  }
  return byRid;
}

function loadPluginLog(pluginLog) {
  const redirects = new Map(); // callId -> {arm, firstToken, commandPreview}
  const eventsByArm = new Map(); // arm -> {apply, dispatch-hook-register, redirect, ...}
  if (!fs.existsSync(pluginLog)) return { redirects, eventsByArm };
  forEachJsonLine(pluginLog, (o) => {
    const arm = o.arm;
    if (arm) {
      const c = eventsByArm.get(arm) || {};
      c[o.event] = (c[o.event] || 0) + 1;
      eventsByArm.set(arm, c);
    }
    if (o.event !== 'redirect' || !o.callId) return;
    redirects.set(String(o.callId), { arm: o.arm, firstToken: o.firstToken, commandPreview: o.commandPreview });
  });
  return { redirects, eventsByArm };
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' + '' : s;
}

function main() {
  const cfg = parseArgs(process.argv.slice(2));
  const armIndex = loadArmIndex(cfg.ablation);
  const { redirects, eventsByArm } = loadPluginLog(cfg.pluginLog);
  const rows = [];
  const missingSessions = [];
  const unreadable = [];

  for (const [rid, meta] of [...armIndex.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sdir = path.join(cfg.runs, '_logs', rid, 'session');
    if (!fs.existsSync(sdir)) { missingSessions.push(rid); continue; }
    const files = walkSessionFiles(sdir);
    for (const fp of files) {
      const rel = toPosix(path.relative(cfg.runs, fp));
      try {
        forEachJsonLine(fp, (ev) => {
          if (ev.type !== 'tool/call' && ev.type !== 'tool/ptc-dispatch-start') return;
          const d = ev.data || {};
          if (d.name !== 'pwsh') return;
          const args = parseArgsDict(d.arguments);
          const callId = d.callId || d.subCallId || '';
          const verdict = analyzePwshCommand(args ? args.command : null);
          const red = redirects.get(String(callId));
          rows.push({
            arm: meta.arm,
            task_id: meta.task_id,
            rep: meta.rep,
            callId,
            command_head: verdict.firstToken === null ? '' : verdict.firstToken,
            is_posix: verdict.posix,
            redirected: red ? (red.arm === meta.arm ? true : 'arm-mismatch') : false,
            source_file: rel,
            _reason: verdict.reason,
          });
        });
      } catch (err) {
        unreadable.push(rel + ' :: ' + err.message);
      }
    }
  }

  rows.sort((a, b) => (
    a.arm.localeCompare(b.arm) || String(a.task_id).localeCompare(String(b.task_id)) ||
    (a.rep - b.rep) || String(a.callId).localeCompare(String(b.callId))
  ));

  const perArm = new Map();
  for (const r of rows) {
    const a = perArm.get(r.arm) || { arm: r.arm, pwsh_calls: 0, pwsh_posix_calls: 0, redirect_hits: 0, redirect_ok: 0 };
    a.pwsh_calls += 1;
    if (r.is_posix) a.pwsh_posix_calls += 1;
    if (r.redirected === true) { a.redirect_ok += 1; if (r.is_posix) a.redirect_hits += 1; }
    perArm.set(r.arm, a);
  }

  const csv = ['arm,task_id,rep,callId,command_head,is_posix,redirected,source_file'];
  for (const r of rows) {
    csv.push([r.arm, r.task_id, r.rep, r.callId, r.command_head, r.is_posix, r.redirected, r.source_file].map(csvCell).join(','));
  }
  const csvText = csv.join('\n') + '\n';

  if (!cfg.checkOnly) {
    fs.mkdirSync(path.dirname(cfg.out), { recursive: true });
    fs.writeFileSync(cfg.out, csvText, 'utf8');
  }

  // ---- 对账 summary.json（数字口径必须逐臂一致） ----
  const summaryPath = path.join(cfg.ablation, 'summary.json');
  const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  const arms = summary.experiment.arms_order;
  const problems = [];
  const table = [];
  for (const arm of arms) {
    const mine = perArm.get(arm) || { pwsh_calls: 0, pwsh_posix_calls: 0, redirect_hits: 0 };
    const theirs = summary.arms[arm].tools;
    const ok = mine.pwsh_calls === theirs.pwsh_calls &&
      mine.pwsh_posix_calls === theirs.pwsh_posix_calls &&
      mine.redirect_hits === theirs.redirect_hits;
    if (!ok) {
      problems.push(arm + ': mine pwsh=' + mine.pwsh_calls + ' posix=' + mine.pwsh_posix_calls + ' redir=' + mine.redirect_hits +
        ' / summary pwsh=' + theirs.pwsh_calls + ' posix=' + theirs.pwsh_posix_calls + ' redir=' + theirs.redirect_hits);
    }
    const rate = mine.pwsh_calls ? mine.pwsh_posix_calls / mine.pwsh_calls : 0;
    table.push({ arm, pwsh_calls: mine.pwsh_calls, pwsh_posix_calls: mine.pwsh_posix_calls, misroute_rate: rate, redirected: mine.redirect_hits, summary_match: ok });
  }
  const totals = rows.reduce((acc, r) => { acc.pwsh_calls += 1; if (r.is_posix) acc.pwsh_posix_calls += 1; if (r.redirected === true) acc.redirected += 1; return acc; }, { pwsh_calls: 0, pwsh_posix_calls: 0, redirected: 0 });
  const distinctCalls = new Set(rows.map((r) => r.arm + '|' + r.callId)).size;

  console.log('cases.csv rows           : ' + rows.length);
  console.log('distinct (arm,callId)    : ' + distinctCalls + (distinctCalls === rows.length ? '  (no duplicate callId)' : '  (WARNING: duplicates)'));
  console.log('pwsh calls (denominator) : ' + totals.pwsh_calls);
  console.log('POSIX->pwsh (numerator)  : ' + totals.pwsh_posix_calls);
  console.log('misroute rate (all arms) : ' + (totals.pwsh_calls ? (100 * totals.pwsh_posix_calls / totals.pwsh_calls).toFixed(1) : '-') + '%');
  console.log('rows with redirected=true: ' + totals.redirected);
  if (missingSessions.length) console.log('runs without session dir : ' + missingSessions.length + ' (' + missingSessions.slice(0, 5).join(',') + ')');
  if (unreadable.length) console.log('unreadable session files : ' + unreadable.length + '\\n  ' + unreadable.slice(0, 5).join('\\n  '));
  console.log('');
  console.log('arm      pwsh  posix  rate    redirect  summary_match');
  for (const t of table) {
    console.log([t.arm.padEnd(8), String(t.pwsh_calls).padStart(4), String(t.pwsh_posix_calls).padStart(6), (100 * t.misroute_rate).toFixed(1).padStart(6) + '%', String(t.redirected).padStart(9), String(t.summary_match)].join(' '));
  }
  console.log('');
  console.log('插件运行日志按臂计数（' + path.basename(cfg.pluginLog) + '）：');
  console.log('arm      apply  dispatch-hook-register  redirect');
  for (const arm of arms) {
    const c = eventsByArm.get(arm) || {};
    console.log([arm.padEnd(8), String(c['apply'] || 0).padStart(5), String(c['dispatch-hook-register'] || 0).padStart(22), String(c['redirect'] || 0).padStart(9)].join(' '));
  }
  if (problems.length) {
    console.error('\\nMISMATCH vs summary.json:');
    for (const p of problems) console.error('  ' + p);
    process.exitCode = 1;
  } else {
    console.log('\\nOK: per-arm pwsh_calls / pwsh_posix_calls / redirect_hits match summary.json');
  }
  if (!cfg.checkOnly) console.log('wrote ' + cfg.out);
}

main();