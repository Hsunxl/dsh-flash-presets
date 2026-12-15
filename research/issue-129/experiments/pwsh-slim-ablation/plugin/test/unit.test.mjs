import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply as applyPlugin, name, inject, default as pluginDefault } from "../index.js";
import { PWSH_ROUTING_NOTE, SECTION_NAME } from "../lib/constants.js";
import { normalizeConfig, armIdOf } from "../lib/config.js";
import { slimmedDescription } from "../lib/description.js";
import { analyzePwshCommand, evaluateDispatch, mapPwshArgsToFlBash } from "../lib/redirect.js";

// 单测一律写临时日志，避免污染实验日志 <exp1-root>/ab1_logs/pwsh-ab-eval.ndjson
const unitLogDir = mkdtempSync(join(tmpdir(), "pwsh-ab-eval-unit-log-"));
process.env.PWSH_AB_EVAL_LOG = join(unitLogDir, "unit.ndjson");

function makeEnv({ ptc = true, flBashPresent = true } = {}) {
  const agents = [{ id: "agent-1" }];
  const runCodeEntry = { name: "run_code", description: "run code", parameters: {}, execute: async () => ({}) };
  const pwshDef = { name: "pwsh", description: "HOST ORIGINAL PWSH DESC", parameters: { properties: {} }, execute: async () => ({}) };
  const flBashDef = { name: "fl_bash", description: "FL BASH", parameters: {}, execute: async () => ({}) };
  const root = {
    bindings(scope, toolStep) {
      return flBashPresent ? [pwshDef, flBashDef] : [pwshDef];
    },
    get(entryName) { return entryName === "run_code" ? runCodeEntry : undefined; },
  };
  const tools = {
    get(entryName, scope) {
      if (ptc) return entryName === "run_code" ? runCodeEntry : undefined;
      if (entryName === "pwsh") return pwshDef;
      if (entryName === "fl_bash" && flBashPresent) return flBashDef;
      return undefined;
    },
    selectBaseRoot() { return root; },
  };
  const handlers = new Map();
  const sections = [];
  const effects = [];
  const ctx = {
    tools,
    agents: { list: () => agents },
    systemPrompt: {
      getSectionOrder(orderName) { return orderName === "TOOL_PWSH" ? 1010 : undefined; },
      section(def) { sections.push(def); return () => {}; },
    },
    inject(names, callback) { callback(ctx); },
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
      return () => {};
    },
    effect(fn) { effects.push(fn); return () => {}; },
  };
  return {
    ctx, agents, root, tools, handlers, sections, effects,
    pwshDef, flBashDef, runCodeEntry,
    emit(event, ...args) { for (const fn of handlers.get(event) || []) return fn(...args); },
    dispose() { for (const fn of effects) { const r = fn(); if (typeof r === "function") r(); } },
  };
}

test("exports: name/inject/default", () => {
  assert.equal(name, "pwsh-ab-eval");
  assert.deepEqual(inject, ["tools", "systemPrompt", "agents"]);
  assert.equal(pluginDefault.name, name);
  assert.equal(pluginDefault.apply, applyPlugin);
});

test("config: defaults all false; strict booleans; arm ids in D,C,M order", () => {
  assert.deepEqual(normalizeConfig(undefined), { description: false, promptSection: false, dispatch: false });
  assert.deepEqual(normalizeConfig(null), { description: false, promptSection: false, dispatch: false });
  assert.deepEqual(normalizeConfig({ description: "true", promptSection: 1, dispatch: false }), { description: false, promptSection: false, dispatch: false });
  assert.deepEqual(normalizeConfig({ description: true, promptSection: false, dispatch: true }), { description: true, promptSection: false, dispatch: true });
  const expected = {
    "000": { description: false, promptSection: false, dispatch: false },
    "100": { description: true, promptSection: false, dispatch: false },
    "010": { description: false, promptSection: true, dispatch: false },
    "001": { description: false, promptSection: false, dispatch: true },
    "110": { description: true, promptSection: true, dispatch: false },
    "101": { description: true, promptSection: false, dispatch: true },
    "011": { description: false, promptSection: true, dispatch: true },
    "111": { description: true, promptSection: true, dispatch: true },
  };
  for (const [suffix, cfg] of Object.entries(expected)) assert.equal(armIdOf(cfg), "amp-" + suffix);
});

