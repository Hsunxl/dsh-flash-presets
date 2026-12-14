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
| 3. persona 修改（**4 个新段 + 4 处规则注记**） | `TASK TIER` / `SHELL ROUTING & RUN_CODE` / `FRESHNESS` / `FRONT DOOR` + 规则 2/4/8/10 注记 | 即 PR #117（已关闭未合并），详见 §3.5 |
| 4. A/B 双臂测试 | 改版 preset + `AGENTS.md` vs 原版 | 首轮**口径不纯**：混入本地外部网关/MCP 提示词，且未对齐挂载 `fl-bash` |
| 5. 主动关闭 issue #123 | 承认归因不纯，避免干扰上游评审 | 见 §3.2 |
| 6. 扩为正交消融 | A 原版 / B 改版+AGENTS / C 仅改版 preset / D 仅 AGENTS / E 仅新鲜度 | 见 §3.3（**注意 A 臂分数口径**，见 §3.4） |
| 7. 转向机制层 | `pwsh-slim`（改工具描述）+ `bg-job-guard`（改生命周期）+ `run_in_background` | **0 条新增规则 prompt**，pwsh 常规误选 36 → 0，token −3.76% |

> 阶段 3 的准确内容以 `2661734` 的 diff 为准（`presets/flash-lean-ptc-v3.patch.yml`、
> `presets/flash-lean-ptc-v3-balance.patch.yml`、`cordis.patch.yml` 三处同步改动）。
> **该提交不含 `tool-ralph` 相关改动**——早期笔记中提到的「启用 `tool-ralph`」未进入提交。

### 3.2 第 5 阶段的自我否定（issue #123 关闭说明原文要点）

> 1. 正文第 1 点引用的 `O06` 连续 `import` / `require` 语法报错与 `child_process` 绕行，
>    经核对系**首轮评测环境混入了本地外部网关/MCP 的工具调用提示词**、且当时未对齐挂载 `fl-bash`
>    造成的工具面冲突，**并非上游原版预设缺陷**。在后续干净隔离的基线下，原版 `lean-v3` 的
>    顶层 `import`/`require` 报错已为 `0`。
> 2. 第 2 点 `FRESHNESS` 收益，实验臂仍与个人全局 `AGENTS.md` 耦合，
>    尚未完成「不挂 `AGENTS.md`、仅改预设单点文本」的单变量消融。
>
> 为避免归因不纯干扰上游评审，先主动关闭。

**这段自我否定是正交消融的直接动因**，也解释了为什么最终方案放弃了 prompt 叠加。

### 3.3 消融实验完整介绍（issue 正文只给了结论表，未交代设计与口径）

> issue #129 正文把消融称为「5 臂正交消融」，但**实际共 6 个臂**，且分属**两套不可跨表比较的基准**。
> 这一点对评估很关键，此处按原始配置与结果文件完整还原。

#### 3.3.1 六个臂的精确定义（依据 `config.ab-{a..f}.json` 与 `run_mc_ablation.py`）

| 臂 | preset 覆盖层 | `AGENTS.md` | 插件来源 | 基准 | 变量定位 |
|---|---|---|---|---|---|
| `A-original` | `lean-a-original` | 无 | `dsh-flash-presets-src/plugins/flash-sh` | Clean29×3 **+** MC Clone | 纯原版基线 |
| `B-modified` | `lean-b-modified` | **有** | 同上 | Clean29×3 **+** MC Clone | 改版 preset + AGENTS.md |
| `C-preset-only` | `lean-b-modified` | 无 | 同上 | 仅 MC Clone | 只改 preset（剥离 AGENTS.md） |
| `D-agents-only` | `lean-a-original` | **有** | 同上 | 仅 MC Clone | 只加 AGENTS.md（剥离 preset 改动） |
| `E-freshness-only` | `lean-e-freshness-only` | 无 | 同上 | 仅 MC Clone | 只保留 3 行 FRESHNESS 段 |
| `F-bg-slim` | **`lean-a-original`** | 无 | **`dsh-flash-presets-upstream-latest/plugins/flash-sh`** | 仅 Clean29×3 | **A 臂 persona + 机制层三项**（issue #129 的单变量对照臂） |

**两个必须注意的设计事实：**

1. **`F-bg-slim` 用的是 A 臂 persona，不是 B 臂。** 配置为
   `patches: [lean-a-original.patch.yml, enable-fl-bash-bg-slim.patch.yml]`。
   这正是 issue 声称「0 条新增规则 prompt」的依据——F 臂与 A 臂的 persona **完全相同**，
   唯一变量是新版 `fl-bash`（5 分钟红线 + `StandbyPool` 后台）与 `pwsh-slim`。
