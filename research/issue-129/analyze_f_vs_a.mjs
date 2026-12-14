import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const RUNS_DIR = "D:/lib/dsh-bench-v1.3.1/runs";
const LOGS_DIR = path.join(RUNS_DIR, "_logs");
const PLUGIN_STRESS = new Set([
  "code-repo-acl-0", "code-repo-cache-0", "code-repo-ledger-0", "code-repo-migrate-0",
  "code-repo-query-0", "code-repo-scheduler-0", "pipe-batch-cfgdiff-0",
  "pipe-batch-codeindex-0", "pipe-batch-logagg-0", "pipe-batch-reconcile-0",
]);

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function isStructuralPass(row) {
  if (row.pass === true) return true;
  if (row.task_id === "O06" || row.task_id === "O08") {
    const d = row.detail;
    if (d && d.mode === "structural_only") {
      if (d.structural_pass === true || d.ok === true) return true;
      const files = d.files;
      if (files && typeof files === "object" && Object.keys(files).length > 0) {
        return Object.values(files).every((f) => f && f.exists && (f.ok !== false) && (!f.errors || f.errors.length === 0));
      }
    }
  }
  return false;
}

function analyzeArm(arm) {
  const rows = [];
  for (let r = 0; r < 3; r++) {
    const fp = path.join(RUNS_DIR, `results_${arm}_r${r}.jsonl`);
    if (!fs.existsSync(fp)) continue;
    for (const ln of fs.readFileSync(fp, "utf8").split("\n").filter(Boolean)) {
      rows.push(JSON.parse(ln));
    }
  }
  // Load usage proxy logs for exact tokens
  let tokIn = 0, tokCr = 0, tokOut = 0, reqs = 0;
  for (const fn of fs.readdirSync(RUNS_DIR)) {
    if (!fn.startsWith(`usage_${arm}_`) || !fn.endsWith(".jsonl")) continue;
    for (const ln of fs.readFileSync(path.join(RUNS_DIR, fn), "utf8").split("\n").filter(Boolean)) {
      let u; try { u = JSON.parse(ln); } catch { continue; }
      reqs++;
      tokIn += u.in_tok ?? u.input_tokens ?? u.prompt_tokens ?? u.cache_miss ?? 0;
      tokCr += u.cr_tok ?? u.cache_read_tokens ?? u.cache_read ?? u.cache_hit ?? 0;
      tokOut += u.out_tok ?? u.output_tokens ?? u.completion_tokens ?? 0;
    }
  }

  let fl = 0, pw = 0, bgFl = 0, bgPw = 0, toolErr = 0, runCodeCalls = 0, stepsTotal = 0;
  let sessIn = 0, sessCr = 0, sessOut = 0;
  const bgEvents = [];
  const pwByTask = {};
  const byTask = new Map();
  let passClean27 = 0, passOffice = 0, passPS = 0, passQO = 0;
  const walls = [];
  const fails = [];

  for (const row of rows) {
    const ok = isStructuralPass(row);
    const tid = row.task_id;
    walls.push(Number(row.wall_s || 0));
    if (tid === "O06" || tid === "O08") {
      if (ok) passOffice++;
      else fails.push(`${tid} r${row.rep}: ${JSON.stringify(row.detail).slice(0, 140)}`);
    } else {
      if (ok) passClean27++;
      else fails.push(`${tid} r${row.rep}: ${JSON.stringify(row.detail).slice(0, 140)}`);
      if (PLUGIN_STRESS.has(tid)) { if (ok) passPS++; }
      else { if (ok) passQO++; }
    }
    const prev = byTask.get(tid) || { pass: 0, n: 0, walls: [], pw: 0, fl: 0, bg: 0 };
    prev.n++;
    if (ok) prev.pass++;
    prev.walls.push(Number(row.wall_s || 0));

    const sdir = path.join(LOGS_DIR, row.rid, "session");
    if (fs.existsSync(sdir)) {
      const zf = fs.readdirSync(sdir, { recursive: true }).find((f) => String(f).endsWith(".zstd"));
      if (zf) {
        const txt = zlib.zstdDecompressSync(fs.readFileSync(path.join(sdir, String(zf)))).toString("utf8");
        for (const el of txt.split("\n")) {
          if (!el.trim()) continue;
          let ev; try { ev = JSON.parse(el); } catch { continue; }
          const d = ev.data || ev;
          if (ev.type === "step/end") {
            stepsTotal++;
            const u = d.usage || d.message?.usage;
            if (u) {
              const cr = u.cacheRead ?? u.cache_read ?? u.cachedTokens ?? 0;
              const inp = u.input ?? u.inputTokens ?? 0;
              const out = u.output ?? u.outputTokens ?? 0;
              sessCr += cr;
              sessIn += Math.max(0, inp - (u.cacheRead !== undefined && inp >= cr && u.inputIncludesCache ? cr : 0));
              sessOut += out;
            }
          }
          if (ev.type === "assistant/message") {
            const u = d.message?.usage || d.usage;
            if (u) {
              sessIn += u.input ?? 0;
              sessCr += u.cacheRead ?? 0;
              sessOut += u.output ?? 0;
            }
          }
          if (ev.type === "tool/call") {
            if (d.name === "run_code") runCodeCalls++;
          }
          if (ev.type === "tool/result" || ev.type === "tool/ptc-dispatch") {
            const isErr = d.isError === true || d.message?.isError === true;
            if (isErr) toolErr++;
          }
          if (ev.type === "tool/ptc-dispatch-start" || ev.type === "tool/call") {
            const nm = d.name;
            let ag = d.arguments ?? d.args ?? {};
            if (typeof ag === "string") { try { ag = JSON.parse(ag); } catch { ag = {}; } }
            const isBg = ag && ag.run_in_background === true;
            if (nm === "fl_bash") {
              fl++; prev.fl++;
              if (isBg) { bgFl++; prev.bg++; bgEvents.push({ task: tid, rep: row.rep, tool: nm, cmd: String(ag.command || "").slice(0, 120) }); }
            } else if (nm === "pwsh") {
              pw++; prev.pw++;
              pwByTask[tid] = (pwByTask[tid] || 0) + 1;
              if (isBg) { bgPw++; prev.bg++; bgEvents.push({ task: tid, rep: row.rep, tool: nm, cmd: String(ag.command || "").slice(0, 120) }); }
            }
          }
        }
      }
    }
    byTask.set(tid, prev);
  }

  // Exact token accounting from assistant/message or usage proxy (check usage file keys too!)
  const sumWall = walls.reduce((a, b) => a + b, 0);
  const totSess = sessIn + sessCr + sessOut;
  const usd = (sessIn * 0.30 + sessCr * 0.007 + sessOut * 1.20) / 1e6;
  const dsCny = (sessIn * 2.0 + sessCr * 0.04 + sessOut * 8.0) / 1e6;
  return {
    arm,
    n: rows.length,
    passTotal: passClean27 + passOffice,
    passClean27,
    passOffice,
    passPS,
    passQO,
    meanWall: +(sumWall / Math.max(1, rows.length)).toFixed(1),
    medWall: +median(walls).toFixed(1),
    netH: +(sumWall / 3600).toFixed(2),
    stepsTotal,
    runCodeCalls,
    toolErr,
    fl, pw, bgFl, bgPw,
    pwSharePct: +((pw / Math.max(1, fl + pw)) * 100).toFixed(2),
    pwByTask,
    bgEvents,
    sessTok: { in_w: +(sessIn / 1e4).toFixed(1), cr_w: +(sessCr / 1e4).toFixed(1), out_w: +(sessOut / 1e4).toFixed(1), tot_w: +(totSess / 1e4).toFixed(1) },
    cost: { usd: +usd.toFixed(4), dsCny: +dsCny.toFixed(2) },
    byTask,
    fails,
  };
}

