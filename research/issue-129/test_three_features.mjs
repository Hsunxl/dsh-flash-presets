import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// 仓库根目录（相对本文件定位），可用 DSH_PRESETS_ROOT 覆盖。
// 说明：本测试原为 issue #129 开发期的临时验证脚本，2026-12-15 归档时
// 把硬编码的绝对路径 D:/lib/dsh-flash-presets-upstream-latest 改为相对路径，
// 使其可在仓库内自包含运行。断言内容未作任何改动。
const ROOT = process.env.DSH_PRESETS_ROOT || path.resolve(path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1"), "../..");
const pwshSlimMod = await import(pathToFileURL(path.join(ROOT, "lib/pwsh-slim.js")).href);
const flBashMod = await import(pathToFileURL(path.join(ROOT, "lib/fl-bash.js")).href);
// acceptance-gate.js 仅存在于 0.4.1 之后的开发快照，0.4.1 基线上没有；
// 相关断言在缺失时自动跳过，并在输出中标注。
const accGatePath = path.join(ROOT, "lib/acceptance-gate.js");
const accGateMod = (await import("node:fs")).existsSync(accGatePath)
  ? await import(pathToFileURL(accGatePath).href)
  : null;
const bgGuardMod = await import(pathToFileURL(path.join(ROOT, "lib/bg-job-guard.js")).href);

const results = [];
async function test(name, fn) {
  await fn();
  results.push(name);
  console.log("  PASS:", name);
}

console.log("=== 1. pwsh-slim tests ===");
await test("slims pwsh description & description-param when fl_bash is present, and restores on dispose", () => {
  const origDesc = 'Run PowerShell. Examples: ls, git status';
  const origParam = 'Short description (e.g. "ls", "git status").';
  const pwshDef = {
    name: "pwsh",
    description: origDesc,
    parameters: { type: "object", properties: { command: { type: "string" }, description: { type: "string", description: origParam } } },
  };
  const flDef = { name: "fl_bash", description: "fast bash" };
  const map = new Map([["pwsh", pwshDef], ["fl_bash", flDef]]);
  const tools = { get: (n) => map.get(n), executable: (n) => map.get(n) };
  const disposes = [];
  const ctx = {
    tools,
    agents: { list: () => [] },
    effect: (fn) => { const d = fn(); if (typeof d === "function") disposes.push(d); },
    on: () => () => {},
  };
  const res = pwshSlimMod.installPwshSlim(ctx, { platform: "win32" });
  assert.equal(res.installed, true);
  assert.equal(pwshDef.description, pwshSlimMod.PWSH_ROUTING_NOTE + "\n\n" + origDesc);
  assert.ok(pwshDef.description.includes(origDesc), "宿主原文（含安全/沙箱契约）必须原样保留");
  assert.equal(pwshDef.parameters.properties.description.description, origParam, "参数 schema 不改动");
  assert.ok(pwshSlimMod.PWSH_ROUTING_NOTE.includes("fl_bash"), "路由声明点名 fl_bash");
  assert.ok(pwshSlimMod.PWSH_ROUTING_NOTE.includes("WMI/CIM") && pwshSlimMod.PWSH_ROUTING_NOTE.includes("ConstrainedLanguage"), "按沙箱实况校正能力边界");
  for (const d of disposes) d();
  assert.equal(pwshDef.description, origDesc);
  assert.equal(pwshDef.parameters.properties.description.description, origParam);
});

await test("does NOT touch pwsh when fl_bash is absent", () => {
  const origDesc = "Original pwsh description";
  const pwshDef = { name: "pwsh", description: origDesc, parameters: { type: "object", properties: { description: { type: "string", description: "orig" } } } };
  const map = new Map([["pwsh", pwshDef]]);
  const tools = { get: (n) => map.get(n), executable: (n) => map.get(n) };
  const disposes = [];
  const ctx = { tools, agents: { list: () => [] }, effect: (fn) => { const d = fn(); if (typeof d === "function") disposes.push(d); }, on: () => () => {} };
  pwshSlimMod.installPwshSlim(ctx, { platform: "win32" });
  assert.equal(pwshDef.description, origDesc);
  for (const d of disposes) d();
});

await test("respects DSH_FLASH_PRESETS_PWSH_SLIM=0", () => {
  process.env.DSH_FLASH_PRESETS_PWSH_SLIM = "0";
  try {
    const pwshDef = { name: "pwsh", description: "keep-me" };
    const map = new Map([["pwsh", pwshDef], ["fl_bash", { name: "fl_bash" }]]);
    const tools = { get: (n) => map.get(n), executable: (n) => map.get(n) };
    const ctx = { tools, agents: { list: () => [] }, effect: () => {}, on: () => () => {} };
    const res = pwshSlimMod.installPwshSlim(ctx, { platform: "win32" });
    assert.equal(res.installed, false);
    assert.equal(pwshDef.description, "keep-me");
  } finally {
    delete process.env.DSH_FLASH_PRESETS_PWSH_SLIM;
  }
});

console.log("=== 2. fl_bash run_in_background tests (real flash-sh.exe) ===");
const FLASH_SH_BIN = path.join(ROOT, "vendor/win32-x64/flash-sh.exe");
function makeMockJobs() {
  let seq = 0;
  const records = new Map();
  return {
    records,
    start(spec) {
      const id = "job_" + (++seq);
      const handle = spec.run();
      const rec = { id, spec, handle, stdout: "", stderr: "", cursors: spec.output.map(() => 0), outcome: null };
      const drain = () => {
        spec.output.forEach((src, i) => {
          const r = src.read(rec.cursors[i]);
          rec.cursors[i] = r.nextOffset;
          if (r.text) {
            if (src.channel === "stderr") rec.stderr += r.text;
            else rec.stdout += r.text;
          }
        });
      };
      const timer = setInterval(drain, 30);
      rec.done = handle.done.then((outcome) => {
        clearInterval(timer);
        drain();
        rec.outcome = outcome;
        return outcome;
      });
      records.set(id, rec);
      return id;
    },
  };
}

await test("fl_bash run_in_background completes, streams stdout & stderr, and renders jobId", async () => {
  const jobs = makeMockJobs();
  const ctx = { get: (k) => (k === "jobs" ? jobs : undefined) };
  const cfg = flBashMod.resolveConfig({ enabled: true, approval: "off", sandbox: "off" }, {});
  const def = flBashMod.toolDefinition(ctx, cfg, FLASH_SH_BIN);
  const res = await def.execute(
    { command: 'echo hello-bg && echo err-bg >&2', run_in_background: true },
    { callId: "c1", rootCallId: "r1", agent: { id: "a1", session: { cwd: os.tmpdir() } } },
  );
  assert.equal(res.kind, "background");
  assert.equal(res.jobId, "job_1");
  assert.equal(flBashMod.renderResult(res), "started background job job_1");
  const rec = jobs.records.get(res.jobId);
  const outcome = await rec.done;
  assert.equal(outcome.status, "completed");
  assert.equal(outcome.detail, "exit code: 0");
  assert.match(rec.stdout, /hello-bg/);
  assert.match(rec.stderr, /err-bg/);
});

await test("fl_bash run_in_background cancel() kills long-running job cleanly", async () => {
  const jobs = makeMockJobs();
  const ctx = { get: (k) => (k === "jobs" ? jobs : undefined) };
  const cfg = flBashMod.resolveConfig({ enabled: true, approval: "off", sandbox: "off" }, {});
  const def = flBashMod.toolDefinition(ctx, cfg, FLASH_SH_BIN);
  const t0 = Date.now();
  const res = await def.execute(
    { command: 'echo started; sleep 30; echo never', run_in_background: true },
    { callId: "c2", agent: { id: "a1", session: { cwd: os.tmpdir() } } },
  );
  const rec = jobs.records.get(res.jobId);
  await new Promise((r) => setTimeout(r, 250));
  rec.handle.cancel("user killed");
  const outcome = await rec.done;
  const elapsed = Date.now() - t0;
  assert.equal(outcome.status, "killed");
  assert.ok(elapsed < 5000, `expected quick kill, got ${elapsed}ms`);
  assert.doesNotMatch(rec.stdout, /never/);
});

await test("fl_bash run_in_background throws clearly when ctx.jobs is unavailable", async () => {
  const ctx = { get: () => undefined };
  const cfg = flBashMod.resolveConfig({ enabled: true, approval: "off", sandbox: "off" }, {});
  const def = flBashMod.toolDefinition(ctx, cfg, FLASH_SH_BIN);
  await assert.rejects(
    () => def.execute({ command: "echo hi", run_in_background: true }, { agent: { id: "a1", session: { cwd: os.tmpdir() } } }),
    /background jobs unavailable/,
  );
});

await test("fl_bash run_in_background hits StandbyPool (hits >= 1) and completes cleanly", async () => {
  const jobs = makeMockJobs();
  const ctx = { get: (k) => (k === "jobs" ? jobs : undefined) };
  const cfg = flBashMod.resolveConfig({ enabled: true, approval: "off", sandbox: "off" }, {});
  const pool = new flBashMod.StandbyPool(FLASH_SH_BIN);
  try {
    // Warm up standby pool first
    pool.scheduleWarm();
    const t0 = Date.now();
    while (!(pool.slot && pool.slot.ready) && Date.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 30));
    assert.equal(Boolean(pool.slot && pool.slot.ready), true, "StandbyPool should become ready");
    const def = flBashMod.toolDefinition(ctx, cfg, FLASH_SH_BIN, { standbyPool: pool });
    const res = await def.execute(
      { command: "echo BG_STANDBY_HIT_OK", run_in_background: true },
      { callId: "c_sb", agent: { id: "a1", session: { cwd: os.tmpdir() } } },
    );
    assert.equal(pool.hits, 1, "background job must consume StandbyPool slot");
    const rec = jobs.records.get(res.jobId);
    const outcome = await rec.done;
    assert.equal(outcome.status, "completed");
    assert.equal(outcome.detail, "exit code: 0");
    assert.match(rec.stdout, /BG_STANDBY_HIT_OK/);
  } finally {
    pool.dispose();
  }
});

