# 我的优化研究全程记录（dsh-flash-presets / issue #129）

> 这份文档只记录**我自己**做了什么：从最初的思路、尝试、推翻、重测，到最终改动与全部测试。
> 按「我做了哪些修改」「我测试了什么」两条主线组织，所有数字都能回溯到原始记录。
>
> **2026-12-16 退役说明**：P1（`lib/pwsh-slim.js` 描述路由改写）与 P2（dispatch 静默重定向，未落地）经 [D×C×M 八臂消融](experiments/pwsh-slim-ablation/README.md) 判定无正确率收益——P1 已从当前代码删除，P2 不采纳。本文**保持原样不改写**：§2.2 的 `lib/pwsh-slim.js` 行、§3.1 的 3 个 P1 测试、§3.3 的 −3.76% / −5.00% 都按历史记录保留；退役归档、恢复步骤与原文件哈希见 [archive/2026-12-16-p1-p2-retirement/](archive/2026-12-16-p1-p2-retirement/README.md)，决策见 [决策记录](../../docs/决策记录-2026-12-16-P1-P2退役与失败记录归档.md)。

---

## 一、我的研究时间线（从头到尾）

| 阶段 | 我做了什么 | 当时的发现 / 结果 |
|---|---|---|
| 1. 起点 | 写了一份根目录 `AGENTS.md` 全局宪法提示词，想用规则约束模型行为 | 约束通用，但和 dsh 的 persona 机制对不上，落不到工具面 |
| 2. tool_use 层去重 | 在 persona 里写 `fl_bash` / `pwsh` 的职责分工，试图消除两者重叠 | 有效但脆弱：模型在工具面困惑时仍会把常规命令发给 `pwsh` |
| 3. persona 四处修改 | 提交 `2661734`：新增 4 个段落 + 4 处规则注记，同步改 `lean-v3` / `balance` 两个 preset 与 `cordis.patch.yml`（即已关闭的 PR #117） | 长程规划、shell 路由、新鲜度、证据纪律写进 persona |
| 4. A/B 双臂测试 | 改版 preset + 外部 `AGENTS.md` vs 原版，做 dsh-bench A/B | 首轮**口径不纯**：混入本机外部网关/MCP 提示词，且未对齐挂载 `fl-bash` |
| 5. 主动关闭早先 issue | 承认第 4 步归因不纯，先关掉，避免带脏数据继续 | 决定把变量拆干净再测 |
| 6. 六臂正交消融 | 把「改 preset」「加 AGENTS.md」「只保留新鲜度」拆成 A/B/C/D/E 五臂，再加机制层 F 臂，共 6 臂 | A 臂在超长工程上本身即 **100 分**；叠 prompt 不涨分，反而推高 Token 与工具报错 |
| 7. 转向机制层 | 放弃继续堆 prompt，改为改工具描述与生命周期：`pwsh-slim` + `bg-job-guard` + `fl_bash run_in_background` | **0 条新增规则 prompt** 下，常规 `pwsh` 误选 36 → 0；Token −3.76%（**2026-12-16 复核为 O08 单题 + 批次噪声，见 §3.3 口径修正**） |

**这条线的核心结论**：问题出在工具面与生命周期，不在提示词。所以最终方案一行 persona 规则都没加。

---

## 二、我做了哪些修改

### 2.1 persona / preset 改动（提交 `2661734`）

新增 **4 个段落**，改动落在这三个文件：`presets/flash-lean-ptc-v3.patch.yml`、`presets/flash-lean-ptc-v3-balance.patch.yml`、`cordis.patch.yml`。

