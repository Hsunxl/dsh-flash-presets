import { PWSH_ROUTING_NOTE } from "./constants.js";

// 与 lib/pwsh-slim.js 的 slimmedDescription 语义一致：只在原文前前置路由声明，宿主原文一字不改。
export function slimmedDescription(original) {
  if (typeof original !== "string") return original;
  if (original.startsWith(PWSH_ROUTING_NOTE)) return original;
  return PWSH_ROUTING_NOTE + "\n\n" + original;
}

export function patchPwshDefinition(definition, originals) {
  if (!definition || definition.name !== "pwsh") return false;
  if (!originals.has(definition)) originals.set(definition, definition.description);
  const next = slimmedDescription(originals.get(definition));
  if (definition.description === next) return false;
  try {
    definition.description = next;
    return true;
  } catch (error) {
    return false;
  }
}

export function restorePwshDefinition(definition, originals) {
  if (!originals.has(definition)) return false;
  const original = originals.get(definition);
  originals.delete(definition);
  try {
    definition.description = original;
    return true;
  } catch (error) {
    return false;
  }
}
