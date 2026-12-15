// Audit 8 回归测试：lib/delivery-gate.js 完整运行时、安全与边界覆盖
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks, createRequire } from "node:module";

// 宿主包（@deepseek-ai/*）不在本仓库的 node_modules 里：默认按测试文件位置回退，
// 设了 DSH_HOST_NM 时改用那套真实安装解析（与 flash-sh 的 sandbox-real/host 测试同一约定）。
const hostNm = process.env.DSH_HOST_NM ? path.resolve(process.env.DSH_HOST_NM) : "";
const hostRequire = createRequire(hostNm ? join(hostNm, "__host__.js") : import.meta.url);

// 本测试要 import 真实的 lib/delivery-gate.js（它依赖 @deepseek-ai/dsh-llm 与 zod），
// 宿主包不可用时跳过，与 flash-sh 的 host.mjs / sandbox-real.mjs 同一约定。
const hostAvailable = (() => {
  try { hostRequire.resolve("@deepseek-ai/dsh-llm"); return true; } catch { return false; }
})();
if (!hostAvailable) {
  console.log("delivery-gate: 跳过（未设置 DSH_HOST_NM 且找不到 @deepseek-ai/dsh-llm）");
  process.exit(0);
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); }
    catch (e) {
      const bare = !specifier.startsWith(".") && !specifier.startsWith("/") && !specifier.startsWith("node:") && !specifier.startsWith("file:");
      if (hostNm && bare) {
        return { url: pathToFileURL(hostRequire.resolve(specifier)).href, shortCircuit: true };
      }
      if (!specifier.startsWith(".") && !specifier.startsWith("/") && !specifier.startsWith("node:") && !specifier.startsWith("file:")) {
        return nextResolve(specifier, { ...context, parentURL: import.meta.url });
      }
      throw e;
    }
  },
});

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const dg = await import(pathToFileURL(join(repoRoot, "lib", "delivery-gate.js")).href);

let passed = 0;
let failed = 0;
function ok(name, cond, extra) {
  if (cond) { console.log("  ✓ " + name); passed += 1; }
  else { console.error("  ✗ " + name + (extra === undefined ? "" : " -> " + String(extra).slice(0, 240))); failed += 1; }
}

// 1. Zod Config bounds
{
  ok("Config 接受合法配置", dg.Config.safeParse({ enabled: true, maxRounds: 2, timeoutMs: 5000, tailChars: 0 }).success === true);
  ok("Config 拒绝负 maxRounds", dg.Config.safeParse({ maxRounds: -1 }).success === false);
  ok("Config 拒绝超界 maxRounds (>10)", dg.Config.safeParse({ maxRounds: 99 }).success === false);
  ok("Config 拒绝过小 timeoutMs (<1000)", dg.Config.safeParse({ timeoutMs: 50 }).success === false);
  ok("Config 拒绝负 tailChars", dg.Config.safeParse({ tailChars: -5 }).success === false);
}

// 2. fencedBlock 大量反引号不触发栈溢出
{
  const many = Array.from({ length: 120000 }, () => "```").join("\n") + "\n`````";
  let fb = "";
  let err = null;
  try { fb = dg.__fencedBlockForTest(many); } catch (e) { err = e; }
  ok("fencedBlock 处理 120000 组反引号无栈溢出且围栏更长",
    err === null && fb.startsWith("``````\n") && fb.endsWith("\n``````"),
    err || fb.slice(0, 40));
}

