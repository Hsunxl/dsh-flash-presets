# 复跑命令（本机可直接粘贴）

全部命令都在**仓库根**执行：

```bash
cd D:/A_Whats_DSH/dsh-flash-presets
```

环境：Windows 11 + Git Bash（`D:/Program Files/Git/bin/bash.exe`）+ node v26.14.0 + dsh 0.3.0-rc.2。
下面每组先给 **bash / flash-sh（即本包实测用法）**，再给 **pwsh 7** 等价写法。
判定标准都写死：**末行 `全部通过` + exit code 0 + 失败计数 0**。

---

## 1. `host.mjs`（DSH 0.3.0-rc.2 真实宿主包，含 F-001 的 `oneOf` 断言）

```bash
FLASH_SH_TEST_BIN=D:/A_Whats_DSH/dsh-flash-presets/vendor/win32-x64/flash-sh.exe \
DSH_HOST_NM=D:/lib/nodejs/node_modules/@deepseek-ai/dsh/node_modules \
node plugins/flash-sh/test/host.mjs; echo EXIT=$?
```

pwsh 7 等价：

```powershell
$env:FLASH_SH_TEST_BIN='D:/A_Whats_DSH/dsh-flash-presets/vendor/win32-x64/flash-sh.exe'
$env:DSH_HOST_NM='D:/lib/nodejs/node_modules/@deepseek-ai/dsh/node_modules'
node plugins/flash-sh/test/host.mjs; "EXIT=$LASTEXITCODE"
```

**实测（2026-12-16）**：`54 ✓ / 0 ✖`，末行 `host 自测：全部通过`，`EXIT=0`，约 40 s。
F-001 对应输出行：`✓ 定义带对象型输出 schema（含 oneOf 包装；本宿主没有 sdkSchemas，PTC SDK 由 executor 生成）`。
完整 stdout：[`evidence/host.mjs.log`](evidence/host.mjs.log)。

计数方式（自查）：`grep -c '✓' evidence/host.mjs.log` 应为 54，`grep -c '✖'` 应为 0。

---

## 2. `sandbox-real.mjs`（真实 `dsh-sandbox-local` + Windows ACL runner）

`SANDBOX_REQUIRE=1` 是必须的：不设它，沙箱不可用时脚本会跳过而不是失败，就会变成「假绿」。

```bash
FLASH_SH_TEST_BIN=D:/A_Whats_DSH/dsh-flash-presets/vendor/win32-x64/flash-sh.exe \
DSH_HOST_NM=D:/lib/nodejs/node_modules/@deepseek-ai/dsh/node_modules \
SANDBOX_REQUIRE=1 \
node plugins/flash-sh/test/sandbox-real.mjs; echo EXIT=$?
```

pwsh 7 等价：

```powershell
$env:FLASH_SH_TEST_BIN='D:/A_Whats_DSH/dsh-flash-presets/vendor/win32-x64/flash-sh.exe'
$env:DSH_HOST_NM='D:/lib/nodejs/node_modules/@deepseek-ai/dsh/node_modules'
$env:SANDBOX_REQUIRE='1'
node plugins/flash-sh/test/sandbox-real.mjs; "EXIT=$LASTEXITCODE"
```

**实测（2026-12-16）**：`53 ✓ / 0 ✖`，末行 `sandbox-real：全部通过（53 项）`，`EXIT=0`，约 90 s。
启动延迟（n=15，ms）：直启 79 / p90 83；待命进程 5 / p90 6；confine 直启 369 / p90 386；`fl_bash` 整次调用（沙箱待命）29 / p90 34。
完整 stdout：[`evidence/sandbox-real.mjs.log`](evidence/sandbox-real.mjs.log)。

---

## 3. `real-dsh.sh`（真实 DSH 装出来的 profile：add / dump-config / schema / 探针启动 / `ctx.tools.execute`）

**三个前置**，缺一不可：

1. `PATH` 里要有真实安装的 `dsh`（本机 `/d/lib/nodejs/dsh`，`dsh --version` → `0.3.0-rc.2`）；
2. 必须用**带 coreutils 的 bash**（本机 `D:/Program Files/Git/bin/bash.exe`；`C:\WINDOWS\system32\bash.exe` 是 WSL 桩，`D:/msys64/usr/bin/bash.exe` 缺 `uname`/`sed`，都不行）；
3. `DSH_REAL_WORK` 必须给 **POSIX 形式路径**（如 `/tmp/realdsh-verify`）。不给时脚本用 `node os.tmpdir()` 的原生 `C:\…` 路径，`tar xzf` 会把 `C:` 当远端主机而失败（4 项连带失败 + 探针 3 项，见 [`evidence/real-dsh.sh.native-workdir-FAIL.log`](evidence/real-dsh.sh.native-workdir-FAIL.log)）。

