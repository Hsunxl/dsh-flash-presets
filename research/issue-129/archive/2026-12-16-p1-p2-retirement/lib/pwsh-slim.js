// 仅做“增量路由声明”：在宿主 pwsh 工具描述前前置短路分流提示，宿主原文（含删改路径核验、
// [exit code: 1] 强杀语义、[sandbox: file access denied] 禁绕过、ConstrainedLanguage 与命名管道
// EPERM 边界等安全/沙箱契约）一字不改；能力清单按 Windows ACL 沙箱实况校正，不宣称受限模式下
// 不可用的能力。开关：DSH_FLASH_PRESETS_PWSH_SLIM=0 或 pwshSlim.enabled=false；卸载时自动还原。
const TAG = "[pwsh-slim]";
const DEFAULT_SWEEP_MS = 500;
const FAST_WINDOW_MS = 60000;
const SLOW_SWEEP_MS = 5000;

export const PWSH_ROUTING_NOTE = [
  "Routing: on Windows, run ordinary shell, file search, git, build, test, and script commands with fl_bash instead (Bash syntax, much lower overhead).",
  "Keep this pwsh tool for Windows-native PowerShell work: registry, Windows services, PowerShell modules, COM/.NET automation, WinRT/OCR.",
  "Sandbox limits: under the DSH Windows sandbox, WMI/CIM is blocked in both restricted modes, and read-only mode runs in ConstrainedLanguage so COM objects and non-core .NET static calls fail; a denied command carries a [sandbox: ...] marker — follow the escalation guidance below instead of retrying elsewhere.",
].join(" ");

export function slimmedDescription(original) {
  if (typeof original !== "string") return original;
  if (original.startsWith(PWSH_ROUTING_NOTE)) return original;
  return PWSH_ROUTING_NOTE + "\n\n" + original;
}

function say(level, text) {
  try { (level === "warn" ? console.warn : console.info)(text); } catch (error) {}
}

function serviceOf(ctx, name) {
  try {
    if (ctx[name] !== undefined) return ctx[name];
    if (typeof ctx.get === "function") return ctx.get(name);
  } catch (error) {}
  return undefined;
}

function getDef(tools, name, scope) {
  try { return scope === undefined ? tools.get(name) : tools.get(name, scope); } catch (error) { return undefined; }
}

function ptcBindings(tools, scope) {
  if (scope == null || !getDef(tools, "run_code", scope)) return [];
  try {
    const root = typeof tools.selectBaseRoot === "function" ? tools.selectBaseRoot(scope) : tools.selectRoot?.(scope);
    const bindings = root?.bindings?.(scope);
    return Array.isArray(bindings) ? bindings : [];
  } catch (error) {
    return [];
  }
}

function lookupTool(tools, name, scope) {
  const direct = getDef(tools, name, scope);
  if (direct != null) return direct;
  if (scope !== undefined) {
    const bindings = ptcBindings(tools, scope);
    const found = bindings.find((t) => t?.name === name);
    if (found != null) return found;
  }
  return undefined;
}

export function slimPwshDef(def, originals) {
  if (def === null || def === undefined || typeof def !== "object") return false;
  if (def.name !== "pwsh") return false;
  if (!originals.has(def)) originals.set(def, { description: def.description, slimmed: undefined });
  const saved = originals.get(def);
  // 宿主在我们收窄之后改过描述：以宿主新文本为基线刷新快照，避免把新描述覆盖回旧文本
  if (saved.slimmed !== undefined && def.description !== saved.slimmed && def.description !== saved.description) {
    saved.description = def.description;
  }
  const next = slimmedDescription(saved.description);
  if (next === def.description) return false;
  try {
    def.description = next;
  } catch (error) {
    return false;
  }
  saved.slimmed = next;
  return true;
}

export function restorePwshDef(def, originals) {
  const saved = originals.get(def);
  if (!saved) return false;
  originals.delete(def);
  try {
    // 描述已被宿主改过：保留宿主新文本，不用我们的旧快照覆盖
    if (saved.slimmed !== undefined && def.description !== saved.slimmed) return false;
    def.description = saved.description;
    return true;
  } catch (error) {
    return false;
  }
}

