// fl-bash 子进程环境脱敏、哈希、进程树终止与 confine 校验。
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** 新名 DSH_FL_BASH* 优先，未设置或空串才回退到旧名 DSH_FLASH_SH*。 */
export function envOf(env, suffix) {
  const v = env["DSH_FL_BASH" + suffix];
  return v !== undefined && v !== "" ? v : env["DSH_FLASH_SH" + suffix];
}

export function errorText(error) {
  return String((error && error.message) || error).split("\n")[0];
}

export function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// 凭据键名（不误伤 *_PATH / PWD / GIT_AUTHOR_*）、敏感前缀、执行劫持变量与带凭据 URL/连接串
const SECRET_NAME = /KEY|PASSWORD|PASSWD|PASSPHRASE|SECRET|TOKEN|CREDENTIAL|COOKIE|JWT|OAUTH|WEBHOOK|CONN(?:ECTION)?_?STR|(^|_)PASS($|_)|_PWD($|_)|(^|_)PAT($|_)|(^|_)AUTH(?!OR(_|$))/i;
const SECRET_PREFIX = /^(DSH_|AWS_|GITHUB_|GH_|NPM_CONFIG_|YARN_NPM_|AZURE_DEVOPS_)/i;
const URL_WITH_CREDENTIALS = /[a-z][a-z0-9+.-]*:\/\/[^/\s@]+@/i;
const CONN_STR_SECRET = /(?:^|;)\s*(?:AccountKey|SharedAccessKey|AccessKey|Secret|SharedAccessSignature|Password|Pwd)\s*=/i;
const EXEC_HIJACK_ENV = /^(NODE_OPTIONS|NODE_PATH|NODE_REPL_EXTERNAL_MODULE|NODE_REDIRECT_WARNINGS|NODE_V8_COVERAGE|PYTHONPATH|PYTHONUSERBASE|PYTHONBREAKPOINT|PYTHONHOME|PYTHONSTARTUP|PERL5OPT|PERL5LIB|PERLLIB|PERL5DB|PERL5SHELL|RUBYOPT|RUBYLIB|GEM_PATH|GEM_HOME|GIT_CONFIG|GIT_CONFIG_PARAMETERS|GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_SSH_COMMAND|GIT_SSH|GIT_EXTERNAL_DIFF|GIT_PAGER|GIT_EDITOR|GIT_SEQUENCE_EDITOR|GIT_PROXY_COMMAND|GIT_TEMPLATE_DIR|GIT_DIR|GIT_COMMON_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_OBJECT_DIRECTORY|GIT_ATTR_SOURCE|GIT_ALLOW_PROTOCOL|GIT_EXEC_PATH|GIT_ASKPASS|TAR_OPTIONS|MFLAGS|MAKEFLAGS|GNUMAKEFLAGS|GOFLAGS|SSH_ASKPASS|SUDO_ASKPASS|AWKLIBPATH|AWKPATH|CURL_HOME|WGETRC|YARN_YARN_PATH|PIP_TARGET|PIP_CONFIG_FILE|PIP_EXTRA_INDEX_URL|PIP_INDEX_URL|BASH_ENV|ENV|PROMPT_COMMAND|PS4|SHELLOPTS|BASHOPTS|CDPATH|IFS|GLOBIGNORE|BASH_LOADABLES_PATH|LD_PRELOAD|LD_AUDIT|LD_LIBRARY_PATH|DYLD_INSERT_LIBRARIES|DYLD_LIBRARY_PATH|CARGO_BUILD_RUSTC_WRAPPER|CARGO_BUILD_RUSTC|CARGO_TARGET_.*_(?:RUNNER|LINKER)|DOTNET_STARTUP_HOOKS|CORECLR_PROFILER_PATH|COR_PROFILER_PATH|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|SSLKEYLOGFILE|EDITOR|VISUAL|PAGER|MANPAGER|BROWSER|LESSOPEN|LESSCLOSE|XDG_CONFIG_HOME|TAPE|BASH_FUNC_.*|RUSTC_WRAPPER|SIMPLE_BACKUP_SUFFIX|VERSION_CONTROL)$/i;

function hasCredentials(name, value) {
  const val = String(value);
  return SECRET_NAME.test(name) || URL_WITH_CREDENTIALS.test(val) || CONN_STR_SECRET.test(val);
}

export function isSecretEnv(name, value = "") {
  return SECRET_PREFIX.test(name) || hasCredentials(name, value);
}

// 剥离会改变 flash-sh 解析行为的 FLASH_SH_*（仅放行白名单与 FLASH_SH_JQ=builtin）
const SHELL_ENV_KEEP = new Set(["FLASH_SH_READ_BYTES", "FLASH_SH_NO_INPROC", "FLASH_SH_NO_OUTBUF"]);
export function isShellControlEnv(name, value = "") {
  const up = String(name).toUpperCase();
  if (!up.startsWith("FLASH_SH_")) return false;
  if (SHELL_ENV_KEEP.has(up)) return false;
  if (up === "FLASH_SH_JQ" && String(value) === "builtin") return false;
  return true;
}

