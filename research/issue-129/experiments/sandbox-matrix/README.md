# 实验 2：沙箱模式 × PowerShell 语言模式矩阵

日期：2026-12-15　脚本：`run.mjs`　原始结果：`results.json`

> 首轮在 0.3.0-rc.1 上采集；2026-12-15 升级到 **0.3.0-rc.2** 后重跑，12×3 探针结果一致（`results.json` 的 `dsh` 字段记录为 `0.3.0-rc.2`）。`results.json` 已脱敏：主机名 → `<host>`，Windows 用户目录 → `C:\Users\<user>`；未改动任何 exitCode / 耗时 / 输出内容。

## 做法

直接调用宿主安装的 `@deepseek-ai/dsh-sandbox-windows-acl`（0.3.0-rc.2，`AclSandbox` API）在三种模式下各起真 `pwsh` 7.6.11 跑同一组 12 个探针：

- `read-only`：`new AclSandbox({ writableDirs: [], mode: 'read-only' })`；
- `workspace-write`：授予临时 workspace 与独立 tempDir，并按宿主 runner 的做法把子进程 `TMP`/`TEMP` 重写到该 tempDir（`dsh-sandbox-windows-acl/lib/runner.js:154`）；
- `danger-full-access`：不沙箱，直接 `spawn pwsh`。

每条探针命令前面加 `$ErrorActionPreference='Stop'`，因此非终止错误也会让 exit code=1。宿主工具层包装出的 `[sandbox: file access denied under <mode> mode]` 标记不在本实验范围内（那是 DSH 工具层的输出），这里记录的是沙箱/OS/PowerShell 的原始结果。

## 矩阵（exitCode / 关键输出）

| 探针 | read-only | workspace-write | danger-full-access |
|---|---|---|---|
| 语言模式 (`$ExecutionContext.SessionState.LanguageMode`) | ConstrainedLanguage | **FullLanguage**\* | FullLanguage |
| `Get-Service`（首个服务名） | ✅ `AarSvc_c272e` | ✅ `AarSvc_c272e` | ✅ `AarSvc_c272e` |
| `Get-CimInstance Win32_OperatingSystem` | ❌ exit1 拒绝访问 | ❌ exit1 拒绝访问 | ✅ exit0 |
| `Add-Type`（定义类并调用） | ❌ exit1 “此语言模式不支持新类型的定义” | ✅ exit0 `7` | ✅ exit0 `7` |
| `New-Object -ComObject WScript.Shell` | ❌ exit1 “此语言模式仅支持核心类型” | ✅ exit0 Desktop 路径 | ✅ exit0 Desktop 路径 |
| 读注册表 `HKLM:\...\CurrentVersion` | ✅ `Windows 10 Home` | ✅ | ✅ |
| 写注册表 `HKCU:\Software\DshSbxProbe` | ❌ exit1 Access denied | ❌ exit1 Access denied | ✅ exit0 `ok` |
| `Start-Process cmd /c exit 3` | ✅ exit0，读出 3 | ✅ | ✅ |
| 写 workspace 内文件 | ❌ exit1 Access denied | ✅ exit0 | ✅ |
| 写 workspace 外文件 | ❌ exit1 Access denied | ❌ exit1 Access denied | ✅ exit0 |
| 读 workspace 外文件 `C:\Windows\win.ini` | ✅ | ✅ | ✅ |
| node `spawnSync('cmd', …)` 默认 pipe | ❌ `status=null error=EPERM` | ❌ `status=null error=EPERM` | ✅ `status=0 out="hi"` |

\* **不是 AclSandbox 自动给的**：不重写 `TMP`/`TEMP` 时，同一个 `workspace-write` 沙箱里 pwsh 也退到 ConstrainedLanguage（首轮实测：`7.6.11 | ConstrainedLanguage`，Add-Type/COM 同 read-only 一样失败）。DSH 宿主经 `runner.js` 把 TMP/TEMP 指向被授权的私有 temp 后，pwsh 才稳定在 FullLanguage。也就是说 workspace-write 的 FullLanguage 依赖「temp 可写」这个前置条件，直接调 AclSandbox API 的调用方必须自己补上 env 重写。

## 对 #129 口径的修正/确认

1. 确认：**WMI/CIM 在两种受限模式下都被拒**（`Get-CimInstance` → 拒绝访问，exit 1），与语言模式无关；只在 danger-full-access 可用。
2. 确认：**read-only 退 ConstrainedLanguage**，Add-Type / COM / 非核心 .NET 失败；workspace-write 在宿主 env 重写生效时为 FullLanguage，Add-Type / COM 可用。
3. 新发现：**写注册表在受限模式下也一律被拒**（连 workspace-write + FullLanguage 的 `HKCU:\Software\...` 新建也 Access denied）。所以 pwsh 描述里「注册表」只能算「读」，写入属于 danger-full-access 能力；只写「注册表、服务」而不区分读写会把人引向必败路径。
4. 确认：**命名管道在两种受限模式下 EPERM**（默认 pipe 的 `child_process.spawnSync` 返回 `status=null, error=EPERM`），与宿主工具描述一致。
5. 读注册表、`Get-Service`、`Start-Process`、读任意路径文件在受限模式下都可用。

## 复跑

```bash
cd research/issue-129/experiments/sandbox-matrix
node run.mjs        # 写 results.json，约 40 秒
```

依赖：DSH 安装路径默认 `D:/lib/nodejs/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-sandbox-windows-acl/lib/index.js`，可用 `DSH_SANDBOX_ACL` 覆盖；`pwsh` 在 PATH（7.6.11）。