export function installPwshSlim(ctx, options) {
  const opts = options !== null && typeof options === "object" ? options : {};
  const platform = opts.platform ?? process.platform;
  if (platform !== "win32") {
    return { installed: false, active: false, reason: "non-win32" };
  }
  const envOff = process.env.DSH_FLASH_PRESETS_PWSH_SLIM === "0";
  if (opts.enabled === false || envOff) {
    const why = envOff ? "env:DSH_FLASH_PRESETS_PWSH_SLIM=0" : "config:pwshSlim.enabled=false";
    say("info", TAG + " 未启用｜原因=" + why);
    return { installed: false, active: false, reason: why };
  }
  const originals = new WeakMap();
  const trackedDefs = new Set(); // WeakRef：宿主重注册会换新 def 对象，强引用会让旧定义与轮询长期驻留
  const state = { tools: null, timer: null, loggedActive: false, disposed: false };

  const trackDef = (def) => {
    for (const ref of trackedDefs) if (ref.deref() === def) return;
    trackedDefs.add(new WeakRef(def));
    if (trackedDefs.size > 256) for (const ref of trackedDefs) if (ref.deref() === undefined) trackedDefs.delete(ref);
  };

  const hasFlBash = (tools, scope) => {
    if (!tools || typeof tools.get !== "function") return false;
    return lookupTool(tools, "fl_bash", scope) != null || getDef(tools, "fl_bash") != null;
  };

  const restoreAll = () => {
    for (const ref of trackedDefs) {
      const def = ref.deref();
      if (def !== undefined) restorePwshDef(def, originals);
    }
    trackedDefs.clear();
  };

  const sweep = (child) => {
    if (state.disposed) return 0;
    const freshTools = serviceOf(child, "tools");
    const tools = freshTools !== undefined && freshTools !== null ? freshTools : state.tools;
    if (tools === undefined || tools === null || typeof tools.get !== "function") return 0;
    state.tools = tools;
    const agents = serviceOf(child, "agents");
    let list = [];
    if (agents !== undefined && agents !== null && typeof agents.list === "function") {
      try { list = agents.list(); } catch (error) { list = []; }
    }
    const scopes = [undefined, ...(Array.isArray(list) ? list : [])];
    let slimmed = 0;
    let anyFlBash = false;
    for (const scope of scopes) {
      if (!hasFlBash(tools, scope)) continue;
      anyFlBash = true;
      const pwshDef = lookupTool(tools, "pwsh", scope);
      if (pwshDef != null) {
        if (slimPwshDef(pwshDef, originals)) slimmed += 1;
        trackDef(pwshDef);
      }
    }
    if (!anyFlBash && trackedDefs.size > 0) restoreAll();
    if (slimmed > 0 && !state.loggedActive) {
      state.loggedActive = true;
      say("info", TAG + " 生效｜检测到 fl_bash，已在 pwsh 描述前追加路由声明（宿主原文与安全契约保持不变，卸载时自动还原）");
    }
    return slimmed;
  };

  const bind = (child) => {
    sweep(child);
    if (typeof child.on === "function") {
      const safe = () => { try { sweep(child); } catch (error) {} };
      for (const ev of ["agent/created", "tools/change"]) {
        try {
          const off = child.on(ev, safe);
          if (typeof child.effect === "function" && typeof off === "function") {
            child.effect(() => off, "pwsh-slim: " + ev);
          }
        } catch (error) {}
      }
    }
    const startedAt = Date.now();
    const step = () => {
      if (state.disposed) return;
      try { sweep(child); } catch (error) {}
      const delay = Date.now() - startedAt < FAST_WINDOW_MS ? DEFAULT_SWEEP_MS : SLOW_SWEEP_MS;
      const timer = setTimeout(step, delay);
      if (typeof timer.unref === "function") timer.unref();
      state.timer = timer;
    };
    state.timer = setTimeout(step, DEFAULT_SWEEP_MS);
    if (typeof state.timer.unref === "function") state.timer.unref();
  };

  if (typeof ctx.inject === "function") {
    ctx.inject(["tools", "agents"], (child) => bind(child));
  } else {
    bind(ctx);
  }

  const dispose = () => {
    state.disposed = true;
    if (state.timer !== null) { clearTimeout(state.timer); state.timer = null; }
    restoreAll();
  };
  if (typeof ctx.effect === "function") {
    ctx.effect(() => dispose, "pwsh-slim: dispose");
  }
  return { installed: true, active: state.loggedActive, dispose };
}