await test("fl_bash foreground execution remains unchanged", async () => {
  const ctx = { get: () => undefined };
  const cfg = flBashMod.resolveConfig({ enabled: true, approval: "off", sandbox: "off" }, {});
  const def = flBashMod.toolDefinition(ctx, cfg, FLASH_SH_BIN);
  const res = await def.execute({ command: "echo fg-ok" }, { agent: { id: "a1", session: { cwd: os.tmpdir() } } });
  assert.equal(res.exitCode, 0);
  assert.match(res.stdout, /fg-ok/);
  assert.equal(res.timedOut, false);
});

console.log("=== 3. acceptance-gate tests ===");
// 第 3 组断言属于 acceptance-gate 特性，不属于 issue #129 的三项改动。
// lib/acceptance-gate.js 只存在于 0.4.1 之后的开发快照；基线上缺失时整组跳过，
// 而不是让 emit 空转后假通过。
const runAccGateTests = accGateMod !== null;
if (!runAccGateTests) {
  console.log("  SKIP: lib/acceptance-gate.js 不存在于当前基线，第 3 组断言整组跳过（未执行 ≠ 通过）。");
  console.log("        完整运行需使用含 acceptance-gate.js 的开发快照，或设置 DSH_PRESETS_ROOT 指向它。");
}
function makeAccHarness(cfg = { enabled: true, maxRounds: 2 }) {
  if (!runAccGateTests) throw new Error("acceptance-gate 模块缺失，本组测试不应被调用");
  const listeners = new Map();
  const ctx = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
      return () => {};
    },
    effect: (fn) => fn(),
    get: () => undefined,
  };
  accGateMod.apply(ctx, cfg);
  const emit = async (event, ...args) => {
    for (const fn of listeners.get(event) ?? []) await fn(...args);
  };
  return { emit };
}