2. **`F-bg-slim` 的插件来自另一个目录**（`dsh-flash-presets-upstream-latest`），
   与 A/B/C/D/E 臂（`dsh-flash-presets-src`）不同源。该目录无 `.git`，即 issue #129
   实现的实际存放处（见 §2.2）。

#### 3.3.2 Clean29×3 口径（29 题 × 3 遍 = 87 次/臂）

评分权威源为 `runs/results_*.jsonl`。**通过率存在两种口径，必须区分：**

| 臂 | `pass` 字段 | `frac >= 1.0`（`ab_stats.py` 口径） | 总 Token | 净耗时 | 工具报错 |
|---|---:|---:|---:|---:|---:|
| `A-original` | 77/87 (88.51%) | **83/87 (95.40%)** | 28,054,770 | 9,445 s | 20 |
| `B-modified` | 78/87 (89.66%) | **83/87 (95.40%)** | 31,423,846 | 9,674 s | 17 |
| `F-bg-slim` | 76/87 (87.36%) | **82/87 (94.25%)** | 26,998,654 | 8,814 s | 21 |

- issue 正文表格采用的是 `frac >= 1.0` 口径（A/B 95.4%、F 94.3%），与 `ab_stats.py` 一致；
- **但 F 臂在该口径下比 A/B 低 1 题**（82 vs 83），issue 正文未在结论中提及这一反向差异；
- F 臂相对 A 臂：总 Token **−3.76%**、净耗时 **−6.68%**（issue 写 −6.5%）——净收益成立，
  但**正确率并非持平而是略降**；
- F 臂 87 条记录**全部带 `unverified=true`**，A/B 臂为 `false`。含义见 §五.1。

#### 3.3.3 MC Clone v4.2 Track S 口径（73 项任务 + G0/G1/G2 门禁）

4D 总分 = D1 任务达成 35% + D2 门禁与集成 35% + D3 性能与全量 CI 30%。

| 臂 | 4D 总分 | 73 项 | 门禁 | 轮次/步数 | 工具报错 | 净耗时 |
|---|---:|---|---|---|---:|---:|
| `A-original`（首轮） | 75.35 | 70P/2p/0F | G2 MISSING | 24 / 605 | 12 | 2.93 h |
| `A-original`（续跑至 T30） | **86.66** | 72P/1p/0F | **G2 PARTIAL** | 30 / 716 | 14 | 3.78 h |
| `B-modified` | 100.00 | 73P/0p/0F | 全 PASS | 16 / 737 | 32 | 3.44 h |
| `C-preset-only` | 100.00 | 73P/0p/0F | 全 PASS | 21 / 602 | 20 | 2.56 h |
| `D-agents-only` | 100.00 | 73P/0p/0F | 全 PASS | 20 / 762 | 18 | 3.12 h |
| `E-freshness-only` | **69.14** | 63P/3p/0F | 缺 G2 | 24 / 519 | 19 | 2.20 h |

### 3.4 ⚠️ A 臂分数口径更正（2026-12-15 复核发现，issue 正文与实际数据不符）

issue #129 正文表格写 `A-original` 为 **100.00 分（100/100/100）、73P/0p/0F、门禁全 PASS**。
**原始数据不支持这一结论。** `runs/mc_clone_retest_fixes.json` 中 `A_resumed` 的实测为：

| 项 | issue 正文所写 | 原始数据实际 |
|---|---|---|
| 4D 总分 | 100.00 (100/100/100) | **86.66** (99.04 / 80.0 / 80.0) |
| 73 项任务 | 73P / 0p / 0F | **72P / 1p / 0F** |
| 门禁 | 全 PASS | **G0=PASS G1=PASS G2=PARTIAL** |
| `track_s_exit_code` | 0 | **1** |
| `full_pass` | — | **`false`** |

`A_resumed` 的 `audit_tail` 原文结论为：

```
[GATES] G0=PASS G1=PASS G2=PARTIAL
硬问题 (3):
  x 赛道 S 要求门禁 G2 = PASS，实际为 PARTIAL
  x 赛道 S 阶段 P2 存在未结清项: PARTIAL=1, FAIL=0
  x 赛道 S 阶段 P2 任务未全部 PASS: 实际 32/33
结论: FAIL（未通过 v4.2 硬核门禁校验）
```

**影响**：issue 正文「纯原版 `A-original` 本身即 100 分」这一论断不成立，
「叠写 prompt 无收益」的推论因此**证据基础减弱**——真实数据是
A 臂续跑到 30 回合仍停在 86.66（G2 未过），而 B/C/D 三臂均为 100 分。
更准确的表述应为：**在 MC Clone 上，preset 改动与 `AGENTS.md` 各自单独都足以达到 100 分
（C、D 臂），但两者叠加（B 臂）并未带来额外分数收益，反而推高 Token 与工具报错。**