| 新增段落 | 我想解决的问题 | 具体做法 |
|---|---|---|
| `TASK TIER` | 短程有效的「小成本探测」放到长程任务会失控、试错成本过高 | 开局判定 SHORT / LONG；不确定时按 LONG 规划、按 SHORT 执行每个子项；无子代理能力时退化为 SHORT |
| `SHELL ROUTING & RUN_CODE` | `fl_bash` 与 `pwsh` 职责重叠，常规命令误选 | `fl_bash` 接管 build/test/git/脚本；`pwsh` 仅限 Windows 原生（注册表/服务/WMI/COM/.NET）并要求说明理由；禁止 shell 嵌套；禁止在 `run_code` 内用 `import`/`require`/`node:fs`/`child_process` |
| `FRESHNESS` | 0.25 高压缩率下上下文腐烂、移动状态信息丢失 | 静态内容可复用缓存，动态状态必须实时重取；跨会话结论视为未验证假设；交接只带不可变目标与有界摘要，工作区与 git 状态为唯一事实源 |
| `FRONT DOOR / VERIFICATION` | 长程任务缺规划先行与证据纪律 | 前台 agent 退为解释器 + 任务板 + A2A 协调；状态只凭可验证证据标记，worker 自报视为待核 |

另有 **4 处规则注记**：

| 规则 | 我加的注记 |
|---|---|
| 规则 2（Deliberate briefly） | 仅 SHORT tier 适用；LONG tier 先调研与规划再探测 |
| 规则 4（Gate before delivery） | SHORT tier 且无裁判/隐藏测试时，先跑 formatter/linter/type check 再跑程序；lint 干净不等于行为已验证 |
| 规则 8（Context discipline） | 仅折行排版，语义未变 |
| 规则 10（SAFETY） | SHORT tier 不主动派生子代理；LONG tier 不受此限 |

> 规则 4 就是我说的「pre-eval 引入 lint 检查、降低实跑测试时间成本」；
> `TASK TIER` 对应「长程规划先行」，`FRESHNESS` 对应「新鲜度优于缓存效率」。

### 2.2 机制层实现（共 672 行新增，7 个文件）

| 文件 | 改动 | 我做了什么 |
|---|---|---|
| `lib/fl-bash.js` | +311 | `run_in_background` 参数、5 分钟前台红线、`startBackgroundFlashSh`、环形输出缓冲、400ms 管道排空兜底 |
| `plugins/flash-sh/lib/index.js` | +311 | 同上（与 `fl-bash.js` 同步副本） |
| `lib/pwsh-slim.js` | 新增 | 检测到 `fl_bash` 共存时在 `pwsh.description` 前追加路由声明（2026-12-15 修订：原为整段替换描述并移除示例，现改为增量声明、保留宿主安全契约、按沙箱实况标注能力边界）；卸载自动还原 |
| `lib/bg-job-guard.js` | 新增 12.2KB | `agent/pre-step` 缓存友好尾部提醒 + `agent/turn-stopping` 熔断门禁（maxRounds 2） |
| `lib/core.js` | +9 | 挂载 `installPwshSlim` |
| `lib/bundle.js` | +28 | 挂载 `bg-job-guard` |
| `plugins/flash-sh/lib/fl-bash/standby.js` | +13 | 待命池后台支持 |
| `package-checksums.json` | ±32 | 新文件校验和 |

**零宿主源码改动、0 条新增 persona 规则**——这是我一开始就给自己定的边界。

### 2.3 我恢复的 3 次被丢弃提交

开发过程中的 3 次提交被 `git reset` 丢掉，但对象还在本地库里，我从 reflog 把它们恢复了（保留原作者与时间）：

| 原 SHA | 内容 |
|---|---|
| `293407c` | 首批 A/B 结果与图表（vs 旧基线 lean-v3） |
| `0e08e6a` | 口径拉平后的干净结果（stats 472 行重写） |
| `4fd7570` | 抹除本机路由标识后的版本 |

这 3 次记录了「旧基线 → 拉平口径重测 → 脱敏」的演进——最终成绩不是一次跑出来的，是改过口径重测的。

---

## 三、我测试了什么

### 3.1 集成测试：10 项（退役前 13 项）

