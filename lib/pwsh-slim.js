// 当 Windows 上同时挂载 fl_bash 与 pwsh 时，在运行期收窄 pwsh 工具的 description 与参数示例，
// 消除 "ls" / "git status" 等误导性示例，让所有模型自然把常规命令交给 fl_bash、仅把 Windows 原生管理交给 pwsh，
// 无需在 persona prompt 里堆叠 SHELL ROUTING 规则。
// 开关：DSH_FLASH_PRESETS_PWSH_SLIM=0 或 pwshSlim.enabled=false；卸载或 fl_bash 移除时自动还原。
const TAG = "[pwsh-slim]";
const HOOK = Symbol.for("dsh-flash-presets.pwsh-slim.hook");
const CORDIS_ORIGINAL = Symbol.for("cordis.original");
const DEFAULT_SWEEP_MS = 500;
const FAST_WINDOW_MS = 60000;
const SLOW_SWEEP_MS = 5000;

export const SLIM_PWSH_DESCRIPTION = [
  "Run a Windows-native PowerShell command (registry, Windows services, WMI/CIM, PowerShell modules, .NET APIs, or PowerShell-only cmdlets).",
  "For ordinary shell, git, build, test, python, node, or script commands on Windows, use fl_bash instead (much faster, full Bash syntax).",
  "Non-interactive; each call runs in a fresh PowerShell process in the session workspace.",
  "Under the DSH file sandbox, commands run in ConstrainedLanguage mode and blocked writes fail with EPERM / AccessDenied.",
].join(" ");

export const SLIM_PWSH_DESC_PARAM =
  'Short human-readable description of the Windows-native PowerShell command (e.g., "Check Windows service status", "Read registry key").';

function unwrapCordis(obj) {
  let cur = obj;
  for (let i = 0; i < 8 && cur !== null && cur !== undefined && typeof cur === "object"; i++) {
    let orig;
    try { orig = cur[CORDIS_ORIGINAL]; } catch (error) { orig = undefined; }
    if (!orig || orig === cur) break;
    cur = orig;
  }
  return cur;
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
  let changed = false;
  const descProp = def.parameters?.properties?.description;
  if (!originals.has(def)) {
    originals.set(def, {
      description: def.description,
      hasDescProp: descProp !== null && descProp !== undefined && typeof descProp === "object",
      descPropDescription: descProp?.description,
    });
  }
  try {
    if (def.description !== SLIM_PWSH_DESCRIPTION) {
      def.description = SLIM_PWSH_DESCRIPTION;
      changed = true;
    }
    if (descProp !== null && descProp !== undefined && typeof descProp === "object"
      && descProp.description !== SLIM_PWSH_DESC_PARAM) {
      descProp.description = SLIM_PWSH_DESC_PARAM;
      changed = true;
    }
  } catch (error) {
    return false;
  }
  return changed;
}

export function restorePwshDef(def, originals) {
  const saved = originals.get(def);
  if (!saved) return false;
  originals.delete(def);
  try {
    def.description = saved.description;
    if (saved.hasDescProp && def.parameters?.properties?.description) {
      def.parameters.properties.description.description = saved.descPropDescription;
    }
    return true;
  } catch (error) {
    return false;
  }
}

function installExecutableHook(tools, hasFlBash, originals, trackedDefs) {
  const raw = unwrapCordis(tools);
  if (raw === null || raw === undefined || typeof raw.executable !== "function") return null;
  let previous = null;
  try { previous = raw[HOOK]; } catch (error) { previous = null; }
  if (previous !== null && previous !== undefined) return null;
  const ownDesc = Object.getOwnPropertyDescriptor(raw, "executable");
  const original = raw.executable;
  const wrapped = function (name, scope, toolSet) {
    const def = original.call(this, name, scope, toolSet);
    try {
      if (name === "pwsh" && def != null && hasFlBash(this, scope)) {
        if (slimPwshDef(def, originals)) trackedDefs.add(def);
      }
    } catch (error) {}
    return def;
  };
  try {
    Object.defineProperty(raw, HOOK, { value: { original, wrapped }, configurable: true });
    raw.executable = wrapped;
  } catch (error) {
    return null;
  }
  return () => {
    try {
      if (raw.executable === wrapped) {
        if (ownDesc !== undefined) Object.defineProperty(raw, "executable", ownDesc);
        else delete raw.executable;
      }
      if (raw[HOOK]?.wrapped === wrapped) delete raw[HOOK];
    } catch (error) {}
  };
}

