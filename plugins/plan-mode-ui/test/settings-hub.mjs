// 可扩展设置中心（PlanSettings / ContextTab / RuntimeTab）与独立降级回归测试。
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
let failed = 0;
function ok(name, cond, extra) {
  if (!cond) { console.error("✗ " + name + (extra === undefined ? "" : "  -> " + JSON.stringify(extra))); failed += 1; }
  else console.log("✓ " + name);
}

// 轻量无依赖 React 桩：支持 createElement / Fragment / useState / useEffect / useRef，用于直接断言 DOM 树结构与交互
function createMiniReact() {
  const Fragment = Symbol("Fragment");
  let hookIdx = 0;
  let hookStore = [];
  let effects = [];
  let onUpdate = null;

  function useState(initial) {
    const store = hookStore;
    const i = hookIdx++;
    if (!(i in store)) store[i] = typeof initial === "function" ? initial() : initial;
    const set = (next) => {
      const val = typeof next === "function" ? next(store[i]) : next;
      if (!Object.is(val, store[i])) {
        store[i] = val;
        if (onUpdate) onUpdate();
      }
    };
    return [store[i], set];
  }
  function useRef(initial) {
    const i = hookIdx++;
    if (!(i in hookStore)) hookStore[i] = { current: initial };
    return hookStore[i];
  }
  function useEffect(fn) {
    effects.push(fn);
  }
  function createElement(type, props, ...children) {
    return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) };
  }
  function renderComponent(Comp, props = {}, stateMap = new Map(), keyPath = "root") {
    const prevHooks = hookStore;
    const prevIdx = hookIdx;
    if (!stateMap.has(keyPath)) stateMap.set(keyPath, []);
    hookStore = stateMap.get(keyPath);
    hookIdx = 0;
    const out = Comp(props);
    hookStore = prevHooks;
    hookIdx = prevIdx;
    return expand(out, stateMap, keyPath);
  }
  function expand(node, stateMap, keyPath) {
    if (node === null || node === undefined || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map((c, idx) => expand(c, stateMap, keyPath + "." + idx));
    if (typeof node.type === "function") {
      const k = node.props && node.props.key !== undefined ? String(node.props.key) : (node.type.name || "fn");
      return renderComponent(node.type, node.props, stateMap, keyPath + "/" + k);
    }
    return { ...node, children: (node.children || []).map((c, idx) => expand(c, stateMap, keyPath + "." + idx)) };
  }
  function findAll(tree, pred, acc = []) {
    if (!tree || typeof tree !== "object") return acc;
    if (Array.isArray(tree)) { for (const x of tree) findAll(x, pred, acc); return acc; }
    if (pred(tree)) acc.push(tree);
    if (Array.isArray(tree.children)) { for (const c of tree.children) findAll(c, pred, acc); }
    return acc;
  }
  function textOf(tree) {
    if (tree === null || tree === undefined) return "";
    if (typeof tree === "string" || typeof tree === "number") return String(tree);
    if (Array.isArray(tree)) return tree.map(textOf).join("");
    if (typeof tree === "object" && Array.isArray(tree.children)) return tree.children.map(textOf).join("");
    return "";
  }
  return {
    React: { Fragment, createElement, useState, useRef, useEffect, useLayoutEffect: useEffect },
    render: (Comp, stateMap = new Map()) => { effects = []; return { tree: renderComponent(Comp, {}, stateMap, "root"), stateMap, runEffects: () => effects.forEach((f) => { try { f(); } catch {} }) }; },
    findAll,
    textOf,
    setOnUpdate: (fn) => { onUpdate = fn; },
  };
}

let settingsMode = "404";
let postedBodies = [];
let mockBundleSnapshot = {
  ok: true,
  schemaVersion: 1,
  version: "0.4.3",
  capabilities: { planMode: true, context: true, runtime: true },
  context: {
    limits: { ratioMin: 0.10, ratioMax: 0.95, ratioStep: 0.01, retainMin: 0, retainMax: 500000 },
    envLocks: { any: false, auto: false, thresholdRatio: false, retainTokens: false, vars: [] },
    presets: [
      {
        id: "flash-lean-ptc-v3-5", name: "精简·混合 v3.5", role: "效率优先",
        defaults: { auto: true, thresholdRatio: 0.25, retainTokens: 20000 },
        effective: { auto: true, thresholdRatio: 0.25, retainTokens: 20000, mode: "eager" },
        sources: { auto: "default", thresholdRatio: "default", retainTokens: "default" },
        override: null, modified: false,
      },
      {
        id: "flash-lean-ptc-v3-5-balance", name: "精简·混合 v3.5 balance", role: "复杂长任务",
        defaults: { auto: true, thresholdRatio: 0.35, retainTokens: 20000 },
        effective: { auto: true, thresholdRatio: 0.35, retainTokens: 20000, mode: "custom" },
        sources: { auto: "default", thresholdRatio: "default", retainTokens: "default" },
        override: null, modified: false,
      },
    ],
    updatedAt: null,
  },
  runtime: {
    features: { core: "mounted", promptCache: "mounted", alias: "mounted", planMode: "mounted" },
    deliveryGateEnabled: false,
    preferFlBash: true,
    flBashPlatform: true,
    modifiedFilesCount: 0,
    legacyOverridesCount: 0,
  },
  liveSync: { activeAgents: 1, syncedAgents: 1, readOnlyAgents: 0 },
};