> **2026-12-16 更新**：P1 退役后本文件共 **10 项**——本分支执行 **7 项全通过 + 3 项 acceptance-gate 跳过**；「13 项 / 34 处断言」是**退役前快照**（含 P1 的 3 项）。下表第 1 组 3 项已归档到 [`archive/2026-12-16-p1-p2-retirement/test/pwsh-slim.test.mjs`](archive/2026-12-16-p1-p2-retirement/test/pwsh-slim.test.mjs)（3/3 可单独运行）。原始记录保持原样。

测试文件 `research/issue-129/test_three_features.mjs`，共 **34 处断言**。我实测过两遍：

```
# 完整开发快照：13/13 全通过
DSH_PRESETS_ROOT=<开发快照> node research/issue-129/test_three_features.mjs
→ ALL 13 INTEGRATION TESTS PASSED!

# 本分支（0.4.1 基线）：10 通过 + 3 跳过
node research/issue-129/test_three_features.mjs
→ ALL 10 INTEGRATION TESTS PASSED!
```

| 组 | 测试项 | 本分支 | 完整快照 |
|---|---|---|---|
| 1. `pwsh-slim` | 共存时前置路由声明（不改宿主原文），dispose 还原 | ✅ | ✅ |
| | 无 `fl_bash` 时不动 `pwsh` | ✅ | ✅ |
| | 尊重 `DSH_FLASH_PRESETS_PWSH_SLIM=0` | ✅ | ✅ |
| 2. `fl_bash` 后台 | 真实 `flash-sh.exe` 完成并流式输出 stdout/stderr、渲染 jobId | ✅ | ✅ |
| | `cancel()` 干净杀掉长跑作业 | ✅ | ✅ |
| | `ctx.jobs` 不可用时明确报错 | ✅ | ✅ |
| | 命中 `StandbyPool`（hits ≥ 1）并干净完成 | ✅ | ✅ |
| | 前台执行行为不变（回归保护） | ✅ | ✅ |
| 3. acceptance-gate | S 任务（≤2 todo）保持静默 | ⏭️ 跳过 | ✅ |
| | L 任务（3+ todo）失败时 steer，通过后静默 | ⏭️ 跳过 | ✅ |
| | `/goal` 或子代理场景、忽略 prose、强制 maxRounds | ⏭️ 跳过 | ✅ |
| 4. `bg-job-guard` | 空闲 0 开销、活跃时缓存友好尾部提醒、压缩后重注、结算后停发 | ✅ | ✅ |
| | Stop 门禁在遗忘活跃作业时 steer（上限 2 轮）、显式 jobId 移交放行 | ✅ | ✅ |

> 第 3 组在本分支跳过，是因为 `lib/acceptance-gate.js` 只存在于后来的开发快照，0.4.1 基线上没有。
> 这组属于 acceptance-gate 特性，不属于这次改动。我选择整组标注「跳过」，没让空 emit 假装通过。

### 3.2 单测与实机

- `plugins/flash-sh/test/unit.mjs` + `test/sandbox.mjs`：**547 项**全部通过；
- `scripts/verify-core.mjs` 全部通过；
- DSH `0.3.0-rc.1` 实机联调：`fl_bash(run_in_background: true)` → `job/registered` → `job_output(wait: true)` 跑通，`pwsh` schema 动态收窄生效。

### 3.3 基准一：dsh-bench Clean29×3（29 题 × 3 遍 = 87 次/臂）

三臂同题、同模型、同档位；权威成绩源是 `runs/results_*.jsonl`。

![Clean29×3 相对 A 臂的成本变化](charts/clean29-relative.png)

![Clean29×3 绝对值](charts/clean29-absolute.png)