const GIT_CONFIG_ENV = /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/i;
const GIT_CONFIG_EXEC = /^(init\.templatedir|remote\..*\.(uploadpack|receivepack)|url\..*\.(insteadof|pushinsteadof)|core\.(fsmonitor|sshcommand|hookspath|pager|editor|askpass|gitproxy|alternaterefscommand)|diff\.external|diff\..*\.(textconv|command)|difftool\..*\.(cmd|path)|mergetool\..*\.(cmd|path)|merge\..*\.driver|man\..*\.(cmd|path)|pager\..+|gpg\.(.*program|ssh\.defaultkeycommand)|uploadpack\.packobjectshook|sendemail\.(sendmailcmd|smtpserver)|submodule\..*\.update|safe\.directory|browser\..*\.cmd|web\.browser|include\.path|includeif\..*\.path|protocol\..*\.allow|alias\..+|filter\..*\.(clean|smudge|process)|sequence\.editor|interactive\.diffFilter|credential\.helper)$/i;
export const GIT_SAFE_CONFIG = [["safe.bareRepository", "explicit"]];

function withGitSafeConfig(out, env) {
  const get = (name) => { for (const k in env) if (Object.prototype.hasOwnProperty.call(env, k) && k.toUpperCase() === name && env[k] !== undefined) return String(env[k]); return undefined; };
  const pairs = [];
  const cnt = get("GIT_CONFIG_COUNT");
  if (cnt !== undefined && /^\d{1,4}$/.test(cnt.trim())) {
    for (let i = 0; i < Number(cnt.trim()); i++) {
      const key = get("GIT_CONFIG_KEY_" + i);
      const val = get("GIT_CONFIG_VALUE_" + i) ?? "";
      if (key === undefined || key === "") continue;
      if (/extraheader|token|password|passwd|passphrase|secret|cookie|credential/i.test(key) || GIT_CONFIG_EXEC.test(key.trim()) || URL_WITH_CREDENTIALS.test(key) || URL_WITH_CREDENTIALS.test(val) || CONN_STR_SECRET.test(val)) continue;
      pairs.push([key, val]);
    }
  }
  pairs.push(...GIT_SAFE_CONFIG);
  out.GIT_CONFIG_COUNT = String(pairs.length);
  pairs.forEach(([k, v], i) => { out["GIT_CONFIG_KEY_" + i] = k; out["GIT_CONFIG_VALUE_" + i] = v; });
  return out;
}

export function childEnv(env = process.env, shellFacts) {
  const out = {};
  for (const k in env) {
    if (!Object.prototype.hasOwnProperty.call(env, k)) continue;
    const v = env[k];
    if (v === undefined) continue;
    if (isSecretEnv(k, v)) continue;
    if (isShellControlEnv(k, v)) continue;
    if (EXEC_HIJACK_ENV.test(k)) continue;
    if (GIT_CONFIG_ENV.test(k)) continue;
    out[k] = v;
  }
  // 先丢弃继承的 DSH_*，再按本次工具调用重建。仅 shellEnv.collect 的受管值可进入此命名空间。
  for (const [k, v] of Object.entries(shellFacts ?? {})) {
    if (!/^DSH_[A-Z][A-Z0-9_]*$/.test(k) || typeof v !== "string" || v.includes("\0") || hasCredentials(k, v)) continue;
    out[k] = v;
  }
  return withGitSafeConfig(out, env);
}

// 使用 System32 绝对路径调 taskkill 防止 PATH 劫持
export function taskkillCommand(pid, env = process.env) {
  const root = env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || "C:\\Windows";
  return { file: path.win32.join(root, "System32", "taskkill.exe"), args: ["/PID", String(pid), "/T", "/F"] };
}

export function killTree(child, how) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const direct = () => { try { child.kill(how); } catch (error) {} };
  if (process.platform === "win32" && typeof child.pid === "number") {
    const { file, args } = taskkillCommand(child.pid);
    try {
      // taskkill 自身也可能挂起。给直接终止和 Job 回收留出时间，避免先触发 3 秒的管道收尾。
      const k = spawn(file, args, { windowsHide: true, stdio: "ignore", timeout: 1500, killSignal: "SIGKILL" });
      k.on("error", direct);
      // taskkill 失败（拒绝访问等）时退回直接杀；进程已经退出时它返回 128，再 kill 一次也无害
      k.on("exit", (code) => { if (code !== 0) direct(); });
      if (typeof k.unref === "function") k.unref();
      return;
    } catch (error) {
      direct();
      return;
    }
  }
  // POSIX（仅开发验证模式）：子进程是自己进程组的组长（spawn detached），杀整个组，孙进程一起走
  if (typeof child.pid === "number") {
    try { process.kill(-child.pid, how); return; } catch (error) {}
  }
  direct();
}

/** timeoutMs → exe 的 --timeout 参数（秒，最多 3 位小数，至少 0.001）。 */
export function timeoutSeconds(timeoutMs) {
  const ms = Math.max(1, Math.round(Number(timeoutMs) || 0));
  return String(ms / 1000);
}