let loadedMod = null;
globalThis.window = {
  __ModuleLoader__: { load: (m) => { loadedMod = m; } },
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
};
globalThis.document = {
  hidden: false,
  querySelectorAll: () => [],
  getElementById: () => null,
};
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url, "http://127.0.0.1:3081");
  if (u.pathname === "/api/plan-mode/state") {
    return { ok: true, status: 200, json: async () => ({ ok: true, tier: "off", scope: "auto", max: false, autoApprove: false, phase: "idle", native: false, indicator: "off", settings: { source: "default", default: { tier: "off", scope: "auto", max: false, autoApprove: false } } }) };
  }
  if (u.pathname === "/api/flash-presets/core") {
    if (settingsMode === "404") return { ok: false, status: 404, json: async () => ({ ok: false }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, core: { version: "0.4.3", installed: true, active: true, mode: "patched", targets: ["glob", "grep"], scopes: 1 } }) };
  }
  if (u.pathname === "/api/flash-presets/settings") {
    if (settingsMode === "404") return { ok: false, status: 404, json: async () => ({ ok: false }) };
    if (settingsMode === "403") return { ok: false, status: 403, json: async () => ({ ok: false, message: "forbidden" }) };
    if ((init.method || "GET") === "POST") {
      const parsed = JSON.parse(init.body || "{}");
      postedBodies.push(parsed);
      const next = structuredClone(mockBundleSnapshot);
      if (parsed.context?.resetAll) {
        next.context.presets.forEach((p) => { p.effective = { ...p.defaults, mode: "eager" }; p.modified = false; p.override = null; p.sources = { auto: "default", thresholdRatio: "default", retainTokens: "default" }; });
      } else if (parsed.context?.presets) {
        for (const [id, op] of Object.entries(parsed.context.presets)) {
          const target = next.context.presets.find((p) => p.id === id);
          if (!target) continue;
          if (op.reset) {
            target.effective = { ...target.defaults, mode: "eager" };
            target.modified = false;
            target.override = null;
            target.sources = { auto: "default", thresholdRatio: "default", retainTokens: "default" };
          } else {
            if (typeof op.thresholdRatio === "number") { target.effective.thresholdRatio = op.thresholdRatio; target.sources.thresholdRatio = "panel"; }
            if (typeof op.auto === "boolean") { target.effective.auto = op.auto; target.sources.auto = "panel"; }
            if (typeof op.retainTokens === "number") { target.effective.retainTokens = op.retainTokens; target.sources.retainTokens = "panel"; }
            target.modified = true;
          }
        }
      }
      mockBundleSnapshot = next;
      return { ok: true, status: 200, json: async () => next };
    }
    return { ok: true, status: 200, json: async () => mockBundleSnapshot };
  }
  return { ok: false, status: 404, json: async () => ({ ok: false }) };
};

// 1. 独立版 plugins/plan-mode-ui/lib/client.js：侧栏标签保持「计划模式」，404 优雅降级
const mini = createMiniReact();
await import(pathToFileURL(join(HERE, "..", "lib", "client.js")).href + "?hub1=" + Date.now());
const standalone = loadedMod.factory(() => mini.React);
const registeredStandalone = [];
standalone.apply({
  slots: {
    inject: (_name, fn) => fn(),
    register: (meta, comp) => { registeredStandalone.push({ meta, comp }); },
  },
});
const standaloneSec = registeredStandalone.find((r) => r.meta.name === "settings.section");
ok("独立版 client.js 侧栏标签默认保持「计划模式」", standaloneSec && standaloneSec.meta.label() === "计划模式", standaloneSec?.meta?.label?.());
ok("resolveSettingsTabs(null) 仅保留计划模式单页", JSON.stringify(standalone.__resolveSettingsTabs(null).map((t) => t.id)) === '["plan"]');
await standalone.__fetchBundleSettings();
ok("独立版遇 /api/flash-presets/settings 404 静默降级为 unavailable 且无报错",
  standalone.__debug.bundleSettingsStatus === "unavailable" && standalone.__debug.bundleSettingsError === "");
{
  const r0 = mini.render(standalone.__PlanSettings);
  const tabs = mini.findAll(r0.tree, (n) => n.props && n.props.role === "tablist");
  const title = mini.findAll(r0.tree, (n) => n.props && n.props.className === "pmo-set-title");
  ok("独立版降级渲染单页计划模式且不展示多 Tab 栏", tabs.length === 0 && mini.textOf(title) === "计划模式");
}
standalone.dispose();

// 2. 组合包版 lib/client.js：侧栏标签升级「Flash 预设」，展开三分区工作台与每预设独立滑块
settingsMode = "ok";
const mini2 = createMiniReact();
await import(pathToFileURL(join(HERE, "..", "..", "..", "lib", "client.js")).href + "?hub2=" + Date.now());
const bundled = loadedMod.factory(() => mini2.React);
const registeredBundle = [];
bundled.apply({
  slots: {
    inject: (_name, fn) => fn(),
    register: (meta, comp) => { registeredBundle.push({ meta, comp }); },
  },
});
const bundleSec = registeredBundle.find((r) => r.meta.name === "settings.section");
ok("组合包版 lib/client.js 侧栏标签升级为「Flash 预设」", bundleSec && bundleSec.meta.label() === "Flash 预设", bundleSec?.meta?.label?.());
await bundled.__fetchBundleSettings();
ok("组合包拉取设置成功并解析 3 个可扩展分区",
  bundled.__debug.bundleSettingsStatus === "ready"
  && JSON.stringify(bundled.__resolveSettingsTabs(bundled.__debug.bundleSettings.capabilities).map((t) => t.id)) === '["plan","context","runtime"]');