| 实验臂 | 正确率（frac≥1.0） | 总 Token | 总费用 | 净耗时 | 单答均值/中位 | 缓存命中率 | 工具报错 | `fl_bash` 调用 | `pwsh` 调用 |
|---|---:|---:|---:|---:|---|---:|---:|---:|---:|
| A 原版 | 83/87（95.4%） | 28,054,770 | ¥12.20 | 9,445 s | 108.6 s / 72.0 s | 96.05% | 20 | 543 | 47（7.97%） |
| F 机制层（本次改动，首跑·无通行证） | 82/87（94.3%） | **26,998,654** | **¥11.59** | **8,814 s** | **101.3 s / 69.9 s** | **96.24%** | 21 | 561 | **14（2.43%）** |
| B 提示词叠加（参考） | 83/87（95.4%） | 31,423,846 | ¥12.29 | 9,674 s | 111.2 s / 69.6 s | 97.12% | 17 | 781 | 25 |

> **口径修正（2026-12-16，原始数字一行未改）**：下表与下面的 F 臂 Delta 里，**Token −3.76% / 费用 −5.00% 不是可引用的性能结论**。
> 补做的混杂控制（[`experiments/cache-compaction/`](experiments/cache-compaction/README.md)，只用本目录公开数据复算、无新模型调用）给出四条反证：
>
> | 检查 | 结果 | 含义 |
> |---|---|---|
> | O08 单题贡献 | A→F 总差 −1.06M 中 O08 占 −2.13M，其余 28 题 **+1.07M**；补跑批次 A→F2 总差 −4.49M 中 O08 占 −4.62M，其余 +0.13M | 差值不是普遍性节省，而是单题行为差异 |
> | 配对 bootstrap（87 对） | 均值 ΔToken 95% CI `[−85,146, +48,630]`，跨 0 | 在 87 对上统计不可区分 |
> | 同配置两批次 | F 首跑（无通行证）vs F 补跑（有通行证）在 clean29 子集差 **−12.70%** | 批次噪声大于被归因的效应 |
> | 命中率与费用 | 原始 −5.00% → 固定 96.05% 命中率后 −4.22%（B 臂反例：+0.74% → +5.91%） | 费用差里约 0.78pp 来自命中率，不是省下来的 |
>
> 所以 §3.3 的 **−3.76% / −5.00% 只能读作“O08 单题 + 批次噪声”**，引用时必须连同这段一起引用。
> 本议题仍成立的收益是机械/行为性的：`pwsh` 常规误选 36 → 0、`run_in_background` 误用 1 → 0，以及
> 0.3.0-rc.2 上补跑的 `real-dsh.sh` 14/14、`sandbox-real.mjs` 53/53。八臂 D×C×M 消融也没有测出正确率收益
> （[`experiments/pwsh-slim-ablation/`](experiments/pwsh-slim-ablation/README.md)）。
**Token 构成**（未缓存输入 / 缓存读 / 输出）：

| 实验臂 | 未缓存输入 | 缓存读 | 输出 | 总计 | 单答总 Token |
|---|---:|---:|---:|---:|---:|
| A 原版 | 1,062,195 | 25,862,656 | 1,129,919 | 28,054,770 | 322,469 |
| F 机制层 | 973,756 | 24,944,512 | 1,080,386 | **26,998,654** | **310,329** |
| B 叠加 | 871,617 | 29,380,992 | 1,171,237 | 31,423,846 | 361,194 |

F 臂相对 A 臂：

- 常规 `pwsh` 误选 **36 → 0**（剩余 14 次全是 Windows 原生 COM/OCR）；
- `run_in_background` 误用 1（报错）→ **0 / 561**；
- 总 Token **−3.76%**、总费用 **−5.00%**、净耗时 **−6.68%**、单答中位耗时 **−2.92%**、输出 −4.42%；
- 缓存命中率 96.05% → **96.24%**，单答总 Token 322,469 → **310,329**；
- 正确率 82/87，比 A 臂低 1 题（那题是长文本阅读单选的随机波动，与 shell 路由无关；
  115 题全量补跑里 10 道稳挂题也集中在 `code-poly-*` 算法题与 `long-lb2-*` 长文本题，见 §3.3.1）。

> 费用口径：按官方高峰公开价（未缓存输入 ¥2/M、缓存命中 ¥0.04/M、输出 ¥8/M）从真实 token 重算，
> 消除时段折扣与渠道差异；单答费用 A ¥0.1402 → F ¥0.1332。

