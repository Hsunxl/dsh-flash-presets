# issue #129 · 主张 A：行为/可靠性收益验收包

> **本目录只做两件事**：把已归档数据里能逐案复算的数字用脚本复算一遍；把本机能真跑的测试重跑一遍。
> 没有新跑任何模型、任何基准（0 次模型调用、0 次基准生成）。

**一句话结论**：issue #129 里不依赖 token/费用差异的部分是可复核的——`pwsh` 误路由在基线上是 23/59（39.0%），
打开 D 因子后是 0/17（0.0%）；`run_in_background` 误用是 1 次（报错）→ 0/561；
`host.mjs` 54/54、`sandbox-real.mjs` 53/53、`real-dsh.sh` 14/14 在真实 DSH 0.3.0-rc.2 上全部通过。
**这些数字与正确率、token、费用无关**，上游不能用「A→F 数据不显著」把它们打回。

## 0. 口径（写死，全目录一致）

| 量 | 定义 | 落点 |
|---|---|---|
| 误路由率 | **POSIX 命令投给 `pwsh` 的次数 / `pwsh` 调用总次数**（同臂内除法，分子分母同一批会话） | `collect_cases.mjs` |
| `pwsh` 调用 | 会话事件里模型请求 `name=='pwsh'` 的次数：`tool/call`（顶层）+ `tool/ptc-dispatch-start`（嵌套），两者都算 | 同上 |
| `is_posix` | 命令首 token 命中 POSIX 白名单（`ls`/`cat`/`python`/`git`/… 或 `./` `../`）且不含 PowerShell 语法、cmdlet、别名 | 同上（与 `analyze_exp1.py` 的 `analyzePwshCommand` 同口径） |
| `run_in_background` 误用 | 模型把 `run_in_background` 传给不支持它的 shell 工具，宿主以 `unknown argument(s) run_in_background` 拒绝、该次 `isError=true` | `recompute_claim_b.mjs` |
| 分母口径 | 误路由率的分母是 `pwsh` 调用数；`run_in_background` 的分母是 `fl_bash` 调用数。**两者不混用** | 同上 |
| 因子记号 | `amp-DCM`，D=工具描述补丁，C=system 提示段，M=dispatch 重定向钩子（`amp-110` = D1,C1,M0） | `summary.json` 的 `arms[].factors` |

**本包明确不含**：A→F 的 token / 费用 / 耗时差值。那部分已被证伪为「O08 单题 + 批次噪声」
（见 [`../README.md`](../README.md) §3.3 口径修正与 [`../experiments/cache-compaction/`](../experiments/cache-compaction/README.md)），
本目录任何一行都不复述它。

## 1. 一页验收表

| # | 命题 | 证据文件 | 数字 | 复跑命令 | 结论强度 |
|---|---|---|---|---|---|
| a | 常规 POSIX 命令误投 `pwsh`（8 臂消融，D 因子） | `experiments/pwsh-slim-ablation/summary.json`、`logs/pwsh-ab-eval.stage1.ndjson`、本目录 `cases.csv` | 基线 `amp-000` **23/59 = 39.0%** → D 臂 `amp-100` **0/17 = 0.0%**；合并 D=0 四臂 **67/192 = 34.9%** → D=1 四臂 **4/54 = 7.4%** | `node research/issue-129/verification/collect_cases.mjs` | **可复核**（脚本逐臂与 `summary.json` 对账，exit 0） |
| b | `run_in_background` 误用 | `data/clean29/results_*.jsonl` + bench 会话事件 | `A-original` **1 次（报错）** / 543 次 `fl_bash` → `F-bg-slim` **0 次 / 561 次** | `node research/issue-129/verification/recompute_claim_b.mjs` | **可复核**（逐案定位到 callId 与宿主报错原文，exit 0） |
| c | `host.mjs` 在 DSH 0.3.0-rc.2 全绿（含 F-001 的 `oneOf` 断言） | `evidence/host.mjs.log`、`plugins/flash-sh/test/host.mjs:202` | **54 ✓ / 0 ✖ / exit 0**（DSH 0.3.0-rc.2，node v26.14.0） | 见 [reproduce.md](reproduce.md) §1 | **可复核**（本机实测原文在 evidence/） |
| d | `sandbox-real.mjs`：真实 `dsh-sandbox-local` + Windows ACL runner | `evidence/sandbox-real.mjs.log` | **53 ✓ / 0 ✖ / exit 0**；沙箱待命整次调用中位 **29 ms** / p90 34 ms（直启 79 ms，confine 直启 369 ms，n=15） | 见 [reproduce.md](reproduce.md) §2 | **可复核** |
| e | `real-dsh.sh`：真实 DSH 0.3.0-rc.2 安装上的组合包全流程 | `evidence/real-dsh.sh.log` | **14 ✓ / 0 ✖ / exit 0**：`npm pack` → `plugin add`（原包 + 变体 + 探针）→ `--dump-config` / `--dump-config-schema` → 探针启动 → `ctx.tools.execute` 跑出 `probe-42` | 见 [reproduce.md](reproduce.md) §3 | **可复核**（原生工作目录直接 14/14，见 §3.1 的修复记录） |
| f | M 因子（dispatch 重定向）对可重定向机会的覆盖率 | `cases.csv` 的 `redirected` 列 | **44/44 = 100%**：`amp-001` 13/13、`amp-011` 31/31，失败 0；`amp-101`/`amp-111`（M=1）该批 0 次 POSIX 调用，无线可重定向 | `node research/issue-129/verification/collect_cases.mjs` | **可复核** |

