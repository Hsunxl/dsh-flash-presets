export const FACTOR_KEYS = ["description", "promptSection", "dispatch"];

// 严格布尔归一化：只有 true 才开启（避免 YAML 字符串 "false" 被当成真值）。
export function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    description: source.description === true,
    promptSection: source.promptSection === true,
    dispatch: source.dispatch === true,
  };
}

// 臂 id 顺序为 D,C,M：amp-000 / amp-100 / amp-010 / ...
export function armIdOf(config) {
  return "amp-" + (config.description ? "1" : "0") + (config.promptSection ? "1" : "0") + (config.dispatch ? "1" : "0");
}