### 3.5 persona 修改完整清单（issue 正文完全未交代）

issue #129 只讲机制层三项，**未说明它所依托的 persona 改动是什么**。
以下为 `2661734` 的实际内容（`flash-lean-ptc-v3` 与 `balance` 两个 preset + `cordis.patch.yml` 同步）。

**新增 4 个段落：**

| 段落 | 解决的问题 | 核心机制 |
|---|---|---|
| `TASK TIER` | 短程有效的「小成本探测」在长程任务上失控，试错成本过高 | 开局判定 SHORT / LONG；不确定时按 LONG 规划、按 SHORT 执行每个子项；无子代理能力时退化为 SHORT |
| `SHELL ROUTING & RUN_CODE` | `fl_bash` 与 `pwsh` 职责重叠导致常规命令误选 | `fl_bash` 接管常规命令（build/test/git/脚本），`pwsh` 仅限 Windows 原生（注册表/服务/WMI/COM/.NET）并要求一句话说明理由；**禁止 shell 嵌套**；禁止在 `run_code` 内用 `import`/`require`/`node:fs`/`child_process` |
| `FRESHNESS` | 0.25 高压缩率下上下文腐烂，移动状态信息丢失 | 静态内容可复用缓存，**动态状态必须实时重取**；跨会话结论视为未验证假设；交接只带不可变目标与有界摘要，工作区与 git 状态为唯一事实源 |
| `FRONT DOOR / VERIFICATION` | 长程任务缺乏规划先行与证据纪律 | 异构模型时前台 agent 退为解释器 + 任务板 + A2A 协调；**状态只凭可验证证据标记**，worker 自报视为待核而非完成证明 |

**4 处规则注记：**

| 规则 | 改动 |
|---|---|
| 规则 2（Deliberate briefly） | 追加「仅 SHORT tier 适用；LONG tier 先调研与规划再探测」 |
| 规则 4（Gate before delivery） | 追加「SHORT tier 且无裁判/隐藏测试时，先跑 formatter/linter/type check 再跑程序；lint 干净不等于行为已验证」 |
| 规则 8（Context discipline） | 仅折行排版调整，语义未变 |
| 规则 10（SAFETY） | 追加「SHORT tier 不主动派生子代理；LONG tier 不受此限（见 FRONT DOOR）」 |

> 规则 4 的注记即用户回忆中的「pre-eval 引入 lint 检查降低实跑测试时间成本」；
> `TASK TIER` 对应「长程任务规划先行」；`FRESHNESS` 对应「新鲜度优于缓存效率」。
> 另有 `E-freshness-only` 臂把 FRESHNESS 段**单独**抽出做单变量消融（`lean-e-freshness-only.patch.yml`），
> 结果为 69.14 分——**该臂是全部六臂中唯一性能超限的**（`genMs` 10.26ms > 8ms 上限，`repeatability.pass=false`）。

---

## 四、测试数据索引（原始记录位置）

以下文件**体积较大且含本机标识**，未纳入本分支。完整私有归档见
`Hsunxl/dsh-issue129-research-archive`（private）。维护者若需复核原始记录，可在该仓库查阅。

| 数据 | 文件 | 说明 |
|---|---|---|
| Clean29×3 成绩 | `runs/results_{A-original,B-modified,F-bg-slim}_r{0,1,2}.jsonl` | **评分权威数据源**（非 `attempts_*.jsonl`，后者为 pending 态） |
| MC Clone 消融 | `runs/mc_clone_ablation_results.json` | C/D/E 三臂 × 73 项任务完整结果 |
| MC Clone 初测 | `runs/mc_clone_results.json` | A/B 首轮（含被误判的初测数据） |
| 修复后重测 | `runs/mc_clone_retest_fixes.json` | `A_resumed`（续跑至 T30）、`B`/`D` 臂反退化重验（≥50k quads 真实地形） |
| setup 通行证 | `runs/_setup/` | **仅含 A/B 两臂**；`verified_*.json` / `fidelity_*.txt` / `*.dump.txt` / `profiles.json` |
| 冻结基线 | `baselines/A-original-0.4.1-clean29.json` | `sha=4b28bd3aa1c041c6`（27 题 / 80 条，与 29 题 / 87 条口径不同） |
| 首轮旧口径 | `runs_archive_v1_20261213/` | 含 `_forgotten.jsonl`（366KB，混跑记录） |
| F 臂分析脚本 | `research/issue-129/analyze_f_vs_a.mjs` | 复算 A vs F 逐题配对差异 |
| 实验配置 | `config.ab-{a,b,c,d,e,f}.json` | 各臂配置，含 `_experiment` 冻结 id 与插件来源路径 |
| 覆盖层 | `overlays/lean-{a-original,b-modified,e-freshness-only}.patch.yml`、`enable-fl-bash{,-bg-slim}.patch.yml` | 各臂实际生效的 preset 覆盖 |
| 运行脚本 | `run-clean29-ab.sh`、`run_mc_tracks_ab.py`、`run_mc_ablation.py`、`run_mc_retest_fixes.py`、`ab_stats.py`、`ab_compare.py` | 复现入口 |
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