test("default config: no factor active (no desc patch, no section, no middleware)", () => {
  const env = makeEnv();
  applyPlugin(env.ctx, undefined);
  assert.equal(env.pwshDef.description, "HOST ORIGINAL PWSH DESC");
  assert.equal(env.sections.length, 0);
  assert.equal(env.handlers.has("tools/execute"), false);
  const env0 = makeEnv();
  applyPlugin(env0.ctx, { description: false, promptSection: false, dispatch: false });
  assert.equal(env0.pwshDef.description, "HOST ORIGINAL PWSH DESC");
  assert.equal(env0.sections.length, 0);
  assert.equal(env0.handlers.has("tools/execute"), false);
});

test("D=1: prefixes PWSH_ROUTING_NOTE on pwsh binding (PTC) and restores on dispose", () => {
  const env = makeEnv({ ptc: true });
  applyPlugin(env.ctx, { description: true });
  assert.equal(env.pwshDef.description, PWSH_ROUTING_NOTE + "\n\n" + "HOST ORIGINAL PWSH DESC");
  assert.equal(env.pwshDef.description.startsWith(PWSH_ROUTING_NOTE), true);
  // 再次 sweep（tools/change）不重复前置
  env.emit("tools/change");
  assert.equal(env.pwshDef.description.split("Routing: on Windows").length - 1, 1);
  assert.equal(env.sections.length, 0);
  assert.equal(env.handlers.has("tools/execute"), false);
  env.dispose();
  assert.equal(env.pwshDef.description, "HOST ORIGINAL PWSH DESC");
});

test("D=1: works on native root (tools.get) too; D=0 leaves description untouched", () => {
  const env = makeEnv({ ptc: false });
  applyPlugin(env.ctx, { description: true });
  assert.equal(env.pwshDef.description, PWSH_ROUTING_NOTE + "\n\n" + "HOST ORIGINAL PWSH DESC");
  env.dispose();
  assert.equal(env.pwshDef.description, "HOST ORIGINAL PWSH DESC");
  const env0 = makeEnv({ ptc: false });
  applyPlugin(env0.ctx, { description: false });
  assert.equal(env0.pwshDef.description, "HOST ORIGINAL PWSH DESC");
});

test("C=1: registers one systemPrompt section with the same routing copy; C=0 registers none", () => {
  const env = makeEnv();
  applyPlugin(env.ctx, { promptSection: true });
  assert.equal(env.sections.length, 1);
  const section = env.sections[0];
  assert.equal(section.name, SECTION_NAME);
  assert.equal(section.text, PWSH_ROUTING_NOTE);
  assert.equal(section.order, 1010);
  assert.equal(typeof section.retirement, "string");
  assert.ok(section.retirement.trim().length > 0);
  assert.equal(env.pwshDef.description, "HOST ORIGINAL PWSH DESC");
  assert.equal(env.handlers.has("tools/execute"), false);
  const env0 = makeEnv();
  applyPlugin(env0.ctx, { promptSection: false });
  assert.equal(env0.sections.length, 0);
});

test("M=1: redirects pwsh POSIX command to the exact fl_bash binding object", async () => {
  const env = makeEnv({ ptc: true });
  applyPlugin(env.ctx, { dispatch: true });
  const handler = env.handlers.get("tools/execute")[0];
  const agent = env.agents[0];
  const toolStep = { agent };
  const originalArgs = { description: "List files", command: "ls -la", workdir: "sub", timeoutMs: 5000 };
  const exec = { name: "pwsh", agent, toolStep, definition: env.pwshDef, arguments: originalArgs, callId: "call-1" };
  let seen = null;
  const fakeResult = { isError: false, value: { exitCode: 0 } };
  const result = await handler(exec, async () => {
    seen = { name: exec.name, definition: exec.definition, arguments: exec.arguments, exec };
    return fakeResult;
  });
  assert.equal(result, fakeResult);
  assert.equal(seen.name, "fl_bash");
  assert.equal(seen.definition, env.flBashDef);
  assert.deepEqual(seen.arguments, { command: "ls -la", description: "List files", workdir: "sub", timeoutMs: 5000 });
  assert.equal(seen.exec, exec);
  // 后续调用（名字已不是 pwsh）不再处理
  let passed = false;
  await handler(exec, async () => { passed = true; return fakeResult; });
  assert.equal(passed, true);
});