```bash
DSH_REAL_WORK=/tmp/realdsh-verify \
DSH_REAL_NM=D:/lib/nodejs/node_modules \
FLASH_SH_TEST_BIN=D:/A_Whats_DSH/dsh-flash-presets/vendor/win32-x64/flash-sh.exe \
"D:/Program Files/Git/bin/bash.exe" plugins/flash-sh/test/real-dsh.sh; echo EXIT=$?
```

pwsh 7 等价（注意 `DSH_REAL_WORK` 保持 POSIX 写法）：

```powershell
$env:DSH_REAL_WORK='/tmp/realdsh-verify'
$env:DSH_REAL_NM='D:/lib/nodejs/node_modules'
$env:FLASH_SH_TEST_BIN='D:/A_Whats_DSH/dsh-flash-presets/vendor/win32-x64/flash-sh.exe'
& 'D:/Program Files/Git/bin/bash.exe' plugins/flash-sh/test/real-dsh.sh; "EXIT=$LASTEXITCODE"
```

**实测（2026-12-16）**：`14 ✓ / 0 ✖`，末行 `real-dsh 自测：全部通过`，`EXIT=0`，约 3–5 min（含两次 `npm pack` + 三次 `dsh plugin add` 的 pnpm 安装）。
完整 stdout：[`evidence/real-dsh.sh.log`](evidence/real-dsh.sh.log)。

预期 14 项（按输出顺序）：`npm pack` → 原包 `add` rc=0 → `dsh.profile.bundles` 含 `fl-bash` → dump `enabled: false` → 变体 `add` → `dump-config` → dump 变体 `enabled: false` → 补丁后 `enabled: true` → `dump-config-schema` 读出 Config → 探针包 `add` → 宿主启动（boot rc=0）→ `fl_bash` 已注册 → logger 有 `[fl-bash] fl_bash registered` → `ctx.tools.execute` 执行 → `probe-42` / exitCode 0。

---

## 4. 数据复算：`cases.csv`（主张 A 第 1 条）

```bash
node research/issue-129/verification/collect_cases.mjs
```

- 输出末行 `OK: per-arm pwsh_calls / pwsh_posix_calls / redirect_hits match summary.json`，`EXIT=0`；
- 同时写 `research/issue-129/verification/cases.csv`（246 行数据 + 表头）；
- 只对账不写文件：`node research/issue-129/verification/collect_cases.mjs --check-only`；
- 可重复执行：两次运行 `cases.csv` **逐字节相同**（已实测 `diff` 无差异）。

**实测（2026-12-16）**：246 次 `pwsh` 调用 / 71 次 POSIX 误路由（28.9%）/ 44 次重定向命中；每臂 `pwsh_calls`、`pwsh_posix_calls`、`redirect_hits` 与 `summary.json` 全部相等。
依赖归档会话事件目录 `D:/lib/dsh-bench-v1.3.1/runs/_logs`（696 个 rid 都在，无缺；缺失会打印 `runs without session dir`）。

## 5. 数据复算：`run_in_background` 误用（主张 A 第 2 条）

```bash
node research/issue-129/verification/recompute_claim_b.mjs
```

- 输出末行 `OK: A-original 1 次误用（报错）→ F-bg-slim 0 次 / 561 次 fl_bash 调用，与归档口径一致`，`EXIT=0`；
- 会打印那唯一一条误用的 `callId`、命令、`isError` 与宿主报错原文；
- 可重复执行（只读，无输出文件）。

**实测（2026-12-16）**：`A-original` = `run_code 882 / fl_bash 543 / pwsh 47`，误用 1；`F-bg-slim` = `run_code 900 / fl_bash 561 / pwsh 14`，误用 0。

---

## 6. 双 steer 探针（§7.3 第 5 项，需宿主包）

本探针复现 `bg-job-guard` 与 `delivery-gate` 在同一个 `agent/turn-stopping` 上各压一条 steer。
它不是“期望通过”的回归测试：**exit 0 表示冲突复现**（`steers=2`），exit 1 表示没有复现。

```powershell
$env:DSH_HOST_NM='D:/lib/nodejs/node_modules/@deepseek-ai/dsh/node_modules'
node research/issue-129/verification/double-steer-probe.mjs; "EXIT=$LASTEXITCODE"
```

未设置 `DSH_HOST_NM` 或找不到 `@deepseek-ai/dsh-llm` 时跳过（exit 0），与 `host.mjs` / `sandbox-real.mjs` 同一约定。

**实测（2026-12-16）**：`steers=2`，末行 `CONFLICT REPRODUCED`，`EXIT=0`；日志分别来自
`[bg-job-guard] turn 1 blocked (1 active job(s)) → steered (1/2)` 与
`[delivery-gate] turn 1 acceptance FAIL → steered (round 1/2)`。

---

## 附：本包没有跑的东西

- 没有任何模型调用、没有基准生成、没有重跑 A/B/F 或 8 臂消融（这些数字一律从 `research/issue-129/` 的归档文件复算）；
- 没有 `git add` / `commit` / `push`；本目录之外的文件一个都没改。