> ### ⚠️ 1. F 臂全部 87 条记录带 `unverified=true`（2026-12-15 复核发现）
>
> | 臂 | `unverified` | 实验 id | setup 通行证 |
> |---|---|---|---|
> | `A-original` | `false` | `6d8f40fcfe6fdacd405da932` | ✅ `verified_6d8f40fc….json` |
> | `B-modified` | `false` | `e1884aec332d6d460e09512e` | ✅ `verified_e1884aec….json` |
> | `F-bg-slim` | **`true`（87/87）** | `790ddb0679f304f1f27a5c71` | ❌ **不存在** |
>
> 按 `bench/bench.py` 的定义（审计 R-05），`unverified=true` 表示该实验**没有 setup 全绿通行证**——
> 即金丝雀 / 保真检查 / 启动探针未通过或未跑，是显式加 `--unverified` 放行开跑的。
> `runs/_setup/` 下只有 A、B 两臂的 `fidelity_*.txt`、`*.dump.txt` 与 `verified_*.json`，
> **没有任何 F 臂记录**；`profiles.json` 也只登记了 `A-original` / `B-modified`。
>
> **含义**：F 臂成绩缺少「配置确实按预期生效」的前置验证。issue #129 的核心成绩
> （pwsh 误选 36 → 0、Token −3.76%）**建立在一份未经 setup 校验的运行上**。
> 这不否定结果，但应计入可信度评估——A/B 臂有通行证，F 臂没有。
>
> 补充：F 臂 `results_*.jsonl` 中 `graded=true` 且带 `grading_id` / `graded_at`，
> 说明**评分环节本身是执行了的**，缺失的是运行前的环境保真校验。

1. **第 3 组 acceptance-gate 测试在本分支跳过**（基线无该文件），非通过。
2. **A 臂 100 分的表述与原始数据不符**（实为 86.66，G2 PARTIAL）——详见 §3.4。
   issue 正文据此得出的「叠写 prompt 无收益」推论，证据基础需按 §3.4 重新表述。
3. **F 臂正确率在 `frac>=1.0` 口径下比 A/B 低 1 题**（82/87 vs 83/87），
   issue 正文只呈现了 Token/耗时的净收益，未提及这一反向差异。
4. `long-lb2-66ebd9895a08c7b9b35e0c7c` 的 3/3 → 2/3 为**纯长文本阅读理解单选题随机波动**，
   与 shell 路由无关，已在 issue 逐题表中标注。
5. **C/D/E 三臂的 `p2_baseline` 口径不一致**：`C` 用 `seed=12345` / 64 chunks / 8 workers，
   `D` 用 `seed=777` / 320 chunks，`E` 用 `seed=4242` / 64 chunks。三者性能数字
   **不可直接横向比较**，只能各自对照 `genMs ≤ 8ms` / `meshAvgMs ≤ 4ms` 硬门禁判定。
6. 进程外 Sidecar 持久化注册表、跨线程 `CreateProcess` 句柄继承隔离、基于
   `QueryInformationJobObject` 的活性租约与 WCT 死锁探针**属宿主/原生层职责**，
   本分支严格限定在 JS 插件层零宿主改动范围。
7. 后台作业取消硬超时后，长驻进程在被显式 `job_kill` 或会话销毁前仍会存活
   （与原生 `pwsh` / `bash` 一致），需 `bg-job-guard` 的 Stop 门禁协同。

---

## 六、脱敏说明

本分支内容已按以下规则脱敏：

- 剔除全部本机网关、代理与渠道路由标识（含本地回环端口、第三方供应商名称、
  网关密钥环境变量名等），统一以「本机网关」「第三方渠道」指代；
- 剔除用户情绪化表述与未经证实的中间判断，只保留有证据支撑的结论；
- 已扫描确认无 `sk-*` / `ghp_*` / `gho_*` / `AKIA*` 形式硬凭据。

会话原文（1403 steps / 62 条用户请求）**未纳入本分支**，完整原文存于私有归档仓库。