// 渲染完整工作台并切换至「上下文管理」与「组件与扩展」
{
  const sm = new Map();
  let cur = mini2.render(bundled.__PlanSettings, sm);
  const titleNode = mini2.findAll(cur.tree, (n) => n.props && n.props.className === "pmo-set-title");
  const tabBtns = mini2.findAll(cur.tree, (n) => n.props && n.props.role === "tab");
  ok("组合包设置页标题为「Flash 预设」且渲染 3 个 Tab（含预设数角标）",
    mini2.textOf(titleNode) === "Flash 预设"
    && tabBtns.length === 3
    && mini2.textOf(tabBtns[1]).includes("上下文管理") && mini2.textOf(tabBtns[1]).includes("2"));

  // 切到「上下文管理」Tab
  tabBtns[1].props.onClick();
  cur = mini2.render(bundled.__PlanSettings, sm);
  const sliders = mini2.findAll(cur.tree, (n) => n.type === "input" && n.props && n.props.type === "range");
  ok("上下文管理页为每个预设渲染独立滑块（10%–95%，步长 1%）",
    sliders.length === 2
    && sliders[0].props.min === 10 && sliders[0].props.max === 95 && sliders[0].props.step === 1 && sliders[0].props.value === 25
    && sliders[1].props.value === 35);

  // 滑块拖动松手：pointerup + mouseup + blur 连续触发只应发一次 POST（防重复提交）
  postedBodies = [];
  sliders[0].props.onChange({ target: { value: "62" } });
  sliders[0].props.onPointerUp();
  sliders[0].props.onMouseUp();
  sliders[0].props.onBlur();
  await new Promise((r) => setTimeout(r, 15));
  ok("滑块松手连续触发 pointerup/mouseup/blur 仅提交 1 次 POST",
    postedBodies.length === 1 && postedBodies[0].context?.presets?.["flash-lean-ptc-v3-5"]?.thresholdRatio === 0.62,
    postedBodies);

  // 点击第一张卡的快捷按钮「保守 90%」，验证 POST 仅修改该预设
  postedBodies = [];
  cur = mini2.render(bundled.__PlanSettings, sm);
  const quick90 = mini2.findAll(cur.tree, (n) => n.type === "button" && n.props && n.props.className === "pmo-ctx-quick" && mini2.textOf(n) === "保守 90%")[0];
  quick90.props.onClick();
  await new Promise((r) => setTimeout(r, 15));
  ok("点击快捷档位精确写入对应预设并更新热同步提示",
    postedBodies.length === 1
    && postedBodies[0].context?.presets?.["flash-lean-ptc-v3-5"]?.thresholdRatio === 0.9
    && bundled.__debug.bundleSaveNote.includes("同步到 1 个活跃对话"),
    { postedBodies, note: bundled.__debug.bundleSaveNote });

  // 展开「高级参数」验证 retainTokens 档位按钮
  cur = mini2.render(bundled.__PlanSettings, sm);
  const advBtn = mini2.findAll(cur.tree, (n) => n.type === "button" && n.props && n.props.className === "pmo-ctx-advbtn")[0];
  advBtn.props.onClick();
  cur = mini2.render(bundled.__PlanSettings, sm);
  const advBox = mini2.findAll(cur.tree, (n) => n.props && n.props.className === "pmo-ctx-adv");
  ok("展开高级参数展示 retainTokens 保留预算控制项", advBox.length === 1 && mini2.textOf(advBox[0]).includes("retainTokens") && mini2.textOf(advBox[0]).includes("40K"));

  // 动态扩展性：后端返回 3 个预设 + 环境变量锁定时，UI 自动渲染 3 根滑块并置灰锁定项 + 提示条
  mockBundleSnapshot.context.presets.push({
    id: "flash-future-v4", name: "未来预设 v4", role: "实验",
    defaults: { auto: true, thresholdRatio: 0.55, retainTokens: 20000 },
    effective: { auto: true, thresholdRatio: 0.90, retainTokens: 20000, mode: "late" },
    sources: { auto: "default", thresholdRatio: "env", retainTokens: "default" },
    override: null, modified: false,
  });
  mockBundleSnapshot.context.envLocks = { any: true, auto: false, thresholdRatio: true, retainTokens: false, vars: [{ name: "DSH_FLASH_PRESETS_COMPACTION_RATIO", value: "0.9" }] };
  await bundled.__fetchBundleSettings();
  cur = mini2.render(bundled.__PlanSettings, sm);
  const sliders3 = mini2.findAll(cur.tree, (n) => n.type === "input" && n.props && n.props.type === "range");
  const banner = mini2.findAll(cur.tree, (n) => n.props && n.props.className === "pmo-set-banner");
  ok("动态适配多预设列表且环境变量锁定时展示提示条并置灰滑块",
    sliders3.length === 3 && sliders3.every((s) => s.props.disabled === true)
    && banner.length === 1 && mini2.textOf(banner[0]).includes("DSH_FLASH_PRESETS_COMPACTION_RATIO=0.9"));

  // 切到「组件与扩展」Tab
  const tabsNow = mini2.findAll(cur.tree, (n) => n.props && n.props.role === "tab");
  tabsNow[2].props.onClick();
  cur = mini2.render(bundled.__PlanSettings, sm);
  const rtText = mini2.textOf(cur.tree);
  ok("组件与扩展页承接运行状态、Shell 隔离、前缀缓存/别名、交付门及扩展说明",
    rtText.includes("run_code 只读并发优化")
    && rtText.includes("Windows Shell 隔离")
    && rtText.includes("前缀缓存稳定器")
    && rtText.includes("交付门")
    && rtText.includes("统一注册表"));
}

// 3. formatLiveSyncNote 与错误处理
ok("formatLiveSyncNote 区分热同步 / 只读 / 默认新建",
  bundled.__formatLiveSyncNote({ syncedAgents: 2, readOnlyAgents: 0 }).includes("2 个活跃对话")
  && bundled.__formatLiveSyncNote({ syncedAgents: 0, readOnlyAgents: 1 }).includes("重启后生效")
  && bundled.__formatLiveSyncNote(null).includes("新建对话即生效"));

settingsMode = "403";
const errRes = await bundled.__saveBundleSettings({ context: { resetAll: true } });
ok("POST 遇 403 拒绝时记录错误状态而不静默成功",
  errRes.ok === false && bundled.__debug.bundleSaveState === "error" && bundled.__debug.bundleSettingsError.length > 0);

bundled.dispose();
ok("dispose 清理组合包设置状态", bundled.__debug.bundleSettings === null && bundled.__debug.bundleSettingsStatus === "idle");