> 表中「证据文件」列：`experiments/…`、`data/…` 相对 `research/issue-129/`；`evidence/…`、`cases.csv` 相对本目录。

证据可信度分两层：a/b/f 是**归档数据复算**（脚本对账，任何人可重跑得到同一张表）；
c/d/e 是**本机真机复跑**（原始 stdout 已落 `evidence/`，逐行断言可读）。

## 2. 逐条说明与边界

### a. 常规 POSIX 命令误投 `pwsh`：23/59 → 0/17

- 同一批 87 次作答/臂、同模型（`deepseek-v4-1-flash-1017`，`max`）、同 DSH（0.3.0-rc.2）；`amp-000`（D0C0M0）与 `amp-100`（D1C0M0）之间只差 D 因子（把「该用 `fl_bash`、别用 `pwsh`」写进工具描述）。
- 8 臂逐臂数字（`collect_cases.mjs` 输出，且与 `summary.json` 的 `arms[].tools` 逐项相等）：

  | 臂 | D C M | pwsh 调用 | POSIX 落 pwsh | 误路由率 | redirect 命中 |
  |---|---|---:|---:|---:|---:|
  | amp-000 | 0 0 0 | 59 | 23 | 39.0% | 0 |
  | amp-100 | 1 0 0 | 17 | 0 | 0.0% | 0 |
  | amp-010 | 0 1 0 | 4 | 0 | 0.0% | 0 |
  | amp-001 | 0 0 1 | 50 | 13 | 26.0% | 13 |
  | amp-110 | 1 1 0 | 23 | 4 | 17.4% | 0（M=0，本不重定向） |
  | amp-101 | 1 0 1 | 12 | 0 | 0.0% | 0（无 POSIX 调用） |
  | amp-011 | 0 1 1 | 79 | 31 | 39.2% | 31 |
  | amp-111 | 1 1 1 | 2 | 0 | 0.0% | 0（无 POSIX 调用） |

- **边界（必须一起读）**：命题 a 严格指 `amp-000 → amp-100` 这一对（只打开 D）。
  D=1 的四臂合并是 **4/54 = 7.4%**，不是 0——`amp-110`（D1C1M0）仍有 **4/23 = 17.4%**，
  且该臂 M=0，按设计不会重定向，这 4 次就是「D 生效但没清干净」的实例。
  所以只能写「D 把误路由从 39.0% 降到 0.0%（单臂对）/ 34.9%→7.4%（四臂合并）」，**不能写「D=1 必然 0」**。
- 样本量提示：D=1 四臂合计只有 54 次 `pwsh` 调用，7.4% 的分母很小；这条命题的强度来自「同一批会话里 71 条 POSIX 调用可按 `callId` 逐条点名」
  （`cases.csv` 共 246 行 = 全部 `pwsh` 调用，其中 `is_posix=true` 71 行），不来自比率的小数点。

### b. `run_in_background` 误用：1 → 0 / 561

- 数据集：`data/clean29/`（29 题 × 3 遍 = 87 次/臂），与 a 的 8 臂消融**不是同一批**，别混分母。
- 唯一一次误用（`recompute_claim_b.mjs` 逐案列出，可自行核对原文）：
  - 臂 `A-original`，题 `O08`，rep 0，`fl_bash`，`callId=chatcmpl-tool-a34c9a3043da8724:ptc:2`，命令 `python scratch/extract3.py`；
  - 宿主返回 `Error: fl_bash: unknown argument(s) run_in_background; accepted: command, workdir, timeoutMs, description, sandbox_permissions, justification`，`isError=true`。
