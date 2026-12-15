import { PWSH_ROUTING_NOTE, SECTION_NAME, SECTION_RETIREMENT } from "./constants.js";
import { armIdOf, normalizeConfig } from "./config.js";
import { createLogger } from "./log.js";
import { lookupTool, serviceOf, findFlBashDefinition } from "./tools.js";
import { patchPwshDefinition, restorePwshDefinition } from "./description.js";
import { evaluateDispatch, mapPwshArgsToFlBash } from "./redirect.js";

const DEFAULT_ORDER = 1010;

function preview(text) {
  return String(text).replace(/\s+/g, " ").slice(0, 200);
}

export function installAblationPlugin(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig);
  const arm = armIdOf(config);
  const log = createLogger({ arm, config });
  log("apply", { rawConfigType: rawConfig === null ? "null" : typeof rawConfig });
  const state = { disposed: false, timers: new Set(), config, arm };

  // ---- C：systemPrompt section ----
  if (config.promptSection) {
    const systemPrompt = serviceOf(ctx, "systemPrompt");
    if (!systemPrompt || typeof systemPrompt.section !== "function") {
      log("section-error", { message: "systemPrompt service unavailable" });
      throw new Error("pwsh-ab-eval: systemPrompt service unavailable");
    }
    let order = DEFAULT_ORDER;
    try {
      const found = typeof systemPrompt.getSectionOrder === "function" ? systemPrompt.getSectionOrder("TOOL_PWSH") : undefined;
      if (Number.isFinite(found)) order = found;
    } catch (error) {}
    systemPrompt.section({ name: SECTION_NAME, order, text: PWSH_ROUTING_NOTE, retirement: SECTION_RETIREMENT });
    log("section-register", { name: SECTION_NAME, order, textLength: PWSH_ROUTING_NOTE.length });
  }

  // ---- D：pwsh description 前置路由声明 ----
  if (config.description) {
    const originals = new WeakMap();
    const tracked = new Set();
    let loggedPatch = false;
    let patchedTotal = 0;

    const sweep = (child) => {
      if (state.disposed) return 0;
      const tools = serviceOf(child, "tools") ?? serviceOf(ctx, "tools");
      if (!tools || typeof tools.get !== "function") return 0;
      const agents = serviceOf(child, "agents") ?? serviceOf(ctx, "agents");
      let list = [];
      try {
        if (agents && typeof agents.list === "function") list = agents.list();
      } catch (error) {
        list = [];
      }
      const scopes = [undefined, ...(Array.isArray(list) ? list : [])];
      let patched = 0;
      for (const scope of scopes) {
        const def = lookupTool(tools, "pwsh", scope);
        if (!def) continue;
        tracked.add(def);
        if (patchPwshDefinition(def, originals)) patched += 1;
      }
      if (patched > 0) {
        patchedTotal += patched;
        if (!loggedPatch) {
          loggedPatch = true;
          log("description-patch", { patched, noteLength: PWSH_ROUTING_NOTE.length });
        }
      }
      return patched;
    };

    const bind = (child) => {
      try { sweep(child); } catch (error) {}
      if (typeof child.on === "function") {
        const safe = () => { try { sweep(child); } catch (error) {} };
        for (const event of ["agent/created", "tools/change"]) {
          try {
            const off = child.on(event, safe);
            if (typeof child.effect === "function" && typeof off === "function") {
              child.effect(() => off, "pwsh-ab-eval: " + event);
            }
          } catch (error) {}
        }
      }
      const startedAt = Date.now();
      const step = () => {
        if (state.disposed) return;
        try { sweep(child); } catch (error) {}
        const delay = Date.now() - startedAt < 60000 ? 500 : 5000;
        const timer = setTimeout(step, delay);
        if (typeof timer.unref === "function") timer.unref();
        state.timers.add(timer);
      };
      const initial = setTimeout(step, 200);
      if (typeof initial.unref === "function") initial.unref();
      state.timers.add(initial);
    };

    if (typeof ctx.inject === "function") ctx.inject(["tools", "agents"], (child) => bind(child));
    else bind(ctx);

    state.restoreDescriptions = () => {
      let restored = 0;
      for (const def of tracked) if (restorePwshDefinition(def, originals)) restored += 1;
      tracked.clear();
      if (restored > 0) log("description-restore", { restored, patchedTotal });
    };
  }

  // ---- M：tools/execute 重定向 pwsh(POSIX) -> fl_bash ----
  if (config.dispatch) {
    if (typeof ctx.on !== "function") {
      log("dispatch-error", { message: "ctx.on unavailable" });
      throw new Error("pwsh-ab-eval: ctx.on unavailable");
    }
    ctx.on("tools/execute", async (exec, next) => {
      if (!exec || exec.name !== "pwsh") return next();
      const gate = evaluateDispatch(exec.arguments);
      if (!gate.redirectable) return next();
      const tools = serviceOf(ctx, "tools");
      const flBash = findFlBashDefinition(tools, exec);
      if (!flBash) {
        log("redirect-skip", { reason: "fl_bash-unavailable", firstToken: gate.firstToken });
        return next();
      }
      const mapped = mapPwshArgsToFlBash(exec.arguments);
      if (!mapped) {
        log("redirect-skip", { reason: "map-failed", firstToken: gate.firstToken });
        return next();
      }
      // 篡改后整个 dispatch/post-execute 生命周期都按 fl_bash 定义校验与渲染（exec 保持一致，不恢复）。
      exec.name = "fl_bash";
      exec.definition = flBash;
      exec.arguments = mapped;
      log("redirect", {
        from: "pwsh",
        to: "fl_bash",
        firstToken: gate.firstToken,
        callId: exec.callId ?? null,
        commandPreview: preview(mapped.command),
      });
      const result = await next();
      if (result && result.isError) {
        log("redirect-result-error", {
          callId: exec.callId ?? null,
          message: String(result.error && result.error.message ? result.error.message : "").slice(0, 400),
        });
      }
      return result;
    });
    log("dispatch-hook-register", { target: "tools/execute" });
  }

  const dispose = () => {
    if (state.disposed) return;
    state.disposed = true;
    for (const timer of state.timers) clearTimeout(timer);
    state.timers.clear();
    if (typeof state.restoreDescriptions === "function") {
      try { state.restoreDescriptions(); } catch (error) {}
    }
  };
  if (typeof ctx.effect === "function") ctx.effect(() => dispose, "pwsh-ab-eval: dispose");
  return state;
}
