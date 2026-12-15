// P1（pwsh-slim）测试归档副本。
//
// 来源：research/issue-129/test_three_features.mjs 第 1 组（3 项，退役前原文），
// 唯一改动：把模块 import 从仓库 lib/pwsh-slim.js 改为本归档目录的 lib/pwsh-slim.js，
// 使其在 P1 已退役的代码树上仍可运行（断言内容未改）。
//
// 运行：node research/issue-129/archive/2026-12-16-p1-p2-retirement/test/pwsh-slim.test.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const HERE = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const pwshSlimMod = await import(pathToFileURL(path.join(HERE, "../lib/pwsh-slim.js")).href);

const results = [];
async function test(name, fn) {
  await fn();
  results.push(name);
  console.log("  PASS:", name);
}

console.log("=== 1. pwsh-slim tests（归档副本）===");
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

console.log(`\nALL ${results.length} ARCHIVED P1 TESTS PASSED!`);
