// 实验共用文案与常量。
// PWSH_ROUTING_NOTE 与 <presets-repo>/lib/pwsh-slim.js 的导出逐字一致
// （test/unit.test.mjs 在源仓库可用时对照原文件断言相等；插件运行期不依赖外部文件）。
export const PWSH_ROUTING_NOTE = [
  "Routing: on Windows, run ordinary shell, file search, git, build, test, and script commands with fl_bash instead (Bash syntax, much lower overhead).",
  "Keep this pwsh tool for Windows-native PowerShell work: registry, Windows services, PowerShell modules, COM/.NET automation, WinRT/OCR.",
  "Sandbox limits: under the DSH Windows sandbox, WMI/CIM is blocked in both restricted modes, and read-only mode runs in ConstrainedLanguage so COM objects and non-core .NET static calls fail; a denied command carries a [sandbox: ...] marker — follow the escalation guidance below instead of retrying elsewhere.",
].join(" ");

export const SECTION_NAME = "pwsh-ab-eval:shell-routing";
export const SECTION_RETIREMENT = "The pwsh-ab-eval shell routing guidance no longer applies.";
export const DEFAULT_LOG_PATH = "<exp1-root>/ab1_logs/pwsh-ab-eval.ndjson";