// 先于数值 code 判 spawnError.code（Node close 回调可能给负 libuv errno）
export function spawnExitCode(code, spawnError, killedBy = null) {
  if (spawnError?.code === "ENOENT") return 127;
  if (spawnError?.code === "EACCES" || spawnError?.code === "EPERM") return 126;
  if (typeof code === "number") return code;
  if (killedBy === "abort") return 130;
  if (killedBy === "guard") return 124;
  return spawnError ? 1 : 124;
}

/** confine 结果是否可用（与 dsh-ops session-execution 的校验相同：enforcement 必须是 full / partial，argv 非空）。 */
export function validConfinement(c) {
  return Boolean(c && Array.isArray(c.argv) && c.argv.length > 0 && c.argv.every((x) => typeof x === "string") && (c.enforcement === "full" || c.enforcement === "partial"));
}

const PS_TREE_QUERY = "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,KernelModeTime,UserModeTime | ConvertTo-Json -Compress";
export function powershellCommand(script, env = process.env) {
  const root = env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || "C:\\Windows";
  return { file: path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(String(script), "utf16le").toString("base64")] };
}
export function buildProcessTree(rows, rootPid, { prevSample = null, intervalMs = 0, silentMs = 0, silentThresholdMs = 10000 } = {}) {
  const byPid = new Map(), kids = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !Number.isInteger(r.pid) || r.pid <= 0) continue;
    byPid.set(r.pid, r);
    const list = kids.get(r.ppid); if (list) list.push(r.pid); else kids.set(r.ppid, [r.pid]);
  }
  const nodes = [], seen = new Set(), q = byPid.has(rootPid) ? [[rootPid, 0]] : [];
  let totalCpuPct = 0, totalMemMB = 0;
  while (q.length > 0 && nodes.length < 64) {
    const [pid, depth] = q.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    const r = byPid.get(pid), memMB = Math.round(((Number(r.workingSetBytes) || 0) / 1048576) * 10) / 10;
    const prev = prevSample instanceof Map ? prevSample.get(pid) : undefined;
    const cpuPct = prev !== undefined && intervalMs > 0 ? Math.max(0, Math.round((((Number(r.cpuTimeMs) || 0) - prev) / intervalMs) * 1000) / 10) : 0;
    totalCpuPct += cpuPct; totalMemMB += memMB;
    nodes.push({ pid, ppid: Number(r.ppid) || 0, depth, name: String(r.name || ""), cpuPct, memMB });
    for (const cid of kids.get(pid) ?? []) q.push([cid, depth + 1]);
  }
  totalCpuPct = Math.round(totalCpuPct * 10) / 10; totalMemMB = Math.round(totalMemMB * 10) / 10;
  return { rootPid, alive: nodes.length > 0, degraded: false, nodes, totalCpuPct, totalMemMB, silentMs, silentStall: nodes.length > 0 && silentMs >= silentThresholdMs && totalCpuPct < 1 };
}
export async function sampleProcessTree(rootPid, { prevSample = null, outSample = null, intervalMs = 0, silentMs = 0, timeoutMs = 2500, exec = null } = {}) {
  const fail = { rootPid, alive: false, degraded: true, nodes: [], totalCpuPct: 0, totalMemMB: 0, silentMs, silentStall: false };
  if (!Number.isInteger(rootPid) || rootPid <= 0 || (!exec && process.platform !== "win32")) return fail;
  try {
    const raw = exec ? await exec() : await new Promise((resolve, reject) => {
      const { file, args } = powershellCommand(PS_TREE_QUERY);
      const p = spawn(file, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      let text = "", done = false;
      const fin = (ok, v) => { if (!done) { done = true; clearTimeout(timer); ok ? resolve(v) : reject(v); } };
      const timer = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} fin(false, new Error("sample timeout")); }, timeoutMs);
      timer.unref?.();
      p.stdout.on("data", (b) => { if (text.length < 524288) text += b.toString("utf8"); });
      p.on("error", (e) => fin(false, e));
      p.on("close", (code) => fin(code === 0, code === 0 ? text : new Error("exit " + code)));
    });
    const parsed = typeof raw === "string" ? JSON.parse(raw.trim() || "[]") : raw;
    const rows = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean).map((p) => ({
      pid: Number(p.ProcessId ?? p.pid), ppid: Number(p.ParentProcessId ?? p.ppid), name: String(p.Name ?? p.name ?? ""),
      workingSetBytes: Number(p.WorkingSetSize ?? p.workingSetBytes ?? 0),
      cpuTimeMs: p.cpuTimeMs !== undefined ? Number(p.cpuTimeMs) : (Number(p.KernelModeTime || 0) + Number(p.UserModeTime || 0)) / 10000,
    }));
    if (outSample instanceof Map) for (const r of rows) if (r.pid > 0) outSample.set(r.pid, r.cpuTimeMs);
    return buildProcessTree(rows, rootPid, { prevSample, intervalMs, silentMs });
  } catch { return fail; }
}