#### 3.3.1 F 臂补跑：115 题 × 3 遍全量复核

上表 F 臂是 **12-14 首跑**的 87 条，那批实验 id 没有 setup 全绿通行证（`unverified=true`）。
为了把这层证据补硬，12-15 又用同一套配置跑了**全量 115 题 × 3 遍 = 345 条**，通行证齐全（`unverified=false`）。

![F 臂补跑逐遍通过率](charts/f-rerun-reps.png)

| 批次 | 记录 | 题数 | 通过（eff_pass） | 通行证 | 起止 |
|---|---:|---:|---:|---|---|
| F 首跑（clean29） | 87 | 29 | 82（94.3%） | ❌ 无 | 12-14 14:04 → 14:35 |
| F 补跑（全量） | 345 | 115 | 298（86.4%） | ✅ 有 | 12-15 07:14 → 10:01 |
| F 补跑（clean29 子集） | 87 | 29 | 81（93.1%） | ✅ 有 | — |

**同题同遍对比**（clean29 的 29 题 × 3 遍，四批次对同一批题）：

![四批次相对 A 臂的通过率差](charts/clean29-four-batches.png)

| 批次 | 通过 | 通过率 | 相对 A | 说明 |
|---|---:|---:|---:|---|
| A 原版 | 83/87 | 95.4% | 基线 | 有通行证 |
| B 改版 preset | 83/87 | 95.4% | ±0.0 pp | 有通行证 |
| F 机制层 首跑 | 82/87 | 94.3% | −1.1 pp | 无通行证 |
| F 机制层 补跑 | 81/87 | 93.1% | −2.3 pp | 有通行证 |

补跑与首跑唯一差别是 1 道题（82 vs 81）。两批配置完全相同、环境 id 相同，
这 1 道题的差异只能来自采样随机性，不是配置差异。所以：
**29 题 × 3 遍这个样本量分辨不出 1~2 个百分点的差别，不能拿它宣称 F 臂「正确率略降」，也不能宣称「持平」。**
能说的只有一句：F 臂在正确率上没有可测量的提升。

**115 题的三遍稳定性**——真正有信息量的不是总通过率，而是有多少题是稳的：

![115 题三遍稳定性分布](charts/f-rerun-stability.png)

115 题里 92 题（80%）三遍全过、10 题（9%）三遍全挂，剩下 13 题（11%）在波动。
10 道稳挂题里 8 道是 `code-poly-*` 算法题（paasio / react / pov / grep / dot-dsl / promises /
food-chain / resistor-color-trio），2 道是 `long-lb2-*` 长文本题。这两类与 shell 路由无关，
属于模型能力边界，不是机制层改动造成的。

### 3.4 基准二：MC Clone v4.2 Track S 六臂消融（73 项任务 + G0/G1/G2 门禁）

4D 总分 = D1 任务达成 35% + D2 门禁与集成 35% + D3 性能与全量 CI 30%。两套基准不跨表混比。

| 实验臂 | 配置 | 4D 总分 | 73 项 | 门禁 | 轮次/步数 | 工具报错 | Token（万） |
|---|---|---:|---|---|---|---:|---:|
| A-original | 纯原版，无 AGENTS.md | **100.00** | 73P/0p/0F | 全 PASS | 30 / 716 | **14** | 11,273 |
| B-modified | 改版 preset + AGENTS.md | 100.00 | 73P/0p/0F | 全 PASS | 16 / 737 | 32 | 10,779 |
| C-preset-only | 只改 preset | 100.00 | 73P/0p/0F | 全 PASS | 21 / 602 | 20 | 8,819 |
| D-agents-only | 只加 AGENTS.md | 100.00 | 73P/0p/0F | 全 PASS | 20 / 762 | 18 | 12,181 |
| E-freshness-only | 只保留 FRESHNESS 段 | 69.14 | 63P/3p/0F | 缺 G2 | 24 / 519 | 19 | 7,753 |
| F-bg-slim | A 臂 persona + 机制层三项 | — | — | — | — | — | — |

