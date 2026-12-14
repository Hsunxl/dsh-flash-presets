# issue #129 研究历程与证据索引

> 本分支 `research/issue-129-history` 为 [issue #129](https://github.com/LarryE135/dsh-flash-presets/issues/129)
> 的**研究过程补全**。上游 issue 正文只呈现了最终成绩，缺少修改背景、方法探索过程、
> 测试项清单、测试文件位置与原始数据索引；本分支把这些补齐，便于维护者评估。
>
> **本分支不修改 `main`，不改变任何上游文件语义。** 唯一的行为改动是 issue #129 描述的三项插件层改动，
> 全部以**独立提交**呈现，可按 `CONTRIBUTING.md` 拆分合入。

---

## 一、为什么需要这个分支

issue #129 提交时，fork 仓库 `main` 上只有 2 次自有提交：

| SHA | 内容 |
|---|---|
| `2661734` | `feat(presets): add TASK TIER, SHELL ROUTING & RUN_CODE, FRESHNESS, FRONT DOOR on 0.4.1` |
| `f13484d` | `docs: add A/B benchmark results and charts vs upstream 0.4.1` |

但 issue #129 描述的三项改动（`fl_bash run_in_background` / `pwsh-slim` / `bg-job-guard`）
**其实现代码与测试从未进入任何 git 仓库**，只存在于本地文件系统的开发快照中。
因此维护者即使去看 fork 仓库，也找不到可审阅的代码、测试与数据。本分支修复这一缺口。

---

## 二、本分支的提交构成

### 2.1 恢复的 3 个被 `reset` 丢弃的悬空提交

原开发仓库的 reflog 保留了 2026-12-12 ~ 12-13 的完整操作记录。以下 3 个提交在
「抹除 provider 路由标识」后被 `git reset` 丢弃，对象仍在库中，此处按原顺序恢复
（保留原始作者与提交时间，`cherry-pick -x` 标注来源）：

| 原 SHA | 提交信息 | 意义 |
|---|---|---|
| `293407c` | `docs: add fork A/B benchmark results and charts vs upstream lean-v3` | 首批 A/B 结果（vs 旧基线 `lean-v3`） |
| `0e08e6a` | `docs: update A/B benchmark to clean 0.4.1 + fl-bash + MC Clone Track S results` | 口径拉平后的干净结果，`fork-ab-stats.json` 472 行重写 |
| `4fd7570` | `docs: redact provider route identifiers from A/B benchmark docs and charts` | 脱敏收尾 |

另有 `83199eb`（`On main: tmp-check`，presets 早期版本，stash 遗留）**未恢复**——
它是 `2661734` 的中间态，恢复会与主线重复，仅在此登记。

**方法学意义**：这 3 个提交记录了「旧基线 → 拉平口径重测 → 脱敏」的演进，是判断
成绩可信度的关键——它证明最终成绩不是一次跑出来的，而是经过口径修正的。

### 2.2 issue #129 实现代码（672 行新增）

| 文件 | 改动 | 说明 |
|---|---|---|
| `lib/fl-bash.js` | +311 | `run_in_background` 参数、5 分钟前台红线、`startBackgroundFlashSh`、环形输出缓冲、400ms 管道排空兜底 |
| `plugins/flash-sh/lib/index.js` | +311 | 同上（`fl-bash.js` 为其同步副本） |
| `lib/pwsh-slim.js` | 新增 9.8KB | 检测 `fl_bash` 共存时动态收窄 `pwsh.description`，移除 `ls` / `git status` 示例 |
| `lib/bg-job-guard.js` | 新增 12.2KB | `agent/pre-step` 缓存友好尾部提醒 + `agent/turn-stopping` 熔断门禁 |
| `lib/core.js` | +9 | 挂载 `installPwshSlim` |
| `lib/bundle.js` | +28 | 挂载 `bg-job-guard` |
| `plugins/flash-sh/lib/fl-bash/standby.js` | +13 | 待命池后台支持 |
| `package-checksums.json` | ±32 | 新文件校验和 |

### 2.3 测试文件（**这是上游 issue 缺失最严重的一项**）

issue 正文声称「新增集成测试 13/13 通过」，但 `plugins/flash-sh/test/*.mjs` 中
**grep 不到任何** `run_in_background` / `bg-job-guard` / `pwsh-slim` 字样。
测试实际以临时脚本形式存在于 agent 会话工作区，从未入库。

现归档为 `research/issue-129/test_three_features.mjs`，**34 处断言**，
并已改为仓库内自包含（相对路径，可用 `DSH_PRESETS_ROOT` 覆盖）。

**实测结果（本机复现，2026-12-15）**：

```
# 对完整开发快照（13/13 全通过）
DSH_PRESETS_ROOT=/path/to/dev-snapshot node research/issue-129/test_three_features.mjs
→ ALL 13 INTEGRATION TESTS PASSED!

# 对本分支（0.4.1 基线，10 通过 + 3 跳过）
node research/issue-129/test_three_features.mjs
→ ALL 10 INTEGRATION TESTS PASSED!
```

| 组 | 测试项 | 本分支 | 完整快照 |
|---|---|---|---|
| 1. pwsh-slim | 共存时收窄描述与参数示例，dispose 还原 | ✅ | ✅ |
| | 无 `fl_bash` 时不动 `pwsh` | ✅ | ✅ |
| | 尊重 `DSH_FLASH_PRESETS_PWSH_SLIM=0` | ✅ | ✅ |
| 2. fl_bash 后台 | 真实 `flash-sh.exe` 完成并流式输出 stdout/stderr、渲染 jobId | ✅ | ✅ |
| | `cancel()` 干净杀掉长跑作业 | ✅ | ✅ |
| | `ctx.jobs` 不可用时明确报错 | ✅ | ✅ |
| | 命中 `StandbyPool`（hits ≥ 1）并干净完成 | ✅ | ✅ |
| | 前台执行行为不变（回归保护） | ✅ | ✅ |
| 3. acceptance-gate | S 任务（≤2 todo）保持静默 | ⏭️ 跳过 | ✅ |
| | L 任务（3+ todo）在失败时 steer，通过后静默 | ⏭️ 跳过 | ✅ |
| | `/goal` 或子代理场景、忽略 prose、强制 maxRounds | ⏭️ 跳过 | ✅ |
| 4. bg-job-guard | 空闲 0 开销、活跃时缓存友好尾部提醒、压缩后重注、结算后停发 | ✅ | ✅ |
| | Stop 门禁在遗忘活跃作业时 steer（上限 2 轮）、显式 jobId 移交放行 | ✅ | ✅ |

> **第 3 组为何在本分支跳过**：`lib/acceptance-gate.js` 只存在于 0.4.1 之后的开发快照，
> 本分支基线上没有该文件。该组断言属于 acceptance-gate 特性，**不属于 issue #129 的三项改动**。
> 归档时选择「整组跳过并如实标注」，而非让 emit 空转后假通过——**未执行 ≠ 通过**。

---

## 三、方法探索过程（为什么最终选择「机制层」而非「堆 prompt」）

这是 issue 正文没有交代、但对评估最关键的一段。

### 3.1 演进路径

| 阶段 | 做法 | 结果 |
|---|---|---|
| 1. 起点 | 根目录 `AGENTS.md` 全局宪法提示词 | 通用约束，但与 dsh 的 persona 机制关系不清 |
| 2. tool_use 层去重 | 在 persona 里写 `fl_bash` / `pwsh` 职责分工 | 有效但脆弱：模型在工具面困惑时仍会误选 |
| 3. persona 三处修改 | `SHELL ROUTING` / `FRESHNESS` / `FRONT DOOR` + 规则 2/4/8 注记 + 启用 `tool-ralph` | 即 PR #117（已关闭未合并） |
| 4. A/B 双臂测试 | 改版 preset + `AGENTS.md` vs 原版 | 首轮**口径不纯**：混入本地外部网关/MCP 提示词，且未对齐挂载 `fl-bash` |
| 5. 主动关闭 issue #123 | 承认归因不纯，避免干扰上游评审 | 见下 |
| 6. 扩为五臂正交消融 | A 原版 / B 改版+AGENTS / C 仅改版 preset / D 仅 AGENTS / E 仅新鲜度 | **B 臂 token +11.98%、工具报错 32 vs 14**；E 臂仅 69.14 分 |
| 7. 转向机制层 | `pwsh-slim`（改工具描述）+ `bg-job-guard`（改生命周期）+ `run_in_background` | **0 条新增规则 prompt**，pwsh 常规误选 36 → 0，token −3.76% |

### 3.2 第 5 阶段的自我否定（issue #123 关闭说明原文要点）

> 1. 正文第 1 点引用的 `O06` 连续 `import` / `require` 语法报错与 `child_process` 绕行，
>    经核对系**首轮评测环境混入了本地外部网关/MCP 的工具调用提示词**、且当时未对齐挂载 `fl-bash`
>    造成的工具面冲突，**并非上游原版预设缺陷**。在后续干净隔离的基线下，原版 `lean-v3` 的
>    顶层 `import`/`require` 报错已为 `0`。
> 2. 第 2 点 `FRESHNESS` 收益，实验臂仍与个人全局 `AGENTS.md` 耦合，
>    尚未完成「不挂 `AGENTS.md`、仅改预设单点文本」的单变量消融。
>
> 为避免归因不纯干扰上游评审，先主动关闭。

**这段自我否定是五臂消融的直接动因**，也解释了为什么最终方案放弃了 prompt 叠加。

### 3.3 五臂消融给出的工程结论

- 纯原版 `A-original` 在 73 项超长任务上本身即 **100 分**，工具报错全 5 臂最少（14 次）；
- 叠写重规则 prompt（`B-modified`）虽压低轮次，但在 Clean29×3 上**推高总 Token +11.98%**，
  在长项目上**工具报错翻倍（32 vs 14）**；
- `E-freshness-only`（仅新鲜度条款）**仅 69.14 分**，性能超限、`G2` 门禁缺失；
- 纯工具面机制改进（`F-bg-slim`）在 **0 条新增 prompt** 下实现全面净收益。

→ 结论：**问题出在工具面与生命周期，不在提示词**。这是 issue #129 坚持机制层方案的全部依据。

---

## 四、测试数据索引（原始记录位置）

以下文件**体积较大且含本机标识**，未纳入本分支。完整私有归档见
`Hsunxl/dsh-issue129-research-archive`（private）。维护者若需复核原始记录，可在该仓库查阅。

| 数据 | 文件 | 说明 |
|---|---|---|
| Clean29×3 成绩 | `runs/results_{A-original,B-modified,F-bg-slim}_r{0,1,2}.jsonl` | **评分权威数据源**（非 `attempts_*.jsonl`，后者为 pending 态） |
| 五臂消融 | `runs/mc_clone_ablation_results.json` | 5 臂 × 73 项任务完整结果 |
| 五臂初测 | `runs/mc_clone_results.json` | 含被误判的初测数据 |
| 修复后重测 | `runs/mc_clone_retest_fixes.json` | `B`/`D` 臂反退化重验（≥50k quads 真实地形） |
| 冻结基线 | `baselines/A-original-0.4.1-clean29.json` | `sha=4b28bd3aa1c041c6` |
| 首轮旧口径 | `runs_archive_v1_20261213/` | 含 `_forgotten.jsonl`（366KB，混跑记录） |
| F 臂分析脚本 | `research/issue-129/analyze_f_vs_a.mjs` | 复算 A vs F 逐题配对差异 |
| 实验配置 | `config.ab-{a,b,c,d,e,f}.json` | 各臂配置，含 `_experiment` 冻结 id |
| 覆盖层 | `overlays/lean-{a-original,b-modified,e-freshness-only}.patch.yml`、`enable-fl-bash-bg-slim.patch.yml` | 各臂实际生效的 preset 覆盖 |
| 运行脚本 | `run-clean29-ab.sh`、`run_mc_tracks_ab.py`、`ab_stats.py`、`ab_compare.py` | 复现入口 |
| 交接文档 | `HANDOVER.md`、`docs/实测数据.md`、`docs/office失败分析.md` | 实验定义、关键事实、失败归因 |

### 复现命令

```bash
# 重出统计与图表（无需重跑）
cd <bench-root> && python ab_stats.py

# 重跑 F 臂单变量对照
DSH_PRESETS_ROOT=<本仓库> bash run-clean29-ab.sh

# 复算 A vs F 逐题配对差异
node research/issue-129/analyze_f_vs_a.mjs
```

---

## 五、已知边界与未验证项（如实标注）

> ### ⚠️ 0. 测试版本与归档版本存在差异（2026-12-15 复核发现）
>
> F 臂（`F-bg-slim`）**实际测试时的 fl-bash 版本，与本分支归档的最终版本不是同一份代码**。
>
> | 项 | F 臂实测版 | 本分支归档最终版 |
> |---|---|---|
> | `fl-bash` sha256 | `6548033229255d03…` | `71cea2d0531fadcf…` |
> | 5 分钟前台红线 | ✅ 有 | ✅ 有 |
> | `pwsh-slim.js` sha256 | `c445a959…` | `c445a959…`（**完全一致**） |
> | `bg-job-guard.js` | ✅ 有 | ✅ 有 |
> | **400ms 管道排空兜底**（`exitDrainTimer`，防 Orca #49059 管道 EOF 挂死） | ❌ **不存在** | ✅ 有（5 处引用） |
>
> 差异共 **61 行**，全部集中在 `child.on("exit")` 管道排空兜底逻辑。
>
> **含义**：issue #129 正文第二节第 1 点列出的「进程退出后管道排空兜底」**未经 F 臂实测覆盖**——
> 它是在 F 臂跑完（2026-12-14 14:02）之后才加入实现的。F 臂成绩可支撑的是
> 「5 分钟前台红线 + `pwsh-slim` + 后台作业接入 `ctx.jobs`」三项，
> **管道排空兜底目前只有单测/集成测试覆盖，无基准实测成绩**。
>
> F 臂实测版本已单独归档于私有仓库 `as-tested-f-arm/`（保留原始哈希），
> 未纳入本分支以避免与最终实现混淆。

1. **第 3 组 acceptance-gate 测试在本分支跳过**（基线无该文件），非通过。
2. **issue 正文表格中「长程任务上限更高」属存疑判断**：五臂数据里 `A-original` 与 `B-modified`
   均为 100 分，差异体现在轮次（30 vs 16）与工具报错（14 vs 32），而非分数上限。
3. `long-lb2-66ebd9895a08c7b9b35e0c7c` 的 3/3 → 2/3 为**纯长文本阅读理解单选题随机波动**，
   与 shell 路由无关，已在 issue 逐题表中标注。
4. 进程外 Sidecar 持久化注册表、跨线程 `CreateProcess` 句柄继承隔离、基于
   `QueryInformationJobObject` 的活性租约与 WCT 死锁探针**属宿主/原生层职责**，
   本分支严格限定在 JS 插件层零宿主改动范围。
5. 后台作业取消硬超时后，长驻进程在被显式 `job_kill` 或会话销毁前仍会存活
   （与原生 `pwsh` / `bash` 一致），需 `bg-job-guard` 的 Stop 门禁协同。

---

## 六、脱敏说明

本分支内容已按以下规则脱敏：

- 剔除全部本机网关、代理与渠道路由标识（含本地回环端口、第三方供应商名称、
  网关密钥环境变量名等），统一以「本机网关」「第三方渠道」指代；
- 剔除用户情绪化表述与未经证实的中间判断，只保留有证据支撑的结论；
- 已扫描确认无 `sk-*` / `ghp_*` / `gho_*` / `AKIA*` 形式硬凭据。

会话原文（1403 steps / 62 条用户请求）**未纳入本分支**，完整原文存于私有归档仓库。