export function installPwshSlim(ctx, options) {
  const opts = options !== null && typeof options === "object" ? options : {};
  const platform = opts.platform ?? process.platform;
  if (platform !== "win32") {
    return { installed: false, active: false, reason: "non-win32" };
  }
  if (opts.enabled === false || process.env.DSH_FLASH_PRESETS_PWSH_SLIM === "0") {
    const why = process.env.DSH_FLASH_PRESETS_PWSH_SLIM === "0" ? "env:DSH_FLASH_PRESETS_PWSH_SLIM=0" : "config:pwshSlim.enabled=false";
    say("info", TAG + " 未启用｜原因=" + why);
    return { installed: false, active: false, reason: why };
  }
  const originals = new WeakMap();
  const trackedDefs = new Set();
  const state = { tools: null, rawTools: null, hook: null, timers: new Set(), loggedActive: false, disposed: false };

  const hasFlBash = (tools, scope) => {
    if (!tools || typeof tools.get !== "function") return false;
    return lookupTool(tools, "fl_bash", scope) != null || getDef(tools, "fl_bash") != null;
  };

  const restoreAll = () => {
    for (const def of trackedDefs) restorePwshDef(def, originals);
    trackedDefs.clear();
  };

  const sweep = (child) => {
    if (state.disposed) return 0;
    const freshTools = serviceOf(child, "tools");
    const tools = freshTools !== undefined && freshTools !== null ? freshTools : state.tools;
    if (tools === undefined || tools === null || typeof tools.get !== "function") return 0;
    const raw = unwrapCordis(tools);
    if (state.rawTools !== null && state.rawTools !== raw) {
      if (typeof state.hook === "function") { try { state.hook(); } catch (error) {} }
      state.hook = null;
    }
    state.tools = tools;
    state.rawTools = raw;
    if (state.hook === null) {
      state.hook = installExecutableHook(tools, hasFlBash, originals, trackedDefs) ?? null;
    }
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
        trackedDefs.add(pwshDef);
      }
    }
    if (!anyFlBash && trackedDefs.size > 0) {
      restoreAll();
    }
    if (slimmed > 0 && !state.loggedActive) {
      state.loggedActive = true;
      say("info", TAG + " 生效｜检测到 fl_bash，已动态收窄 pwsh 工具说明与参数示例（卸载或移除 fl_bash 时自动还原）");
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
    let timer = null;
    const startedAt = Date.now();
    const step = () => {
      if (state.disposed) return;
      try { sweep(child); } catch (error) {}
      const delay = Date.now() - startedAt < FAST_WINDOW_MS ? DEFAULT_SWEEP_MS : SLOW_SWEEP_MS;
      timer = setTimeout(step, delay);
      if (typeof timer.unref === "function") timer.unref();
      state.timers.add(timer);
    };
    timer = setTimeout(step, DEFAULT_SWEEP_MS);
    if (typeof timer.unref === "function") timer.unref();
    state.timers.add(timer);
  };

  if (typeof ctx.inject === "function") {
    ctx.inject(["tools", "agents"], (child) => bind(child));
  } else {
    bind(ctx);
  }

  const dispose = () => {
    state.disposed = true;
    for (const t of state.timers) clearTimeout(t);
    state.timers.clear();
    if (typeof state.hook === "function") {
      try { state.hook(); } catch (error) {}
      state.hook = null;
    }
    restoreAll();
  };
  if (typeof ctx.effect === "function") {
    ctx.effect(() => dispose, "pwsh-slim: dispose");
  }
  return { installed: true, active: state.loggedActive, dispose };
}