![六臂消融 4D 总分](charts/mc-clone-ablation.png)

![六臂消融 Token 与工具报错](charts/mc-clone-cost.png)

> F 臂用的是 **A 臂的 persona**（配置 `patches: [lean-a-original, enable-fl-bash-bg-slim]`），不是 B 臂。
> 这正是「0 条新增规则 prompt」的由来：F 与 A 的 persona 完全一样，唯一变量是新版 `fl-bash` 与 `pwsh-slim`。
>
> 图表由 `charts/make_charts.py` 生成，数据取自上表，数字一一对应，可改数重出。

这组消融告诉我：preset 改动和 AGENTS.md 各自单独都能到 100 分，但叠在一起没多涨分，工具报错还翻倍（14 → 32）。所以继续堆 prompt 没有意义，转机制层是对的。

---

## 四、原始数据在哪

**完整原始数据已随本仓库公开**，在 [`data/`](data/) 下，共 94 个文件 / 3.8 MB：

| 数据 | 位置 |
|---|---|
| Clean29×3 成绩（评分权威源） | `data/clean29/results_{A-original,B-modified,F-bg-slim}_r{0,1,2}.jsonl` |
| F 臂补跑 115 题 × 3 遍 = 345 条 | `data/supplement/results_F-bg-slim_rerun_r{0,1,2}.jsonl` |
| 补跑逐题表与脱敏保真明细 | `data/supplement/f-rerun-per-task.csv`、`fidelity.json` |
| 逐次上游请求 token 明细 | `data/clean29/usage_*.jsonl` |
| 运行中 pending 记录（未判分） | `data/clean29/attempts_*.jsonl` |
| MC Clone 初测 / 六臂消融 / 修复后重测 | `data/mc-clone/mc_clone_{results,ablation_results,retest_fixes}.json` |
| setup 通行证与保真检查 | `data/setup/` |
| 冻结基线 | `data/baselines/A-original-0.4.1-clean29.json` |
| 六臂实验配置 | `data/configs/config.ab-{a..f}.json` |
| 各臂实际生效的 preset 覆盖层 | `data/overlays/*.patch.yml` |
| 门禁记录与题号映射 | `data/runs-meta/_gate.jsonl`、`_map.jsonl` |
| 统计口径输出（`ab_audit.json`）与交接文档 | `data/docs/` |

**脱敏说明**：只替换了标识，未改任何数值。本机网关地址 → `<local-gateway>`；渠道路由前缀 → 去掉；
本机绝对路径 → `<bench-root>`；主机名 → `<host>`；Windows 用户目录 → `C:\Users\<user>`。
四个批次（A / B / F 首跑 / F 补跑）脱敏前后逐项比对：记录数、总 Token、`pass` 条数完全一致，
逐 rep 明细在 `data/supplement/fidelity.json`，详见 [`data/README.md`](data/README.md)。

首轮旧口径归档（`runs_archive_v1_20261213/`，含混跑记录）仍只存于私有归档 `Hsunxl/dsh-issue129-research-archive`。

复现命令（`tools/ab_audit.py` 是本文所有数字的唯一出处，口径写死在脚本里）：

```bash
python research/issue-129/tools/ab_audit.py --src published   # 只用仓库公开数据复核
python research/issue-129/tools/ab_audit.py --src bench       # 用本机原始 bench 复核，结果必须一致
python research/issue-129/charts/make_charts.py               # 重出 Clean29×3 与 MC Clone 图表
python research/issue-129/charts/make_charts_supplement.py    # 重出补跑三图
bash run-clean29-ab.sh                                        # 重跑 F 臂单变量对照
node research/issue-129/analyze_f_vs_a.mjs                     # 复算 A vs F 逐题差异
```

---

## 五、我如实标注的测试边界