// 4. Phase 2a（方案 A1）：/api/flash-presets/settings 读写持久化 features.longTaskMonitor（默认 true，严格布尔校验）
{
  const repoRoot = join(HERE, "..", "..", "..");
  const ss = await import(pathToFileURL(join(repoRoot, "lib", "settings-store.js")).href + "?p2a=" + Date.now());
  const sr = await import(pathToFileURL(join(repoRoot, "lib", "settings-route.js")).href + "?p2a=" + Date.now());
  const sHome = mkdtempSync(join(tmpdir(), "pmui-set-mon-"));
  try {
    const env = { DSH_HOME: sHome };
    const store = ss.createSettingsStore({ env });
    const handler = sr.createSettingsHandler({
      version: "0.4.4",
      store,
      profileCompactionCfg: {},
      userBasicCfg: null,
      env,
      getRuntimeInfo: () => ({ features: { planMode: "mounted", core: "mounted" }, deliveryGateEnabled: false, preferFlBash: true, flBashPlatform: true, modifiedFilesCount: 0, legacyOverridesCount: 0 }),
    });
    const fakeCtx = { get: (n) => (n === "connection" ? { admit: () => ({ peer: { principal: { kind: "owner" } } }) } : undefined) };
    const callSettings = (method, body) => new Promise((resolve) => {
      const req = new EventEmitter();
      req.method = method;
      req.url = "/api/flash-presets/settings";
      req.headers = {
        host: "127.0.0.1:3081",
        origin: "http://127.0.0.1:3081",
        "sec-fetch-site": "same-origin",
        "x-plan-mode-client": "1",
        ...(method === "POST" ? { "content-type": "application/json" } : {}),
      };
      req.resume = () => {};
      let status = 200;
      const res = {
        writeHead(code) { status = code; },
        setHeader() {},
        end(text) { let parsed = text; try { parsed = JSON.parse(text); } catch {} resolve({ status, body: parsed }); },
      };
      handler(req, res, fakeCtx, undefined);
      if (body !== undefined) req.emit("data", Buffer.from(typeof body === "string" ? body : JSON.stringify(body)));
      req.emit("end");
    });

    // 默认值：未落盘时 GET 返回 features.longTaskMonitor === true
    const g0 = await callSettings("GET");
    ok("方案 A1：GET /api/flash-presets/settings 默认返回 features.longTaskMonitor=true",
      g0.status === 200 && g0.body?.features?.longTaskMonitor === true,
      JSON.stringify({ status: g0.status, features: g0.body?.features }));

    // 校验器：接受布尔开关，拒绝非布尔值、未知键、空对象与原型污染
    ok("方案 A1：validateContextPatch 接受 { features: { longTaskMonitor: false|true } }",
      ss.validateContextPatch({ features: { longTaskMonitor: false } }).ok === true
      && ss.validateContextPatch({ features: { longTaskMonitor: true } }).ok === true);
    ok("方案 A1：validateContextPatch 拒绝非布尔 longTaskMonitor 与非法 features 负载",
      !ss.validateContextPatch({ features: { longTaskMonitor: "false" } }).ok
      && !ss.validateContextPatch({ features: { longTaskMonitor: 1 } }).ok
      && !ss.validateContextPatch({ features: { longTaskMonitor: 0 } }).ok
      && !ss.validateContextPatch({ features: { longTaskMonitor: null } }).ok
      && !ss.validateContextPatch({ features: {} }).ok
      && !ss.validateContextPatch({ features: { unknownFlag: true } }).ok
      && !ss.validateContextPatch({ features: false }).ok
      && !ss.validateContextPatch(JSON.parse('{"features":{"__proto__":false}}')).ok);

    // 预置既有预设覆盖与未来 features，验证 POST 拒绝非法值且合法写入保留其他字段并落盘
    mkdirSync(join(sHome, "flash-presets"), { recursive: true });
    writeFileSync(ss.settingsPath(env), JSON.stringify({
      schemaVersion: 1,
      context: { presets: { "flash-lean-ptc-v3-5": { thresholdRatio: 0.42 } } },
      features: { futureFlag: { enabled: true } },
    }), "utf8");
    const badPost = await callSettings("POST", { features: { longTaskMonitor: "no" } });
    ok("方案 A1：POST 非布尔 features.longTaskMonitor 返回 400 拒绝", badPost.status === 400, JSON.stringify(badPost));

    const offPost = await callSettings("POST", { features: { longTaskMonitor: false } });
    const reloadedOff = ss.createSettingsStore({ env }).getState();
    ok("方案 A1：POST { features: { longTaskMonitor: false } } 原子落盘且保留既有预设覆盖与未来 features",
      offPost.status === 200 && offPost.body?.features?.longTaskMonitor === false
      && reloadedOff.features?.longTaskMonitor === false
      && reloadedOff.features?.futureFlag?.enabled === true
      && reloadedOff.context?.presets?.["flash-lean-ptc-v3-5"]?.thresholdRatio === 0.42,
      JSON.stringify({ offPost: offPost.body?.features, reloadedOff }));

    const gOff = await callSettings("GET");
    ok("方案 A1：重启/刷新后 GET 读回 features.longTaskMonitor=false",
      gOff.status === 200 && gOff.body?.features?.longTaskMonitor === false,
      JSON.stringify(gOff.body?.features));

    const onPost = await callSettings("POST", { features: { longTaskMonitor: true } });
    const reloadedOn = ss.createSettingsStore({ env }).getState();
    ok("方案 A1：POST 重新开启 features.longTaskMonitor=true 并落盘生效",
      onPost.status === 200 && onPost.body?.features?.longTaskMonitor === true
      && reloadedOn.features?.longTaskMonitor === true,
      JSON.stringify({ onPost: onPost.body?.features, reloadedOn: reloadedOn.features }));

    // 方案 B：features.idleTimeoutSec 默认 300s，严格校验 0 或 30..600 整数并原子落盘
    ok("方案 B：GET /api/flash-presets/settings 默认返回 features.idleTimeoutSec=300",
      g0.status === 200 && g0.body?.features?.idleTimeoutSec === 300,
      JSON.stringify(g0.body?.features));
    ok("方案 B：validateContextPatch 接受 0 / 30 / 300 / 600 与联合 features 补丁",
      ss.validateContextPatch({ features: { idleTimeoutSec: 0 } }).ok === true
      && ss.validateContextPatch({ features: { idleTimeoutSec: 30 } }).ok === true
      && ss.validateContextPatch({ features: { idleTimeoutSec: 300 } }).ok === true
      && ss.validateContextPatch({ features: { idleTimeoutSec: 600 } }).ok === true
      && ss.validateContextPatch({ features: { longTaskMonitor: false, idleTimeoutSec: 120 } }).ok === true);
    ok("方案 B：validateContextPatch 拒绝非法 idleTimeoutSec（非整数/越界/字符串/负数）",
      !ss.validateContextPatch({ features: { idleTimeoutSec: "300" } }).ok
      && !ss.validateContextPatch({ features: { idleTimeoutSec: -1 } }).ok
      && !ss.validateContextPatch({ features: { idleTimeoutSec: 15 } }).ok
      && !ss.validateContextPatch({ features: { idleTimeoutSec: 29 } }).ok
      && !ss.validateContextPatch({ features: { idleTimeoutSec: 601 } }).ok
      && !ss.validateContextPatch({ features: { idleTimeoutSec: 120.5 } }).ok
      && !ss.validateContextPatch({ features: { idleTimeoutSec: null } }).ok
      && !ss.validateContextPatch({ features: { idleTimeoutSec: true } }).ok);
    const badIdlePost = await callSettings("POST", { features: { idleTimeoutSec: 15 } });
    ok("方案 B：POST 越界 idleTimeoutSec=15 返回 400 拒绝", badIdlePost.status === 400, JSON.stringify(badIdlePost));
    const idle120Post = await callSettings("POST", { features: { idleTimeoutSec: 120 } });
    const reloaded120 = ss.createSettingsStore({ env }).getState();
    ok("方案 B：POST { features: { idleTimeoutSec: 120 } } 原子落盘且保留其他 features 与预设覆盖",
      idle120Post.status === 200 && idle120Post.body?.features?.idleTimeoutSec === 120
      && reloaded120.features?.idleTimeoutSec === 120
      && reloaded120.features?.longTaskMonitor === true
      && reloaded120.features?.futureFlag?.enabled === true
      && reloaded120.context?.presets?.["flash-lean-ptc-v3-5"]?.thresholdRatio === 0.42,
      JSON.stringify({ resp: idle120Post.body?.features, disk: reloaded120 }));
    const idle0Post = await callSettings("POST", { features: { idleTimeoutSec: 0 } });
    const gIdle0 = await callSettings("GET");
    ok("方案 B：POST idleTimeoutSec=0 关闭看门狗并 GET 读回 0",
      idle0Post.status === 200 && idle0Post.body?.features?.idleTimeoutSec === 0
      && gIdle0.status === 200 && gIdle0.body?.features?.idleTimeoutSec === 0,
      JSON.stringify({ post: idle0Post.body?.features, get: gIdle0.body?.features }));
  } finally {
    rmSync(sHome, { recursive: true, force: true });
  }
}