- 分母：`A-original` 的 `fl_bash` 调用 **543** 次、`F-bg-slim` **561** 次（与 [`../README.md`](../README.md) §3.3 表格一致）。
- **边界**：`F-bg-slim` 的「0」是 561 次 `fl_bash` 调用中 0 次误传 `run_in_background`；F 臂本身没有用 `run_in_background`（0 次调用），
  所以这条命题证明的是「误用消失」，**不是**「后台作业能力被用起来」。后台作业能力的行为证据是 `sandbox-real.mjs`/`host.mjs` 里的作业用例，不是这条。

### c. `host.mjs` 在 DSH 0.3.0-rc.2 全绿（F-001 已修）

- `54 ✓ / 0 ✖ / exit 0`；真实 rc.2 宿主包（`DSH_HOST_NM=…/@deepseek-ai/dsh/node_modules`，`dsh` 与 `@deepseek-ai/dsh-tools` 均 0.3.0-rc.2）。
- F-001 的断言在 [`plugins/flash-sh/test/host.mjs:202`](../../../plugins/flash-sh/test/host.mjs#L202)：rc.2 把输出 schema 包成 `{ oneOf: [...] }`，
  测试递归收集 `oneOf`/`anyOf` 分支并要求含 `exitCode`；这一项通过即 F-001 回归通过。
- 完整 stdout：[`evidence/host.mjs.log`](evidence/host.mjs.log)。

### d. `sandbox-real.mjs` 53/53（真实 `dsh-sandbox-local` + Windows ACL runner）

- `53 ✓ / 0 ✖ / exit 0`，且在 `SANDBOX_REQUIRE=1` 下运行——沙箱不可用会直接失败，不会静默跳过。
- 覆盖：工作区外写被 OS 沙箱拒绝并带拒绝标记、审批升级、待命池续热、read-only 与 workspace-write 槽位隔离、超时/取消、argv 原样、启动延迟。
- 启动延迟（本机本次，n=15，单位 ms）：直启 79 / p90 83；待命进程 5 / p90 6；confine 直启 369 / p90 386；`fl_bash` 整次调用（沙箱待命）**29 / p90 34**。
- 完整 stdout：[`evidence/sandbox-real.mjs.log`](evidence/sandbox-real.mjs.log)。

### e. `real-dsh.sh` 14/14（真实 DSH 0.3.0-rc.2 安装）

- `14 ✓ / 0 ✖ / exit 0`：`npm pack` → 原包 `plugin add`（rc=0、`dsh.profile.bundles` 含 `fl-bash`、dump 行 `enabled: false`）→ 去掉 `os/cpu/platforms` 的变体 `add` → `--dump-config` 两次（打补丁前 `false`、补丁后 `true`）→ `--dump-config-schema`（DSH 导入本模块并读出 `enabled`/`approval`）→ 探针组合包 `add` → 启动真实宿主（`[fl-bash] fl_bash registered`）→ `ctx.tools.execute` 跑出 `probe-42`（exitCode 0）。
- 完整 stdout：[`evidence/real-dsh.sh.log`](evidence/real-dsh.sh.log)。

## 3. 待补 / UNVERIFIED（不要当成已通过）

### 3.1 `real-dsh.sh` 曾对工作目录写法敏感（**已修**，留作回归证据）

**缺陷**：脚本原来把带盘符的绝对路径直接交给 `tar`（`tar xzf "C:\…\fl-bash-1.0.6.tgz"`）。GNU tar 会把 `C:` 当成远端主机 `C:`，报 `tar (child): Cannot connect to C: resolve failed`，
连带「变体 add / dump / 补丁覆盖 / schema」4 项失败（原始输出见 [`evidence/real-dsh.sh.native-workdir-FAIL.log`](evidence/real-dsh.sh.native-workdir-FAIL.log)：脚本自报 **5 项失败**，输出里共 7 行 `✖`）。
能否复现取决于 PATH 里先命中哪个 `tar`：bsdtar（Windows 自带）能吃盘符，GNU tar（Git Bash）不能——所以这条缺陷是环境相关的，靠「给个 POSIX 形式的 `DSH_REAL_WORK`」绕过并不算修好。

**修法**（`plugins/flash-sh/test/real-dsh.sh`）：解包前先把 tgz 拷进同目录，`tar` 只收相对文件名 `_src.tgz`，参数里不再出现盘符，两种 tar 都成立。
**回归**：原生工作目录（`C:\Users\…\Temp\realdsh-*`，不设 `DSH_REAL_WORK`）重跑 **14 ✓ / 0 ✖**；`FAULTS.md` F-003 已回填这条缺陷与回归证据。

### 3.2 F-002（`flash-lean-ptc-v3-balance` 规则 1 措辞的行为效果）

**UNVERIFIED**：没有行为对照，见 [`../../../FAULTS.md`](../../../FAULTS.md) 的 F-002。本包不涉及、也不代替它的证据。

### 3.3 没有别的候选结论

本包不放宽到「shell 路由带来正确率/成本收益」。8 臂消融的正确率差异全部不跨 0（[`../experiments/pwsh-slim-ablation/README.md`](../experiments/pwsh-slim-ablation/README.md)），
A→F 的 token/费用差值已判定为噪声。本包只主张行为/可靠性层。

## 4. 复跑前置（本机）

| 需要 | 本机取值 | 用在哪 |
|---|---|---|
| `flash-sh.exe` | `D:/A_Whats_DSH/dsh-flash-presets/vendor/win32-x64/flash-sh.exe`（`FLASH_SH_TEST_BIN`） | c/d |
| rc.2 宿主 node_modules | `D:/lib/nodejs/node_modules/@deepseek-ai/dsh/node_modules`（`DSH_HOST_NM`） | c/d |
| 真实 DSH 安装 | `dsh` 在 `PATH`（本机 `/d/lib/nodejs/dsh`，0.3.0-rc.2）、`DSH_REAL_NM=D:/lib/nodejs/node_modules` | e |
| bash | Git Bash：`D:/Program Files/Git/bin/bash.exe`（带 `timeout`/`tar`/`mktemp`） | e |
| 归档会话事件 | `D:/lib/dsh-bench-v1.3.1/runs/_logs/<rid>/session`（a 用 696 个 rid、b 用 261 个 rid，逐个确认存在，无缺） | a/b |
| node | v26.14.0（脚本用 `node:zlib` 的 `zstdDecompressSync` 读 `.jsonl.zstd`，需 Node ≥ 22.15） | a/b |

## 5. 文件清单

| 文件 | 作用 |
|---|---|
| `README.md` | 本页验收表 |
| `cases.csv` | 误路由逐案表：**246 行**（= 8 臂 `pwsh` 调用总数，含非 POSIX 行，方便自行复算分母）；列 `arm,task_id,rep,callId,command_head,is_posix,redirected,source_file`；其中 `is_posix=true` **71 行**、`redirected=true` **44 行** |
| `collect_cases.mjs` | 复算 `cases.csv` + 与 `summary.json` 逐臂对账 + 打印插件日志按臂计数（`apply`/`dispatch-hook-register`/`redirect`）；`--check-only` 只对账不写文件；输出确定（按 `arm,task_id,rep,callId` 排序，无时间戳），可重复执行 |
| `recompute_claim_b.mjs` | 复算命题 b（`run_in_background` 误用 1 → 0/561），逐案打印 callId 与宿主报错原文 |
| `double-steer-probe.mjs` | §7.3 第 5 项探针：`bg-job-guard` + `delivery-gate` 同轮各压一条 steer；`steers=2` 表示冲突复现 |
| `reproduce.md` | 6 条可直接粘贴的复跑命令（3 条真机测试 + 2 条数据复算 + 1 条双 steer 探针） |
| `evidence/` | 本次实测的原始 stdout（c/d/e），以及 e 在默认工作目录写法下的失败原文 |
| [`u4-drain/`](u4-drain/README.md) | **另行入库的 U4 真机复现**：`repro-u4-drain.mjs`（从仓库内运行、临时 fixture 走 `os.tmpdir()`）、`evidence-0973152.log` 与边界说明；不属于上方主表的旧数据复算 |

---

## 6. U4 排空语义：另行入库的真机复现

U4（`drainGraceMs`：默认 400、正整数为宽限、0 等待 close、强制截断带显式标记）的证据独立保存在 [`u4-drain/README.md`](u4-drain/README.md)。2026-12-16 在当前 `main@0973152` 上以 `node research/issue-129/verification/u4-drain/repro-u4-drain.mjs` 复跑 exit 0，5 行结果全部断言通过，stdout 原文见 [`evidence-0973152.log`](u4-drain/evidence-0973152.log)。**边界**：调用真实仓库代码与真实 Node 子进程/管道，但 sandbox 与 jobs 为测试桩，不等同于真实 DSH 宿主或 `dsh-sandbox-local` 全链路；详见该目录 README。

---

生成时间：2026-12-16（UTC+08:00）。数据与测试均由本机归档文件复算/复跑，未触发任何模型调用。