1. 第 3 组 acceptance-gate 的 3 项在本分支**未执行**（基线无该文件），完整快照下 13/13 通过。
2. F 臂实测时的 `fl-bash` 与最终归档版差 61 行——「400ms 管道排空兜底」是 F 臂跑完之后才加的，
   只有单测/集成测试覆盖，**没有基准实测成绩**。F 臂实测版已按原始哈希单独归档。
3. F 臂有两个批次，证据等级不同：
   **首跑**（`790ddb06…`，12-14）87 条全部 `unverified=true`，该实验 id 没有 setup 全绿通行证，是显式放行跑的；
   **补跑**（`2a27204d…`，12-15）345 条全部 `unverified=false`，通行证齐全。
   §3.3 表格里那一行 82/87 是首跑；§3.3.1 的 81/87 才是同题同遍、有通行证的口径。
   引用 F 臂成绩时必须注明批次，两批不可混用。
   两批的 `environment_id` 与 A/B 完全相同，评分环节也都执行了。
4. C/D/E 三臂的性能基线 seed / 块数不同，性能数字不可横向比较，只能各自对硬门禁判定。
5. 会话原文（1403 steps / 62 条我的请求）没放进公开分支，完整存在私有归档里。
6. **性能口径已撤回**（2026-12-16）：§3.3 的 Token/费用差值经实验 4 复核为 O08 单题 + 批次噪声（配对 CI 跨 0、同配置两批次差 −12.70%），本文不再把 −3.76% / −5.00% 当作结论。原始数据与历史表格保持原样，只在 §3.3 追加了修正块。

---

## 六、脱敏

公开分支已剔除全部本机网关、代理、渠道路由标识与本地端口；无硬凭据（`sk-*` / `ghp_*` / `gho_*` / `AKIA*`）。

---

## 七、补做的实验（2026-12-15，回应更正评论第三节）

三项承诺实验与新增的 pwsh-slim 三因子消融均已完成，原始脚本、可复跑命令与结果在 [`experiments/`](experiments/)：

| 实验 | 目录 | 关键结论（详见各目录 README 与 results.json） |
|---|---|---|
| 沙箱模式 × PowerShell 语言模式矩阵 | [`experiments/sandbox-matrix/`](experiments/sandbox-matrix/) | 12 探针 × 3 模式，0.3.0-rc.2 复跑一致：read-only 退 ConstrainedLanguage；WMI/CIM 在 read-only 与 workspace-write 都被拒；workspace-write 需宿主 runner 同步 TEMP 才 FullLanguage；**写注册表（HKCU）在两种受限模式也 Access denied**；默认为 pipe 的 `spawnSync` 在受限模式 EPERM |
| 400ms 管道排空宽限分布 | [`experiments/drain-grace/`](experiments/drain-grace/) | 真 `flash-sh.exe` 路径 66 次 `pipeForced=false`/`tailCaptured=false`（根退出即杀树关管，400ms 计时器未触发）；机制层实测尾输出 lag ≈ delay+80~90ms，grace 400 覆盖到 delay≈300ms，delay≥350ms 截断并带 `[output pipes closed after process exit: descendant or inherited handle kept pipe open]` |
| 缓存与压缩混杂控制 | [`experiments/cache-compaction/`](experiments/cache-compaction/) | 四批 693 条 `compaction_events` 全为 0；固定 96.05% 缓存命中率后费用差 A→F1 由 −5.00% 变 −4.22%，B 臂由 +0.74% 变 +5.91%；Token 变化几乎全由 O08 单题贡献（28 题合计反向）——**因此 §3.3 的 −3.76% 不具备性能含义**（见 §3.3 口径修正） |
| pwsh-slim 三因子消融（D×C×M） | [`experiments/pwsh-slim-ablation/`](experiments/pwsh-slim-ablation/) | 8 臂 × clean27 27 题 × 3 遍 + office O06/O08 结构校验 = 696 份作答全 `ok`；clean27 计分 646/648（2 份判分器错误）；基线 78/81（96.3%），各干预臂 71–76/80–81；配对差异均为负、多数 CI 跨 0（amp-001 主 CI 不跨 0 但 task-cluster CI 跨 0、McNemar p=0.070）；D 使 POSIX 命令误投 pwsh 从 23/59→0/17，M 静默重定向 13/13+31/31 成功但无正确率收益，**不建议直接上线** |