// 5. Phase 2b（浮层第 4 标签页「监控」、三段式 MonitorView、外层角标、设置页开关与关窗/切页停采清理）
{
  function createLifecycleReact() {
    const Fragment = Symbol("Fragment");
    let hookIdx = 0;
    let hookStore = [];
    let pendingEffects = [];
    let activePaths = new Set();
    const effectSlots = new Map(); // keyPath -> Map<idx, { deps, cleanup }>

    function depsChanged(prev, next) {
      if (!prev || !next) return true;
      if (prev.length !== next.length) return true;
      for (let i = 0; i < prev.length; i++) if (!Object.is(prev[i], next[i])) return true;
      return false;
    }
    let curPath = "root";
    function useState(initial) {
      const store = hookStore;
      const i = hookIdx++;
      if (!(i in store)) store[i] = typeof initial === "function" ? initial() : initial;
      const set = (next) => { store[i] = typeof next === "function" ? next(store[i]) : next; };
      return [store[i], set];
    }
    function useRef(initial) {
      const i = hookIdx++;
      if (!(i in hookStore)) hookStore[i] = { current: initial };
      return hookStore[i];
    }
    function useEffect(fn, deps) {
      const i = hookIdx++;
      pendingEffects.push({ path: curPath, idx: i, fn, deps });
    }
    function createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) };
    }
    function renderComp(Comp, props, stateMap, keyPath) {
      activePaths.add(keyPath);
      const prevHooks = hookStore, prevIdx = hookIdx, prevPath = curPath;
      if (!stateMap.has(keyPath)) stateMap.set(keyPath, []);
      hookStore = stateMap.get(keyPath);
      hookIdx = 0;
      curPath = keyPath;
      const out = Comp(props || {});
      hookStore = prevHooks;
      hookIdx = prevIdx;
      curPath = prevPath;
      return expand(out, stateMap, keyPath);
    }
    function expand(node, stateMap, keyPath) {
      if (node === null || node === undefined || typeof node !== "object") return node;
      if (Array.isArray(node)) return node.map((c, idx) => expand(c, stateMap, keyPath + "." + idx));
      if (typeof node.type === "function") {
        const k = node.props && node.props.key !== undefined ? String(node.props.key) : (node.type.name || "fn");
        return renderComp(node.type, node.props, stateMap, keyPath + "/" + k);
      }
      return { ...node, children: (node.children || []).map((c, idx) => expand(c, stateMap, keyPath + "." + idx)) };
    }
    function findAll(tree, pred, acc = []) {
      if (!tree || typeof tree !== "object") return acc;
      if (Array.isArray(tree)) { for (const x of tree) findAll(x, pred, acc); return acc; }
      if (pred(tree)) acc.push(tree);
      if (Array.isArray(tree.children)) { for (const c of tree.children) findAll(c, pred, acc); }
      return acc;
    }
    function textOf(tree) {
      if (tree === null || tree === undefined) return "";
      if (typeof tree === "string" || typeof tree === "number") return String(tree);
      if (Array.isArray(tree)) return tree.map(textOf).join("");
      if (typeof tree === "object" && Array.isArray(tree.children)) return tree.children.map(textOf).join("");
      return "";
    }
    function render(Comp, stateMap = new Map(), props = {}) {
      pendingEffects = [];
      activePaths = new Set();
      const tree = renderComp(Comp, props, stateMap, "root");
      // 卸载不在新树中的组件：先运行 cleanup，再清空其 state/effect 槽
      for (const pathKey of [...effectSlots.keys()]) {
        if (!activePaths.has(pathKey)) {
          for (const slot of effectSlots.get(pathKey).values()) {
            if (typeof slot.cleanup === "function") { try { slot.cleanup(); } catch {} }
          }
          effectSlots.delete(pathKey);
          stateMap.delete(pathKey);
        }
      }
      for (const eff of pendingEffects) {
        if (!effectSlots.has(eff.path)) effectSlots.set(eff.path, new Map());
        const map = effectSlots.get(eff.path);
        const prev = map.get(eff.idx);
        if (!prev || depsChanged(prev.deps, eff.deps)) {
          if (prev && typeof prev.cleanup === "function") { try { prev.cleanup(); } catch {} }
          let cleanup;
          try { cleanup = eff.fn(); } catch {}
          map.set(eff.idx, { deps: eff.deps ? eff.deps.slice() : undefined, cleanup });
        }
      }
      return { tree, stateMap };
    }
    return { React: { Fragment, createElement, useState, useRef, useEffect, useLayoutEffect: useEffect }, render, findAll, textOf };
  }

  const activeIntervals = new Map();
  let intervalSeq = 0;
  let stateResp = {
    ok: true, tier: "off", scope: "auto", max: false, autoApprove: false,
    phase: "idle", native: false, indicator: "idle", longTasks: 0, monitorEnabled: true,
    settings: { source: "default", default: { tier: "off", scope: "auto", max: false, autoApprove: false } },
  };
  let monitorSnapshot = {
    ok: true, enabled: true, session: "sess-mon-ui",
    tasks: [{
      taskId: "flb-mon-ui-1", sessionId: "sess-mon-ui", callId: "call-ui-1", pid: 4242,
      command: "python train.py --epochs 10", cwd: "D:\\proj", startedAt: Date.now() - 15000, elapsedMs: 15000,
      lastDataAt: Date.now() - 12000, silentMs: 12000,
      stdoutTail: "epoch 1 waiting...", stderrTail: "warn: slow io",
      tree: {
        rootPid: 4242, alive: true, degraded: false, totalCpuPct: 0, totalMemMB: 140, silentMs: 12000, silentStall: true,
        nodes: [
          { pid: 4242, ppid: 1, depth: 0, name: "flash-sh.exe", cpuPct: 0, memMB: 12 },
          { pid: 4243, ppid: 4242, depth: 1, name: "python.exe", cpuPct: 0, memMB: 128 },
        ],
      },
      files: null,
    }],
  };
  const monitorFetches = [];
  const abortPosts = [];
  const settingsPosts2b = [];
  let monSettingsSnapshot = {
    ...structuredClone(mockBundleSnapshot),
    features: { longTaskMonitor: true, idleTimeoutSec: 300 },
  };

  const prevWindow = globalThis.window;
  const prevDoc = globalThis.document;
  const prevFetch = globalThis.fetch;
  globalThis.window = {
    __ModuleLoader__: { load: (m) => { loadedMod = m; } },
    innerWidth: 1280, innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {}, removeEventListener: () => {},
    setTimeout: () => 0, clearTimeout: () => {},
    setInterval: (fn, ms) => { const id = ++intervalSeq; activeIntervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => { activeIntervals.delete(id); },
  };
  globalThis.document = {
    hidden: false,
    addEventListener: () => {}, removeEventListener: () => {},
    querySelectorAll: (sel) => (sel === "[data-conversation-session]" ? [{ getAttribute: () => "sess-mon-ui" }] : []),
    getElementById: () => null,
  };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url, "http://127.0.0.1:3081");
    if (u.pathname === "/api/plan-mode/state") {
      return { ok: true, status: 200, json: async () => stateResp };
    }
    if (u.pathname === "/api/flash-presets/core") {
      return { ok: true, status: 200, json: async () => ({ ok: true, core: { version: "0.4.4", installed: true, active: true, mode: "patched", targets: ["glob", "grep"], scopes: 1 } }) };
    }
    if (u.pathname === "/api/flash-presets/settings") {
      if ((init.method || "GET") === "POST") {
        const parsed = JSON.parse(init.body || "{}");
        settingsPosts2b.push(parsed);
        if (parsed.features) {
          const nextFeat = { ...monSettingsSnapshot.features };
          if (typeof parsed.features.longTaskMonitor === "boolean") nextFeat.longTaskMonitor = parsed.features.longTaskMonitor;
          if (typeof parsed.features.idleTimeoutSec === "number") nextFeat.idleTimeoutSec = parsed.features.idleTimeoutSec;
          monSettingsSnapshot = { ...monSettingsSnapshot, features: nextFeat };
        }
        return { ok: true, status: 200, json: async () => monSettingsSnapshot };
      }
      return { ok: true, status: 200, json: async () => monSettingsSnapshot };
    }
    if (u.pathname === "/api/flash-presets/monitor") {
      monitorFetches.push({ url: u.pathname + u.search, method: init.method || "GET", credentials: init.credentials, headers: init.headers, signal: init.signal });
      const wantFiles = u.searchParams.get("files") === "1" || u.searchParams.get("view") === "files";
      const snap = structuredClone(monitorSnapshot);
      snap.tasks[0].files = wantFiles ? [{ path: "model.ckpt", size: 2048, mtimeMs: Date.now() }] : null;
      return { ok: true, status: 200, json: async () => snap };
    }
    if (u.pathname === "/api/flash-presets/monitor/abort") {
      abortPosts.push({ method: init.method, credentials: init.credentials, headers: init.headers, body: JSON.parse(init.body || "{}") });
      return { ok: true, status: 200, json: async () => ({ ok: true, aborted: true, session: "sess-mon-ui", taskId: "flb-mon-ui-1" }) };
    }
    return { ok: false, status: 404, json: async () => ({ ok: false }) };
  };

  const lc = createLifecycleReact();
  await import(pathToFileURL(join(HERE, "..", "..", "..", "lib", "client.js")).href + "?p2b=" + Date.now());
  const ui = loadedMod.factory(() => lc.React);
  const reg2b = [];
  ui.apply({
    slots: {
      inject: (_name, fn) => fn(),
      register: (meta, comp) => { reg2b.push({ meta, comp }); },
    },
  });
  const EntryComp = reg2b.find((r) => r.meta.name === "conversation.input.left")?.comp;
  const PanelComp = reg2b.find((r) => r.meta.name === "shell.overlay")?.comp;
  const SettingsComp = reg2b.find((r) => r.meta.name === "settings.section")?.comp;

  try {
    // 5a) 设置工作台「组件与扩展」页渲染「长任务实时监控（>10s）」开关并提交 { features: { longTaskMonitor } }
    await ui.__fetchBundleSettings();
    const setSm = new Map();
    let sr = lc.render(SettingsComp, setSm);
    const setTabs = lc.findAll(sr.tree, (n) => n.props && n.props.role === "tab");
    setTabs[2].props.onClick();
    sr = lc.render(SettingsComp, setSm);
    const monSwitch = lc.findAll(sr.tree, (n) => n.props && n.props.role === "switch" && /长任务实时监控/.test(String(n.props["aria-label"] || "")))[0];
    ok("Phase 2b[1]：设置工作台组件页渲染「长任务实时监控（>10s）」开关且默认开启",
      Boolean(monSwitch) && monSwitch.props["aria-checked"] === "true" && lc.textOf(sr.tree).includes("长任务实时监控（>10s）"),
      monSwitch ? monSwitch.props : "missing switch");
    if (monSwitch) {
      monSwitch.props.onClick();
      await new Promise((r) => setTimeout(r, 15));
      sr = lc.render(SettingsComp, setSm);
      const swAfter = lc.findAll(sr.tree, (n) => n.props && n.props.role === "switch" && /长任务实时监控/.test(String(n.props["aria-label"] || "")))[0];
      ok("Phase 2b[1]：切换开关向 /api/flash-presets/settings 提交 { features: { longTaskMonitor: false } } 并同步状态",
        settingsPosts2b.length === 1 && settingsPosts2b[0]?.features?.longTaskMonitor === false && swAfter?.props?.["aria-checked"] === "false",
        { posts: settingsPosts2b, checked: swAfter?.props?.["aria-checked"] });
    } else {
      ok("Phase 2b[1]：切换开关向 /api/flash-presets/settings 提交 { features: { longTaskMonitor: false } } 并同步状态", false, "switch missing");
    }

    // 方案 B UI：设置页「组件与扩展」渲染「静默卡死看门狗阈值」及 5 个档位按钮（默认高亮 5 分钟）
    sr = lc.render(SettingsComp, setSm);
    const idleBtns = lc.findAll(sr.tree, (n) => n.type === "button" && n.props?.className === "pmo-ctx-quick" && /^(关闭|2 分钟|5 分钟|8 分钟|10 分钟)$/.test(lc.textOf(n)));
    const btn5m = idleBtns.find((b) => lc.textOf(b) === "5 分钟");
    const btn2m = idleBtns.find((b) => lc.textOf(b) === "2 分钟");
    const btnOffIdle = idleBtns.find((b) => lc.textOf(b) === "关闭");
    ok("方案 B UI：组件页渲染「静默卡死看门狗阈值」5 档按钮且默认高亮「5 分钟」",
      lc.textOf(sr.tree).includes("静默卡死看门狗阈值") && idleBtns.length === 5 && btn5m?.props?.["data-active"] === "true",
      { labels: idleBtns.map(lc.textOf), active5m: btn5m?.props?.["data-active"] });
    if (btn2m && btnOffIdle) {
      btn2m.props.onClick();
      await new Promise((r) => setTimeout(r, 15));
      sr = lc.render(SettingsComp, setSm);
      const after2m = lc.findAll(sr.tree, (n) => n.type === "button" && n.props?.className === "pmo-ctx-quick" && lc.textOf(n) === "2 分钟")[0];
      ok("方案 B UI：点击「2 分钟」提交 { features: { idleTimeoutSec: 120 } } 并高亮",
        settingsPosts2b.some((p) => p?.features?.idleTimeoutSec === 120) && after2m?.props?.["data-active"] === "true",
        { posts: settingsPosts2b, active: after2m?.props?.["data-active"] });
      const offBtnNow = lc.findAll(sr.tree, (n) => n.type === "button" && n.props?.className === "pmo-ctx-quick" && lc.textOf(n) === "关闭")[0];
      offBtnNow.props.onClick();
      await new Promise((r) => setTimeout(r, 15));
      sr = lc.render(SettingsComp, setSm);
      const afterOff = lc.findAll(sr.tree, (n) => n.type === "button" && n.props?.className === "pmo-ctx-quick" && lc.textOf(n) === "关闭")[0];
      ok("方案 B UI：点击「关闭」提交 { features: { idleTimeoutSec: 0 } } 并高亮",
        settingsPosts2b.some((p) => p?.features?.idleTimeoutSec === 0) && afterOff?.props?.["data-active"] === "true",
        { posts: settingsPosts2b, active: afterOff?.props?.["data-active"] });
    } else {
      ok("方案 B UI：点击「2 分钟」提交 { features: { idleTimeoutSec: 120 } } 并高亮", false, "idle buttons missing");
      ok("方案 B UI：点击「关闭」提交 { features: { idleTimeoutSec: 0 } } 并高亮", false, "idle buttons missing");
    }

    // 5b) 浮层外状态提示：longTasks===0 或 monitorEnabled===false 静默，longTasks>0 && monitorEnabled===true 亮角标
    const entrySm = new Map();
    await ui.__pull("sess-mon-ui");
    let er = lc.render(EntryComp, entrySm);
    const btnSilent = lc.findAll(er.tree, (n) => n.type === "button" && n.props?.className === "pmo-btn")[0];
    const badgeSilent = lc.findAll(er.tree, (n) => n.props?.className === "pmo-mon-badge");
    ok("Phase 2b[2]：无长任务时触发按钮保持静默（无监控角标）",
      Boolean(btnSilent) && btnSilent.props["data-long-task"] !== "true" && badgeSilent.length === 0,
      { attr: btnSilent?.props?.["data-long-task"], badges: badgeSilent.length });

    stateResp = { ...stateResp, longTasks: 2, monitorEnabled: false };
    await ui.__pull("sess-mon-ui");
    er = lc.render(EntryComp, entrySm);
    const btnOff = lc.findAll(er.tree, (n) => n.type === "button" && n.props?.className === "pmo-btn")[0];
    const badgeOff = lc.findAll(er.tree, (n) => n.props?.className === "pmo-mon-badge");
    ok("Phase 2b[2]：monitorEnabled=false 时即使有长任务也保持静默",
      Boolean(btnOff) && btnOff.props["data-long-task"] !== "true" && badgeOff.length === 0,
      { attr: btnOff?.props?.["data-long-task"], badges: badgeOff.length });

    stateResp = { ...stateResp, longTasks: 1, monitorEnabled: true };
    await ui.__pull("sess-mon-ui");
    er = lc.render(EntryComp, entrySm);
    const btnHot = lc.findAll(er.tree, (n) => n.type === "button" && n.props?.className === "pmo-btn")[0];
    const badgeHot = lc.findAll(er.tree, (n) => n.props?.className === "pmo-mon-badge");
    ok("Phase 2b[2]：longTasks>0 且 monitorEnabled=true 时触发按钮亮起状态角标",
      Boolean(btnHot) && btnHot.props["data-long-task"] === "true" && badgeHot.length === 1 && lc.textOf(badgeHot[0]).includes("1"),
      { attr: btnHot?.props?.["data-long-task"], badges: badgeHot.map(lc.textOf) });

    // 5c) 浮层第 4 标签页「监控」与三段式 MonitorView
    ui.__debug.open = true;
    ui.__debug.panelSid = "sess-mon-ui";
    ui.__debug.openSeq += 1;
    const panelSm = new Map();
    let pr = lc.render(PanelComp, panelSm);
    const pageBtns = lc.findAll(pr.tree, (n) => n.type === "button" && n.props?.className === "pmo-segbtn" && n.props["aria-pressed"] !== undefined);
    const monTabBtn = pageBtns.find((b) => lc.textOf(b).includes("监控"));
    ok("Phase 2b[3]：SessionPages 渲染第 4 个标签「监控」并带活跃角标，未切入前 0 次采样请求",
      Boolean(monTabBtn) && monTabBtn.props["data-alert"] === "true" && lc.textOf(monTabBtn).includes("1") && monitorFetches.length === 0,
      { tabs: pageBtns.map(lc.textOf), monAlert: monTabBtn?.props?.["data-alert"], fetches: monitorFetches.length });

    if (monTabBtn) {
      monTabBtn.props.onClick();
      pr = lc.render(PanelComp, panelSm);
      await new Promise((r) => setTimeout(r, 15));
      pr = lc.render(PanelComp, panelSm);
      const monText = lc.textOf(pr.tree);
      const firstFetch = monitorFetches[0];
      ok("Phase 2b[3]：切入「监控」按需拉取日志视图（不带 files=1）且携带同源凭据、客户端头与 AbortSignal",
        monitorFetches.length >= 1 && firstFetch.url === "/api/flash-presets/monitor?session=sess-mon-ui"
        && firstFetch.credentials === "same-origin" && firstFetch.headers?.["x-plan-mode-client"] === "1"
        && Boolean(firstFetch.signal),
        firstFetch);
      const abortBtn = lc.findAll(pr.tree, (n) => n.type === "button" && lc.textOf(n).includes("中止任务"))[0];
      const stallEl = lc.findAll(pr.tree, (n) => n.props?.role === "alert" && /静默卡死/.test(lc.textOf(n)))[0];
      ok("Phase 2b[3]：三段式视图展示命令/耗时/中止按钮、进程树(PID/CPU/内存/静默卡死)与实时日志尾",
        monText.includes("python train.py") && /15\s*s/.test(monText) && Boolean(abortBtn)
        && monText.includes("flash-sh.exe") && monText.includes("4242") && monText.includes("python.exe") && monText.includes("4243")
        && monText.includes("128") && Boolean(stallEl)
        && monText.includes("epoch 1 waiting...") && monText.includes("warn: slow io"),
        monText.slice(0, 260));

      // 下半区切到「文件变更」才请求 &files=1
      const filesBtn = lc.findAll(pr.tree, (n) => n.type === "button" && lc.textOf(n).includes("文件变更"))[0];
      ok("Phase 2b[3]：下半区提供「文件变更」切换按钮", Boolean(filesBtn));
      if (filesBtn) {
        filesBtn.props.onClick();
        pr = lc.render(PanelComp, panelSm);
        await new Promise((r) => setTimeout(r, 15));
        pr = lc.render(PanelComp, panelSm);
        const fFetch = monitorFetches.find((f) => f.url.includes("files=1"));
        ok("Phase 2b[3]：切到「文件变更」触发 &files=1 请求并渲染变更文件",
          Boolean(fFetch) && lc.textOf(pr.tree).includes("model.ckpt"),
          { fetches: monitorFetches.map((f) => f.url) });
      } else {
        ok("Phase 2b[3]：切到「文件变更」触发 &files=1 请求并渲染变更文件", false, "filesBtn missing");
      }

      // 点击「中止任务」发送 POST /api/flash-presets/monitor/abort
      if (abortBtn) {
        abortBtn.props.onClick();
        await new Promise((r) => setTimeout(r, 15));
        const ap = abortPosts[0];
        ok("Phase 2b[3]：点击「中止任务」发送 POST /api/flash-presets/monitor/abort（带 session + taskId + 同源头）",
          abortPosts.length === 1 && ap.method === "POST" && ap.credentials === "same-origin"
          && ap.headers?.["x-plan-mode-client"] === "1"
          && ap.body?.session === "sess-mon-ui" && ap.body?.taskId === "flb-mon-ui-1",
          ap);
      } else {
        ok("Phase 2b[3]：点击「中止任务」发送 POST /api/flash-presets/monitor/abort（带 session + taskId + 同源头）", false, "abortBtn missing");
      }

      // 5d) 切走标签页与关闭浮层即停采（clearInterval + AbortController.abort()）
      const activeBeforeLeave = activeIntervals.size;
      const sigBeforeLeave = monitorFetches[monitorFetches.length - 1]?.signal;
      const planTabBtn = lc.findAll(pr.tree, (n) => n.type === "button" && n.props?.className === "pmo-segbtn" && lc.textOf(n) === "计划")[0];
      planTabBtn.props.onClick();
      pr = lc.render(PanelComp, panelSm);
      const countAfterLeave = monitorFetches.length;
      ok("Phase 2b[4]：切走标签页时立即清理轮询定时器并中止在途请求（clearInterval + abort）",
        activeBeforeLeave >= 1 && activeIntervals.size === 0 && sigBeforeLeave?.aborted === true && monitorFetches.length === countAfterLeave,
        { activeBeforeLeave, activeAfter: activeIntervals.size, aborted: sigBeforeLeave?.aborted });

      // 再次切入「监控」后关闭整个浮层，同样立即停采清理
      const monTabBtn2 = lc.findAll(pr.tree, (n) => n.type === "button" && n.props?.className === "pmo-segbtn" && lc.textOf(n).includes("监控"))[0];
      monTabBtn2.props.onClick();
      pr = lc.render(PanelComp, panelSm);
      await new Promise((r) => setTimeout(r, 15));
      const activeBeforeClose = activeIntervals.size;
      const sigBeforeClose = monitorFetches[monitorFetches.length - 1]?.signal;
      ui.__debug.open = false;
      ui.__debug.panelSid = "";
      pr = lc.render(PanelComp, panelSm);
      ok("Phase 2b[4]：关闭浮层卸载 MonitorView 时立即清理轮询定时器并中止在途请求",
        activeBeforeClose >= 1 && activeIntervals.size === 0 && sigBeforeClose?.aborted === true,
        { activeBeforeClose, activeAfter: activeIntervals.size, aborted: sigBeforeClose?.aborted });
    } else {
      ok("Phase 2b[3]：切入「监控」按需拉取日志视图（不带 files=1）且携带同源凭据、客户端头与 AbortSignal", false, "monitor tab missing");
      ok("Phase 2b[3]：三段式视图展示命令/耗时/中止按钮、进程树(PID/CPU/内存/静默卡死)与实时日志尾", false, "monitor tab missing");
      ok("Phase 2b[3]：下半区提供「文件变更」切换按钮", false, "monitor tab missing");
      ok("Phase 2b[3]：切到「文件变更」触发 &files=1 请求并渲染变更文件", false, "monitor tab missing");
      ok("Phase 2b[3]：点击「中止任务」发送 POST /api/flash-presets/monitor/abort（带 session + taskId + 同源头）", false, "monitor tab missing");
      ok("Phase 2b[4]：切走标签页时立即清理轮询定时器并中止在途请求（clearInterval + abort）", false, "monitor tab missing");
      ok("Phase 2b[4]：关闭浮层卸载 MonitorView 时立即清理轮询定时器并中止在途请求", false, "monitor tab missing");
    }
  } finally {
    ui.dispose();
    globalThis.window = prevWindow;
    globalThis.document = prevDoc;
    globalThis.fetch = prevFetch;
  }
}

if (failed > 0) {
  console.error("settings-hub failed:", failed);
  process.exit(1);
}
console.log("✓ settings-hub 全部通过");
