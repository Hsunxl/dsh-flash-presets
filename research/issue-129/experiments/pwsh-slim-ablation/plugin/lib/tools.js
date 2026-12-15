// 宿主 tools 服务的只读查询（语义与 lib/pwsh-slim.js 的 lookupTool/ptcBindings 保持一致）。
export function serviceOf(ctx, name) {
  try {
    if (ctx[name] !== undefined) return ctx[name];
    if (typeof ctx.get === "function") return ctx.get(name);
  } catch (error) {}
  return undefined;
}

function getDef(tools, name, scope) {
  try {
    if (scope === undefined || scope === null) return tools.get(name);
    return tools.get(name, scope);
  } catch (error) {
    return undefined;
  }
}

// PTC 根只把 run_code 作为入口，真实工具定义（同一个对象）在 root.bindings(scope[, toolStep]) 里。
function bindingsOf(tools, scope, toolStep) {
  if (scope === undefined || scope === null) return [];
  let root;
  try {
    root = typeof tools.selectBaseRoot === "function" ? tools.selectBaseRoot(scope) : tools.selectRoot?.(scope);
  } catch (error) {
    root = undefined;
  }
  if (!root || typeof root.bindings !== "function") return [];
  if (toolStep !== undefined && toolStep !== null) {
    try {
      const list = root.bindings(scope, toolStep);
      if (Array.isArray(list)) return list;
    } catch (error) {}
  }
  try {
    const list = root.bindings(scope);
    return Array.isArray(list) ? list : [];
  } catch (error) {
    return [];
  }
}

export function lookupTool(tools, name, scope) {
  if (!tools || typeof tools.get !== "function") return undefined;
  const direct = getDef(tools, name, scope);
  if (direct && direct.name === name) return direct;
  if (scope === undefined || scope === null) return undefined;
  if (getDef(tools, "run_code", scope) == null) return undefined;
  const found = bindingsOf(tools, scope).find((def) => def && def.name === name);
  return found || undefined;
}

// 给 tools/execute 重定向用：必须拿到该 step 声明、且 registry 的 capturedDefinition() 能解析到的同一个 fl_bash 定义对象。
export function findFlBashDefinition(tools, exec) {
  if (!tools || typeof tools.get !== "function") return undefined;
  const scope = exec ? exec.agent : undefined;
  const toolStep = exec ? exec.toolStep : undefined;
  for (const def of bindingsOf(tools, scope, toolStep)) {
    if (def && def.name === "fl_bash") return def;
  }
  const direct = getDef(tools, "fl_bash", scope);
  if (direct && direct.name === "fl_bash") return direct;
  return undefined;
}