实验 1 是单模型、29 题、3 遍的探索性实验（`mistral/deepseek-v4-1-flash-1017`，DSH 0.3.0-rc.2）；统计口径、配对 CI、2 份判分器错误与复现命令见 [`experiments/pwsh-slim-ablation/README.md`](experiments/pwsh-slim-ablation/README.md) 与 `summary.json`。其余三项的 `results.json` 只做了标识脱敏（主机名 → `<host>`、Windows 用户目录 → `C:\Users\<user>`）；每项都可按对应 README 的命令用本机 DSH 0.3.0-rc.2 + 公开数据复算。

## 八、能力层主张的关闭（2026-12-16）

§七 里那轮八臂消融只说明「这次没测出正确率收益」。为了确认到底是「没效应」还是「仪器测不出来」，12-16 又补了两步，结论是**后者，且能力层在这套基准上不可测**，因此能力层主张正式关闭，不再追加实验。

### 8.1 full 套基线扫描（A 臂，113 题 × 1 遍）

- 结果：**97/112 = 86.61%**（1 格判分器错误不可判分），33.4 分钟，20,717,976 tokens，¥11.02。
- 分维度：编程 34/44 · 长注意 29/33 · 办公 27/28 · 知识 7/7。
- **关键是分布**：逐题 p̂ 只有 **97×1.00** 与 **15×0.00**，中间一题都没有。

### 8.2 为什么「太难子集」这条路走不通

1. **没有中间难度池**：p̂ 二模态意味着 `p̂≤0.75` 选出来的其实是「失败过一次的题」；1 遍测量下 p̂=0 的真实通过率 95% 上界约 0.95，等于按噪声选样。
2. **这些题没有 D 的作用通道**：[`experiments/hard-subset/failure-audit.md`](experiments/hard-subset/failure-audit.md) 逐题判定 `tool_surface_attributable` **yes=0 / partial=0 / no=15**；15 题合计 `pwsh` 调用 **0 次**、POSIX 落 pwsh **0 次**——D 的两条路径都要先调 `pwsh`，入口不存在。失败点是 10 道算法实现断言、3 道长文本选择题、1 道 REPORT 格式、1 道 xlsx 大小写。
3. **所以确认实验（810 次 / ≈¥95，或 704 次 / ≈¥82）只会产出「CI 跨 0」**，已驳回不执行。

### 8.3 仪器上限（可复算，写进结论）

| 量 | 值 | 含义 |
|---|---|---|
| 最小可检出效应（n=81，α=.05，power=.8） | **≈8.3 pp** | 小于 8.3pp 的差异在这套样本量下结构性不可见 |
| 96.3% 基线的天花板 | **3.7 pp** | 到 100% 只剩 3.7pp，即使干预完美（81/81 对 78/81，3 对不一致） McNemar 双侧 p≈0.25 |
| 逐题 p̂ 分布 | **97×1.00 / 15×0.00** | 没有中间池，「选更难的题」不可用 |

三者叠在一起：**这套基准（此模型 × clean27/clean29/full）在能力层上不具备分辨率**。再加臂、加大 r 都是在给噪声付钱。

### 8.4 重开条件

只有两条，且都必须换仪器而不是加样本：

1. 换更弱模型，把基线压到 60–75%，然后重跑一遍基线扫描 + 预注册（预注册模板与两比例样本量表已冻结在 [`experiments/hard-subset/preregistration.md`](experiments/hard-subset/preregistration.md)）；
2. 自建 churn-heavy 长任务集（每一步 shell 报错会级联），让 D 的作用通道真实存在。

在此之前，issue #129 对外只主张**行为与可靠性**收益，证据见 [`verification/`](verification/README.md)。