if (runAccGateTests) {
await test("auto mode: S-task (<=2 todos, no plan/goal/subagent/PLAN.md) stays SILENT even with failed/unverified cmd", async () => {
  const h = makeAccHarness({ enabled: true, mode: "auto", maxRounds: 2 });
  const steered = [];
  const session = { id: "s_short", delegationDepth: 0 };
  const agent = { id: "a_short", session, steer: (m) => steered.push(m) };

  await h.emit("session/event", session, { type: "turn/start", data: { turn: 1 } });
  await h.emit("session/event", session, {
    type: "todo/write",
    data: { todos: [{ content: "运行 `npm test`", status: "completed" }] },
  });
  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  assert.equal(steered.length, 0, "S-task must stay silent by default");

  // Explicit override DSH_ACCEPTANCE_GATE=1 forces S-task ON
  process.env.DSH_ACCEPTANCE_GATE = "1";
  try {
    await h.emit("agent/turn-stopping", { agent, turn: 1 });
    assert.equal(steered.length, 1, "DSH_ACCEPTANCE_GATE=1 must force S-task ON");
  } finally {
    delete process.env.DSH_ACCEPTANCE_GATE;
  }
});

await test("auto mode: L-task (3+ todos) steers on failed exitCode !== 0 and goes silent after exitCode === 0", async () => {
  const h = makeAccHarness({ enabled: true, mode: "auto", maxRounds: 2 });
  const steered = [];
  const session = { id: "s1", delegationDepth: 0 };
  const agent = { id: "a1", session, steer: (m) => steered.push(m) };

  await h.emit("session/event", session, { type: "turn/start", data: { turn: 1 } });
  await h.emit("session/event", session, {
    type: "todo/write",
    data: { todos: [{ content: "Design module", status: "completed" }, { content: "Implement fix", status: "completed" }, { content: "运行 `npm test`", status: "in_progress" }] },
  });
  await h.emit("session/event", session, { type: "tool/ptc-dispatch-start", data: { name: "fl_bash", subCallId: "sub1", arguments: { command: "npm test" } } });
  await h.emit("tools/result", { name: "fl_bash", callId: "sub1", agent }, { isError: false, value: { exitCode: 1, timedOut: false, stdout: "", stderr: "FAIL", truncated: false } });
  await h.emit("session/event", session, { type: "tool/ptc-dispatch", seq: 10, data: { subCallId: "sub1", isError: false } });

  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  assert.equal(steered.length, 1);
  assert.match(steered[0].content[0].text, /L-task: multi-step-checklist/);
  assert.match(steered[0].content[0].text, /FAILED \(exitCode=1\): `npm test`/);

  // Now re-run and pass with exitCode 0
  await h.emit("session/event", session, { type: "tool/ptc-dispatch-start", data: { name: "fl_bash", subCallId: "sub2", arguments: { command: "npm test" } } });
  await h.emit("tools/result", { name: "fl_bash", callId: "sub2", agent }, { isError: false, value: { exitCode: 0, timedOut: false, stdout: "PASS", stderr: "", truncated: false } });
  await h.emit("session/event", session, { type: "tool/ptc-dispatch", seq: 11, data: { subCallId: "sub2", isError: false } });

  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  assert.equal(steered.length, 1, "should NOT steer once verified exitCode=0");
});

await test("auto mode: L-task (/goal or subagent) steers on unverified claim, ignores prose & subagents, enforces maxRounds", async () => {
  const h = makeAccHarness({ enabled: true, mode: "auto", maxRounds: 2 });
  const steered = [];
  const session = { id: "s2", delegationDepth: 0 };
  const agent = { id: "a2", session, steer: (m) => steered.push(m) };

  await h.emit("session/event", session, { type: "turn/start", data: { turn: 1 } });
  await h.emit("session/event", session, { type: "goal/change", data: { operation: "create", goal: { phase: "active" } } });
  await h.emit("session/event", session, {
    type: "todo/write",
    data: { todos: [{ content: "prose only item", status: "completed" }] },
  });
  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  assert.equal(steered.length, 0, "prose-only todo must stay silent");

  // Claim a command item completed without running it under /goal L-task
  await h.emit("session/event", session, {
    type: "todo/write",
    data: { todos: [{ content: "`pytest -q`", status: "completed" }] },
  });
  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  assert.equal(steered.length, 2, "must cap at maxRounds=2 within one turn");
  assert.match(steered[0].content[0].text, /L-task: goal-mode/);
  assert.match(steered[0].content[0].text, /UNVERIFIED CLAIM.*`pytest -q`/);

  // Subagent must never be steered
  const subSteered = [];
  const subSession = { id: "s_sub", delegationDepth: 1 };
  const subAgent = { id: "asub", session: subSession, steer: (m) => subSteered.push(m) };
  await h.emit("session/event", subSession, { type: "goal/change", data: { operation: "create" } });
  await h.emit("session/event", subSession, { type: "todo/write", data: { todos: [{ content: "`pytest`", status: "completed" }] } });
  await h.emit("agent/turn-stopping", { agent: subAgent, turn: 1 });
  assert.equal(subSteered.length, 0, "subagent must not be steered");
});
} // end if (runAccGateTests)

