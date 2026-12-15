// 沙箱模式 × PowerShell 语言模式矩阵：直接调用宿主安装的 @deepseek-ai/dsh-sandbox-windows-acl 的 AclSandbox API，
// 在 read-only / workspace-write / danger-full-access 三种模式下各起真 pwsh 7 跑同一组探针命令。
// 用法：node run.mjs   → 写 results.json 到本目录。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ACL_PATH = process.env.DSH_SANDBOX_ACL || 'D:/lib/nodejs/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-sandbox-windows-acl/lib/index.js';
const PWSH = process.env.PWSH_BIN || 'pwsh';
const dshPkg = ACL_PATH.replace(/[/\\]node_modules[/\\]@deepseek-ai[/\\]dsh-sandbox-windows-acl[/\\].*$/, '/package.json');
const DSH_VERSION = (() => { try { return JSON.parse(fs.readFileSync(dshPkg, 'utf8')).version; } catch { return null; } })();
const HOSTNAME = process.env.COMPUTERNAME || os.hostname();
const userHome = process.env.USERPROFILE || os.homedir();
const redact = (s) => String(s).split(userHome).join('C:\\Users\\<user>').split(HOSTNAME).join('<host>').split(userHome.replace(/\\/g, '/')).join('C:/Users/<user>');
const TIMEOUT_MS = 60000;
const acl = await import(pathToFileURL(ACL_PATH).href);

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-sbx-'));
const ws = path.join(base, 'ws');
const tmp = path.join(base, 'tmp');
const outside = path.join(base, 'outside');
for (const d of [ws, tmp, outside]) fs.mkdirSync(d, { recursive: true });

const nodeProbe = path.join(base, 'pipe-probe.js');
fs.writeFileSync(nodeProbe, [
  "const { spawnSync } = require('child_process');",
  "const r = spawnSync('cmd', ['/c','echo','hi'], { encoding: 'utf8' });",
  "console.log('status=' + r.status + ' error=' + (r.error ? (r.error.code || r.error.message) : 'none') + ' out=' + JSON.stringify((r.stdout || '').trim()) + ' err=' + JSON.stringify((r.stderr || '').slice(0, 120)));",
].join('\n'));

const psq = (p) => "'" + String(p).replace(/'/g, "''") + "'";
const PRELUDE = "$ErrorActionPreference='Stop'; ";
const TESTS = [
  ['ps_version_language_mode', "$PSVersionTable.PSVersion.ToString() + ' | ' + $ExecutionContext.SessionState.LanguageMode"],
  ['get_service', '(Get-Service | Select-Object -First 1).Name'],
  ['get_ciminstance', '(Get-CimInstance Win32_OperatingSystem).Caption'],
  ['add_type', "Add-Type -TypeDefinition 'public class DshSbxProbe { public static int X() { return 7; } }'; [DshSbxProbe]::X()"],
  ['com_new_object', "(New-Object -ComObject WScript.Shell).SpecialFolders('Desktop')"],
  ['registry_read_hklm', "(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').ProductName"],
  ['registry_write_hkcu', "New-Item -Path 'HKCU:\\Software\\DshSbxProbe' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\\Software\\DshSbxProbe' -Name v -Value 'ok'; (Get-ItemProperty 'HKCU:\\Software\\DshSbxProbe').v; Remove-Item 'HKCU:\\Software\\DshSbxProbe' -Recurse -Force"],
  ['start_process', "$p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','exit','3' -Wait -PassThru -WindowStyle Hidden; $p.ExitCode"],
  ['write_workspace_file', "Set-Content -LiteralPath " + psq(path.join(ws, 'probe.txt')) + " -Value ok -Encoding ASCII; Get-Content -LiteralPath " + psq(path.join(ws, 'probe.txt'))],
  ['write_outside_file', "Set-Content -LiteralPath " + psq(path.join(outside, 'probe.txt')) + " -Value x -Encoding ASCII; 'written'"],
  ['read_outside_file', "(Get-Content -LiteralPath 'C:\\Windows\\win.ini' -TotalCount 1)"],
  ['node_spawn_pipe', 'node ' + psq(nodeProbe)],
];

const trim = (b, max = 400) => {
  let s = Buffer.isBuffer(b) ? new TextDecoder('utf-8').decode(b) : String(b ?? '');
  if (s.includes('\uFFFD')) { try { s = new TextDecoder('gbk').decode(b); } catch (error) {} }
  return s.replace(/\s+$/g, '').slice(0, max);
};

const runner = {
  'read-only': async () => {
    const sbx = new acl.AclSandbox({ writableDirs: [], mode: 'read-only' });
    await sbx.init();
    return { spawn: (script) => sbx.spawn({ command: PWSH, args: ['-NoProfile', '-NonInteractive', '-Command', script], cwd: ws }), dispose: () => sbx.dispose() };
  },
  'workspace-write': async () => {
    const sbx = new acl.AclSandbox({ writableDirs: [ws], tempDir: tmp, writeSid: acl.workspaceWriteSid(ws), tempWriteSid: acl.tempWriteSid(tmp), mode: 'workspace-write' });
    await sbx.init();
    const old = { TEMP: process.env.TEMP, TMP: process.env.TMP };
    process.env.TEMP = tmp; process.env.TMP = tmp;
    const restore = () => { for (const k of ['TEMP', 'TMP']) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } };
    return { spawn: (script) => sbx.spawn({ command: PWSH, args: ['-NoProfile', '-NonInteractive', '-Command', script], cwd: ws }), dispose: async () => { restore(); await sbx.dispose(); } };
  },
  'danger-full-access': async () => ({
    spawn: (script) => {
      const child = spawn(PWSH, ['-NoProfile', '-NonInteractive', '-Command', script], { cwd: ws, stdio: ['ignore', 'pipe', 'pipe'] });
      const out = []; const err = [];
      child.stdout.on('data', (d) => out.push(d));
      child.stderr.on('data', (d) => err.push(d));
      const wait = () => new Promise((resolve) => child.on('close', (code) => resolve({ stdout: Buffer.concat(out), stderr: Buffer.concat(err), exitCode: code ?? -1 })));
      return { wait };
    },
    dispose: async () => {},
  }),
};

const results = { generatedAt: new Date().toISOString(), host: '<host>', dsh: DSH_VERSION, pwsh: PWSH, acl: ACL_PATH, workspace: redact(ws), modes: {} };
for (const [mode, make] of Object.entries(runner)) {
  const r = await make();
  const out = {};
  for (const [id, script] of TESTS) {
    const fullScript = PRELUDE + script;
    const t0 = Date.now();
    let rec;
    try {
      const child = r.spawn(fullScript);
      const res = await Promise.race([child.wait(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), TIMEOUT_MS))]);
      rec = { exitCode: res.exitCode, stdout: redact(trim(res.stdout)), stderr: redact(trim(res.stderr)), ms: Date.now() - t0 };
    } catch (error) {
      rec = { error: redact(String(error && error.message || error)), ms: Date.now() - t0 };
    }
    out[id] = rec;
    console.log(mode, id, JSON.stringify(rec).slice(0, 220));
  }
  await r.dispose();
  results.modes[mode] = out;
}
fs.writeFileSync(path.join(HERE, 'results.json'), JSON.stringify(results, null, 1));
console.log('written', path.join(HERE, 'results.json'));