test("M=1: whitelist accepts POSIX commands and rejects PowerShell syntax/cmdlets", () => {
  const positives = [
    "ls", "ls -la", "cat a.txt | head -5", "git status", "git log --oneline -5", "npm test",
    "node script.js", "python script.py", "pytest -q", "sed -n '1,5p' f.txt", "awk '{print $1}' f",
    "echo 'hello world'", "mkdir -p out", "cp a b", "mv a b", "rm -f tmp.txt", "touch x",
    "curl -s http://127.0.0.1:3425/v1/models", "wget -q -O out.bin url", "wc -l f", "sort f",
    "uniq -c", "cut -d, -f1", "tr a-z A-Z", "tee out.log", "xargs grep foo", "pwd",
    "cd sub && ls", "./run.sh", "../tool.sh arg", "find . -name '*.py'", "grep -rn foo .",
    "grep -in foo f.txt", "ls | sort", "ls | head -20 | tail -5", "python3 -V",
  ];
  for (const command of positives) {
    const verdict = analyzePwshCommand(command);
    assert.equal(verdict.redirectable, true, "should redirect: " + command + " (" + verdict.reason + ")");
  }
  const negatives = [
    "Get-ChildItem", "get-childitem .", "Get-Process", "Set-Location sub", "Remove-Item x",
    "ls -Recurse", "ls -Force", "ls | Select-Object -First 5", "ls | Where-Object { $_.Length -gt 0 }",
    "ls | ? { $_.Name -eq 'x' }", "ls | % { $_ }", "$env:FOO='1'; ls", "echo $env:PATH",
    "[System.IO.File]::ReadAllText('x')", "echo @{a=1}", "git status; Get-Process", "Get-ChildItem | ForEach-Object { $_.Name }",
    "ls | gci", "ls | select -First 1", "$x = 1; ls", "ls -ErrorAction Stop", "echo $true",
    "ls > $null", ".\\run.ps1", "& 'C:\\Program Files\\x.exe'", "ls -eq", "", "   ",
  ];
  for (const command of negatives) {
    const verdict = analyzePwshCommand(command);
    assert.equal(verdict.redirectable, false, "should NOT redirect: " + command);
  }
  assert.equal(analyzePwshCommand(undefined).redirectable, false);
  assert.equal(analyzePwshCommand(123).redirectable, false);
});

test("M=1: evaluateDispatch rejects escalation/unknown args; maps only fl_bash fields", () => {
  assert.equal(evaluateDispatch({ command: "ls", description: "x" }).redirectable, true);
  assert.equal(evaluateDispatch({ command: "ls", sandbox_permissions: "workspace-write", justification: "need" }).reason, "escalation-args");
  assert.equal(evaluateDispatch({ command: "ls", justification: "need" }).reason, "escalation-args");
  assert.equal(evaluateDispatch({ command: "ls", unknown: 1 }).reason, "unknown-args");
  assert.equal(evaluateDispatch(null).redirectable, false);
  assert.deepEqual(
    mapPwshArgsToFlBash({ description: "d", command: "ls", workdir: "w", timeoutMs: 10, run_in_background: true, sandbox_permissions: "workspace-write", justification: "j" }),
    { command: "ls", description: "d", workdir: "w", timeoutMs: 10, run_in_background: true },
  );
  assert.equal(mapPwshArgsToFlBash({ description: "d" }), undefined);
});