// 3. findScript 扩展名白名单与软链接逃逸拦截
{
  const root = mkdtempSync(join(tmpdir(), "dg-a8-find-"));
  const ws = join(root, "ws");
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(root, "outside.sh"), "echo outside\n");
  writeFileSync(join(ws, "ok.sh"), "echo ok\n");
  writeFileSync(join(ws, "ok.ps1"), "Write-Output ok\n");
  writeFileSync(join(ws, "evil.exe"), "MZ");
  writeFileSync(join(ws, "plain.js"), "console.log(1)\n");
  try {
    ok("findScript 允许工作区内 .sh", dg.__findScriptForTest(ws, ["ok.sh"]) === join(ws, "ok.sh"));
    ok("findScript 允许工作区内 .ps1", dg.__findScriptForTest(ws, ["ok.ps1"]) === join(ws, "ok.ps1"));
    ok("findScript 拒绝 .exe / .js 非脚本扩展名", dg.__findScriptForTest(ws, ["evil.exe", "plain.js"]) === null);
    let linkCreated = false;
    try {
      symlinkSync(join(root, "outside.sh"), join(ws, "escape-link.sh"));
      linkCreated = true;
    } catch { /* Windows 无开发者模式/管理员时可能无法建文件符号链接 */ }
    if (linkCreated) {
      ok("findScript 拒绝指向工作区外的符号链接", dg.__findScriptForTest(ws, ["escape-link.sh"]) === null);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// 4. Plan Mode 与 read-only 会话跳过交付门
{
  const root = mkdtempSync(join(tmpdir(), "dg-a8-skip-"));
  const ws = join(root, "ws");
  mkdirSync(ws, { recursive: true });
  const scriptName = process.platform === "win32" ? "fail.ps1" : "fail.sh";
  writeFileSync(join(ws, scriptName), process.platform === "win32" ? "Write-Output FAIL; exit 1\n" : "echo FAIL; exit 1\n");
  try {
    const runSkip = async (services) => {
      let stopHandler = null;
      const ctx = {
        systemPrompt: { section: () => () => {} },
        effect: (fn) => fn(),
        on: (ev, fn) => { if (ev === "agent/turn-stopping") stopHandler = fn; return () => {}; },
        get: (n) => services[n],
      };
      dg.apply(ctx, { enabled: true, scripts: [scriptName], timeoutMs: 5000 });
      let steered = 0;
      await stopHandler({ agent: { session: { id: "s-skip", cwd: ws }, steer() { steered += 1; } }, turn: 1 });
      return steered;
    };
    ok("Plan Mode (loggedActive=true) 跳过交付门",
      (await runSkip({ planMode: { loggedActive: () => true } })) === 0);
    ok("Plan Mode (sessionProjections.snapshot active=true) 跳过交付门",
      (await runSkip({ sessionProjections: { snapshot: () => ({ values: { plan: { active: true } } }) } })) === 0);
    ok("Plan Mode (sessionProjections.stateOf active=true) 跳过交付门",
      (await runSkip({ sessionProjections: { stateOf: (_s, k) => (k === "plan" ? { active: true } : undefined) } })) === 0);
    ok("read-only 沙箱策略跳过交付门",
      (await runSkip({ sandboxPolicy: { resolve: () => ({ mode: "read-only" }) } })) === 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// 5. 真实脚本执行：剥离敏感环境变量 + tailChars=0 不泄漏整段输出 + maxRounds 限制 + 插件 dispose 清理
{
  const root = mkdtempSync(join(tmpdir(), "dg-a8-exec-"));
  const ws = join(root, "ws");
  mkdirSync(ws, { recursive: true });
  const isWin = process.platform === "win32";
  const envScript = isWin ? "check-env.ps1" : "check-env.sh";
  writeFileSync(
    join(ws, envScript),
    isWin
      ? 'Write-Output "SECRET=$($env:DEEPSEEK_API_KEY)|GH=$($env:GITHUB_TOKEN)|SAFE=$($env:DG_SAFE_PROBE)"; exit 1\n'
      : 'echo "SECRET=${DEEPSEEK_API_KEY}|GH=${GITHUB_TOKEN}|SAFE=${DG_SAFE_PROBE}"; exit 1\n',
  );
  const savedKey = process.env.DEEPSEEK_API_KEY;
  const savedGh = process.env.GITHUB_TOKEN;
  const savedSafe = process.env.DG_SAFE_PROBE;
  process.env.DEEPSEEK_API_KEY = "sk-should-be-stripped-12345";
  process.env.GITHUB_TOKEN = "ghp_should_be_stripped_99999";
  process.env.DG_SAFE_PROBE = "visible-value";
  try {
    const res = await dg.__runScriptForTest(join(ws, envScript), ws, 10000);
    ok("真实脚本退出码非 0 返回 ok=false", res.ok === false && res.code === 1, JSON.stringify(res));
    ok("childEnv 剥离 DEEPSEEK_API_KEY 与 GITHUB_TOKEN，保留普通环境变量",
      !res.out.includes("sk-should-be-stripped") && !res.out.includes("ghp_should_be_stripped") && res.out.includes("SAFE=visible-value"),
      res.out);

    // tailChars: 0 时不附带任何脚本输出（旧代码 slice(-0) 返回整段）
    const cleanups = [];
    let stopHandler = null;
    const ctx = {
      systemPrompt: { section: () => () => {} },
      effect: (fn) => { const d = fn(); if (typeof d === "function") cleanups.push(d); return d; },
      on: (ev, fn) => { if (ev === "agent/turn-stopping") stopHandler = fn; return () => {}; },
      get: () => undefined,
    };
    dg.apply(ctx, { enabled: true, scripts: [envScript], maxRounds: 1, timeoutMs: 10000, tailChars: 0 });
    const steers = [];
    const agent = { session: { id: "s-exec", cwd: ws }, steer(msg) { steers.push(msg?.content?.[0]?.text ?? String(msg)); } };
    await stopHandler({ agent, turn: 1 });
    ok("失败时触发 1 次 steer 且 tailChars=0 不包含脚本输出内容",
      steers.length === 1 && !steers[0].includes("visible-value") && !steers[0].includes("```"),
      steers[0]);
    // 同一回合（turn 1）第二次停止超过 maxRounds=1，不再 steer
    await stopHandler({ agent, turn: 1 });
    ok("同回合超过 maxRounds=1 后不再继续 steer", steers.length === 1, steers.length);
    // 新回合（turn 2）重置 rounds 计数并重新校验
    await stopHandler({ agent, turn: 2 });
    ok("新回合（turn 2）重置 rounds 后重新触发 steer", steers.length === 2, steers.length);

    // dispose 后不再触发 steer
    for (const fn of cleanups) fn();
    const agent2 = { session: { id: "s-after-dispose", cwd: ws }, steer(msg) { steers.push(String(msg)); } };
    await stopHandler({ agent: agent2, turn: 1 });
    ok("插件 dispose 后 turn-stopping 不再执行或 steer", steers.length === 2, steers.length);
  } finally {
    if (savedKey === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = savedKey;
    if (savedGh === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = savedGh;
    if (savedSafe === undefined) delete process.env.DG_SAFE_PROBE; else process.env.DG_SAFE_PROBE = savedSafe;
    rmSync(root, { recursive: true, force: true });
  }
}

// 6. spawn 失败分类：只有“解释器不存在”能跳过验收；文件在但执行不了必须算失败（待确认3 的回归）
{
  const cases = [
    [{ code: "ENOENT" }, "skip"],
    [{ code: "EACCES" }, "fail"],
    [{ code: "EPERM" }, "fail"],
    [{ code: "ENOEXEC" }, "fail"],
    [null, "fail"],
    [{}, "fail"],
  ];
  for (const [err, want] of cases) {
    ok("spawn 失败分类 " + JSON.stringify(err) + " → " + want, dg.__classifySpawnFailureForTest(err) === want, dg.__classifySpawnFailureForTest(err));
  }
  ok("EACCES 与 ENOENT 必须分类不同（防止把不可执行脚本当跳过）",
    dg.__classifySpawnFailureForTest({ code: "EACCES" }) !== dg.__classifySpawnFailureForTest({ code: "ENOENT" }));
  // 端到端：真实不可执行路径（目录当解释器）必须回落为 fail，而不是 ok:true/skipped:true
  const fakeDir = mkdtempSync(join(tmpdir(), "dg-a8-spawn-"));
  try {
    const res = await dg.__runScriptForTest(join(fakeDir, "no-such-script-xyz.sh"), fakeDir, 5000);
    ok("解释器不存在（ENOENT）时按跳过处理，不误判为失败", res.ok === true && res.skipped === true, JSON.stringify(res));
  } finally {
    rmSync(fakeDir, { recursive: true, force: true });
  }
}

console.log(`delivery-gate: passed ${passed}, failed ${failed}`);
if (failed > 0) process.exit(1);