console.log("=== 4. bg-job-guard (P0-2/P0-3) tests ===");
function makeBgGuardHarness(jobsListRef, cfg = { enabled: true, maxRounds: 2 }) {
  const listeners = new Map();
  const jobsSvc = { list: (owner) => jobsListRef.current.filter((j) => j.owner === owner) };
  const ctx = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
      return () => {};
    },
    effect: (fn) => fn(),
    get: (k) => (k === "jobs" ? jobsSvc : undefined),
  };
  bgGuardMod.apply(ctx, cfg);
  const emit = async (event, ...args) => {
    for (const fn of listeners.get(event) ?? []) await fn(...args);
  };
  const preStep = async (payload, baseDecision) => {
    const fns = listeners.get("agent/pre-step") ?? [];
    let d = baseDecision;
    for (const fn of fns) d = await fn(payload, async () => d);
    return d;
  };
  return { emit, preStep };
}

await test("bg-job-guard: 0 overhead when idle, cache-friendly tail reminder on active job, re-injects after compaction, silent after settlement", async () => {
  const jobsRef = { current: [] };
  const h = makeBgGuardHarness(jobsRef);
  const session = { id: "s_bg1", delegationDepth: 0 };
  const agent = { id: "a_bg1", session, steer: () => {} };
  const baseDec = { kind: "enter", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] };

  // 1) Idle: no reminder added
  let d = await h.preStep({ agent, step: 2, messages: baseDec.messages }, baseDec);
  assert.equal(d.messages.length, 1);

  // 2) Active job appears: reminder appended once (no ticking seconds!)
  jobsRef.current = [{ id: "fl_bash-aaa111", kind: "fl_bash", owner: "a_bg1", status: "running", label: "npm run dev" }];
  d = await h.preStep({ agent, step: 2, messages: baseDec.messages }, baseDec);
  assert.equal(d.messages.length, 2);
  const reminderTxt = d.messages[1].content[0].text;
  assert.match(reminderTxt, /<system-reminder>/);
  assert.match(reminderTxt, /id=fl_bash-aaa111 \| kind=fl_bash \| state=running/);

  // 3) Next step with unchanged active set: NOT re-injected (prefix-cache friendly!)
  d = await h.preStep({ agent, step: 3, messages: baseDec.messages }, baseDec);
  assert.equal(d.messages.length, 1);

  // 4) Compaction occurs: MUST immediately re-inject with compaction recall notice!
  await h.emit("session/event", session, { type: "compaction/applied", data: {} });
  d = await h.preStep({ agent, step: 4, messages: baseDec.messages }, baseDec);
  assert.equal(d.messages.length, 2);
  assert.match(d.messages[1].content[0].text, /Context was compacted/);

  // 5) Job settles: NO zombie reminder!
  jobsRef.current = [{ id: "fl_bash-aaa111", kind: "fl_bash", owner: "a_bg1", status: "completed", label: "npm run dev" }];
  d = await h.preStep({ agent, step: 5, messages: baseDec.messages }, baseDec);
  assert.equal(d.messages.length, 1);
});

