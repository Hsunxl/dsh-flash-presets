// M 因子：pwsh 上 POSIX 首 token 命令 → fl_bash 的判定与参数映射。
// 只做保守重定向：明显是 PowerShell 语法/cmdlet 的命令不转，带沙箱升级参数的不转，未知参数不转。
export const POSIX_COMMANDS = new Set([
  // 任务指定的白名单
  "ls", "cat", "grep", "find", "git", "npm", "node", "python", "pytest", "sed", "awk", "echo",
  "mkdir", "cp", "mv", "rm", "touch", "curl", "wget", "head", "tail", "wc", "sort", "uniq",
  "cut", "tr", "tee", "xargs", "pwd", "cd",
  // 同属 POSIX/开发常用且 fl_bash 内置或 PATH 可用的补充
  "python3", "pip", "pip3",
  "diff", "cmp", "printf", "basename", "dirname", "realpath", "seq", "nl", "tac", "comm",
  "paste", "fold", "du", "md5sum", "sha256sum", "base64",
]);

const PS_VERBS = new Set([
  "add", "clear", "close", "compare", "complete", "convert", "convertfrom", "convertto", "copy",
  "disable", "enable", "enter", "exit", "expand", "export", "find", "foreach", "format", "get",
  "group", "hide", "import", "install", "invoke", "join", "lock", "measure", "move", "new", "open",
  "optimize", "out", "pop", "protect", "push", "read", "receive", "register", "remove", "rename",
  "repair", "request", "reset", "resize", "resolve", "restart", "restore", "resume", "save", "search",
  "select", "send", "set", "show", "skip", "split", "start", "step", "stop", "submit", "suspend",
  "switch", "tee", "test", "trace", "unblock", "uninstall", "unlock", "unprotect", "unregister",
  "update", "use", "wait", "watch", "where", "write",
]);

// PowerShell 别名（不含与 POSIX 重名、需要按白名单放行的 ls/cat/rm/cp/mv/echo/pwd/sort/tee 等）。
const PS_ALIASES = new Set([
  "gci", "gcm", "gi", "gp", "gps", "gsv", "gv", "gl", "gm", "gdr", "gal", "gni", "gjb", "ghy",
  "gc", "gcb", "gcd", "gcl", "gcs", "gkl", "sl", "ni", "ri", "si", "cpi", "mi", "rni", "cli",
  "sc", "ac", "ii", "iex", "iwr", "irm", "select", "where", "foreach", "?", "%", "type", "clear",
  "kill", "man", "mount", "ps", "dir",
]);