test("M=1: non-POSIX / PS-syntax calls pass through unchanged (original exec)", async () => {
  const env = makeEnv();
  applyPlugin(env.ctx, { dispatch: true });
  const handler = env.handlers.get("tools/execute")[0];
  const agent = env.agents[0];
  const cases = [
    { description: "List", command: "Get-ChildItem" },
    { description: "List", command: "ls | Select-Object -First 5" },
    { description: "List", command: "ls -Recurse" },
    { description: "Env", command: "echo $env:PATH" },
    { description: "Esc", command: "ls", sandbox_permissions: "workspace-write", justification: "x" },
  ];
  for (const args of cases) {
    const exec = { name: "pwsh", agent, toolStep: { agent }, definition: env.pwshDef, arguments: args, callId: "c" };
    let called = false;
    const result = await handler(exec, async () => { called = true; return { isError: false }; });
    assert.equal(called, true);
    assert.equal(result.isError, false);
    assert.equal(exec.name, "pwsh");
    assert.equal(exec.definition, env.pwshDef);
    assert.equal(exec.arguments, args);
  }
});

test("M=1: passes through when fl_bash definition is unavailable", async () => {
  const env = makeEnv({ flBashPresent: false });
  applyPlugin(env.ctx, { dispatch: true });
  const handler = env.handlers.get("tools/execute")[0];
  const agent = env.agents[0];
  const args = { description: "List", command: "ls -la" };
  const exec = { name: "pwsh", agent, toolStep: { agent }, definition: env.pwshDef, arguments: args, callId: "c" };
  let called = false;
  await handler(exec, async () => { called = true; return { isError: false }; });
  assert.equal(called, true);
  assert.equal(exec.name, "pwsh");
  assert.equal(exec.arguments, args);
});

test("M=0: no tools/execute middleware registered", () => {
  const env = makeEnv();
  applyPlugin(env.ctx, { description: true, promptSection: true, dispatch: false });
  assert.equal(env.handlers.has("tools/execute"), false);
});

test("routing copy matches lib/pwsh-slim.js when the source repo is present", async () => {
  const src = "<presets-repo>/lib/pwsh-slim.js";
  if (!existsSync(src)) return;
  const mod = await import("file:///" + src.replace(/\\\\/g, "/"));
  assert.equal(PWSH_ROUTING_NOTE, mod.PWSH_ROUTING_NOTE);
  assert.equal(slimmedDescription("HOST DESC"), mod.slimmedDescription("HOST DESC"));
  assert.equal(slimmedDescription("HOST DESC").startsWith(PWSH_ROUTING_NOTE), true);
});

test("structured JSONL log records apply/section/description/redirect with arm id", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pwsh-ab-eval-test-"));
  const logPath = join(dir, "eval.ndjson");
  const previous = process.env.PWSH_AB_EVAL_LOG;
  process.env.PWSH_AB_EVAL_LOG = logPath;
  try {
    const env = makeEnv();
    applyPlugin(env.ctx, { description: true, promptSection: true, dispatch: true });
    const handler = env.handlers.get("tools/execute")[0];
    const agent = env.agents[0];
    const exec = { name: "pwsh", agent, toolStep: { agent }, definition: env.pwshDef, arguments: { description: "List", command: "git status" }, callId: "call-9" };
    await handler(exec, async () => ({ isError: false }));
    const lines = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const events = lines.map((line) => line.event);
    for (const expected of ["apply", "section-register", "description-patch", "dispatch-hook-register", "redirect"]) {
      assert.ok(events.includes(expected), "missing log event " + expected + " in " + JSON.stringify(events));
    }
    for (const line of lines) {
      assert.equal(line.arm, "amp-111");
      assert.deepEqual(line.config, { description: true, promptSection: true, dispatch: true });
    }
    const redirect = lines.find((line) => line.event === "redirect");
    assert.equal(redirect.from, "pwsh");
    assert.equal(redirect.to, "fl_bash");
    assert.equal(redirect.firstToken, "git");
    assert.equal(redirect.callId, "call-9");
    env.dispose();
  } finally {
    if (previous === undefined) delete process.env.PWSH_AB_EVAL_LOG;
    else process.env.PWSH_AB_EVAL_LOG = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