const A = analyzeArm("A-original");
const F = analyzeArm("F-bg-slim");

// Print summary
for (const X of [A, F]) {
  console.log(`\n=== ${X.arm} (n=${X.n}) ===`);
  console.log(`Pass: ${X.passTotal}/${X.n} (${(X.passTotal/X.n*100).toFixed(1)}%) | clean27=${X.passClean27}/81 | plugin-stress=${X.passPS}/30 | quick-other=${X.passQO}/51 | O06+O08=${X.passOffice}/6`);
  console.log(`Time: mean=${X.meanWall}s | median=${X.medWall}s | net=${X.netH}h | steps=${X.stepsTotal} | run_code=${X.runCodeCalls} | tool_errors=${X.toolErr}`);
  console.log(`Shell: fl_bash=${X.fl} (bg=${X.bgFl}) | pwsh=${X.pw} (bg=${X.bgPw}) | pwsh_share=${X.pwSharePct}%`);
  console.log(`pwsh by task:`, X.pwByTask);
  console.log(`bg events:`, X.bgEvents);
  console.log(`Tokens(w): in=${X.sessTok.in_w} cr=${X.sessTok.cr_w} out=${X.sessTok.out_w} tot=${X.sessTok.tot_w} | cost=$${X.cost.usd} / ¥${X.cost.dsCny}`);
  console.log(`Fails (${X.fails.length}):`, X.fails);
}

console.log("\n=== PAIRED TASK DIFFS (pass count A vs F) ===");
for (const [tid, a] of [...A.byTask.entries()].sort()) {
  const f = F.byTask.get(tid);
  if (!f) continue;
  if (a.pass !== f.pass || a.pw !== f.pw || a.bg !== f.bg) {
    console.log(`  ${tid.padEnd(32)} pass: A=${a.pass}/3 vs F=${f.pass}/3 | pwsh: A=${a.pw} vs F=${f.pw} | fl: A=${a.fl} vs F=${f.fl} | bg: A=${a.bg} vs F=${f.bg}`);
  }
}