const VERB_NOUN_RX = /^([A-Za-z]+)-([A-Za-z][A-Za-z0-9]*)$/;
const PS_VAR_RX = /\$(?:env:|_\b|true\b|false\b|null\b|PSVersionTable\b|LASTEXITCODE\b|ErrorActionPreference\b|PSScriptRoot\b|PSItem\b)/i;
const PS_LITERAL_RX = /@\{|@'|@"|\[[A-Za-z_][\w.]*\]::|[A-Za-z_][\w.]*::[A-Za-z_]/;
// PowerShell 专有参数（首字母大写，避免误伤 bash 的 --name / -name 等小写参数）
const PS_PARAM_RX = /\s-(?:Force|Recurse|ErrorAction|ErrorVariable|OutVariable|OutBuffer|WarningAction|WarningVariable|PipelineVariable|InformationAction|Verbose|Debug|WhatIf|Confirm|PassThru|NoNewline|Raw|LiteralPath|Filter|Include|Exclude|Depth|Encoding|Name|Value|Property|File|Directory|Path)\b/;
// PowerShell 比较/逻辑运算符（不包含 -in/-is/-as/-and/-or/-not 等容易误伤 grep 的参数）
const PS_OPERATOR_RX = /\s-(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|replace|split|join)\b/i;
const PS_ASSIGN_RX = /(?:^|[;\n])\s*\$[A-Za-z_][A-Za-z0-9_:]*\s*=/;
// PowerShell 脚本文件或带 PowerShell 续行/转义的反引号语法（反引号后跟 n/r/t 或空白续行）
const PS_SCRIPT_RX = /\.(?:ps1|psm1|psd1)$/i;

export function firstTokenOf(command) {
  if (typeof command !== "string") return null;
  const text = command.trimStart();
  if (!text) return null;
  const match = /^[^\s;|&<>()`"']+/.exec(text);
  return match ? match[0] : null;
}

export function isWhitelistedPosix(token) {
  if (typeof token !== "string" || token.length === 0) return false;
  if (token.startsWith("./") || token.startsWith("../")) return true;
  if (PS_SCRIPT_RX.test(token)) return false;
  return POSIX_COMMANDS.has(token.toLowerCase());
}

function segmentsOf(text) {
  return text.split(/[|;&\n(){}]+/).map((part) => part.trim()).filter((part) => part.length > 0);
}

export function containsPowerShellSyntax(command) {
  if (typeof command !== "string") return false;
  if (PS_VAR_RX.test(command)) return true;
  if (PS_LITERAL_RX.test(command)) return true;
  if (PS_PARAM_RX.test(command)) return true;
  if (PS_OPERATOR_RX.test(command)) return true;
  if (PS_ASSIGN_RX.test(command)) return true;
  for (const segment of segmentsOf(command)) {
    const token = firstTokenOf(segment);
    if (!token) continue;
    if (PS_ALIASES.has(token.toLowerCase())) return true;
    const verbNoun = VERB_NOUN_RX.exec(token);
    if (verbNoun && PS_VERBS.has(verbNoun[1].toLowerCase())) return true;
    if (PS_SCRIPT_RX.test(token)) return true;
  }
  return false;
}

export function analyzePwshCommand(command) {
  if (typeof command !== "string") return { redirectable: false, firstToken: null, reason: "invalid-command" };
  const text = command.trim();
  if (!text) return { redirectable: false, firstToken: null, reason: "empty-command" };
  const firstToken = firstTokenOf(text);
  if (!firstToken) return { redirectable: false, firstToken: null, reason: "unparseable-first-token" };
  if (PS_SCRIPT_RX.test(firstToken)) return { redirectable: false, firstToken, reason: "powershell-script" };
  if (containsPowerShellSyntax(text)) return { redirectable: false, firstToken, reason: "powershell-syntax" };
  if (!isWhitelistedPosix(firstToken)) return { redirectable: false, firstToken, reason: "not-whitelisted" };
  return { redirectable: true, firstToken, reason: "ok" };
}

const PWSH_KNOWN_KEYS = new Set(["description", "command", "timeoutMs", "workdir", "run_in_background", "sandbox_permissions", "justification"]);

// 沙箱升级参数带安全语义：不重定向（避免把 pwsh 的升级请求静默降级成 fl_bash 的常规调用）。
export function hasEscalationArgs(args) {
  return args.sandbox_permissions !== undefined || args.justification !== undefined;
}

export function evaluateDispatch(args) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return { redirectable: false, firstToken: null, reason: "invalid-args" };
  }
  if (hasEscalationArgs(args)) return { redirectable: false, firstToken: null, reason: "escalation-args" };
  for (const key of Object.keys(args)) {
    if (!PWSH_KNOWN_KEYS.has(key)) return { redirectable: false, firstToken: null, reason: "unknown-args" };
  }
  return analyzePwshCommand(args.command);
}

export function mapPwshArgsToFlBash(args) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return undefined;
  if (typeof args.command !== "string") return undefined;
  const out = { command: args.command };
  if (typeof args.description === "string") out.description = args.description;
  if (typeof args.workdir === "string") out.workdir = args.workdir;
  if (typeof args.timeoutMs === "number") out.timeoutMs = args.timeoutMs;
  if (typeof args.run_in_background === "boolean") out.run_in_background = args.run_in_background;
  return out;
}