await test("bg-job-guard: Stop gate steers when active job is forgotten (capped at maxRounds), allows explicit jobId handoff", async () => {
  const jobsRef = { current: [{ id: "fl_bash-srv999", kind: "fl_bash", owner: "a_bg2", status: "running", label: "vite --port 5173" }] };
  const h = makeBgGuardHarness(jobsRef, { enabled: true, maxRounds: 2 });
  const steered = [];
  const session = { id: "s_bg2", delegationDepth: 0 };
  const agent = { id: "a_bg2", session, steer: (m) => steered.push(m) };

  await h.emit("session/event", session, { type: "turn/start", data: { turn: 1 } });
  await h.emit("session/event", session, { type: "assistant/message", data: { message: { content: [{ type: "text", text: "All done!" }] } } });
  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  await h.emit("agent/turn-stopping", { agent, turn: 1 });
  assert.equal(steered.length, 2, "Stop gate must block up to maxRounds=2");
  assert.match(steered[0].content[0].text, /fl_bash-srv999/);

  // New turn where assistant explicitly hands off fl_bash-srv999 to the user → NOT blocked!
  await h.emit("session/event", session, { type: "turn/start", data: { turn: 2 } });
  await h.emit("session/event", session, { type: "assistant/message", data: { message: { content: [{ type: "text", text: "Dev server is running as job fl_bash-srv999 on port 5173." }] } } });
  await h.emit("agent/turn-stopping", { agent, turn: 2 });
  assert.equal(steered.length, 2, "Explicit jobId handoff must NOT be blocked");
});

console.log(`\nALL ${results.length} INTEGRATION TESTS PASSED!`);
