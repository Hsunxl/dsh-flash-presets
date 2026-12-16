# dsh-flash-presets · 我的研究分支

> 基于 [LarryE135/dsh-flash-presets](https://github.com/LarryE135/dsh-flash-presets) 的研究 fork（研究基线 `0.4.1`，现跟踪上游 `0.4.2`）。当前版本：v0.4.2（跟踪上游正式版；研究基线为 0.4.1） · 计划模式 `plan-mode v1`（1.0.0） · 要求 DSH `>=0.2.1-rc.5`。
> 这个分支记录我对 **Windows 下 shell 路由与长程任务生命周期** 的完整优化实验：改了什么、测了什么、数据在哪。
>
> 上游原版文档见 **[`upstream/README.md`](upstream/README.md)**；我的完整研究历程见 **[`research/issue-129/README.md`](research/issue-129/README.md)**。

---

## 一句话结论

问题不在提示词，在**工具面与生命周期**。所以在 **0 条新增 persona 规则** 的前提下：

- 常规 `pwsh` 误选 **36 → 0**
- 总 Token **−3.76%**、净耗时 **−6.5%**、费用 **−5.04%** —— **仅历史数字，口径已于 2026-12-16 撤回**（复核为 O08 单题 + 批次噪声，配对 CI 跨 0），不能当性能结论引用；修正见 [`research/issue-129/README.md`](research/issue-129/README.md) §3.3
- 正确率保持 82/87（与基线 83/87 差 1 题，属长文本单选题随机波动）；后续补做的 D×C×M 八臂消融同样未测出正确率收益（[`experiments/pwsh-slim-ablation`](research/issue-129/experiments/pwsh-slim-ablation/README.md)）

---

## 一、我改了什么

### 1.1 机制层实现（672 行新增，零宿主源码改动）

> **口径说明（2026-12-16，现行对账）**：672 行 / 7 文件是**含 P1 的历史统计**。P1（`lib/pwsh-slim.js` 及其 `core`/`bundle` 接线）已因无正确率收益退役并从当前代码删除，实现、接线 diff 与恢复步骤见 [`research/issue-129/archive/2026-12-16-p1-p2-retirement/`](research/issue-129/archive/2026-12-16-p1-p2-retirement/README.md)。历史数字保持原样不改写。
>
> **当前 main 的保留范围**（唯一权威与逐项证据见 [`research/issue-129/CONVERGENCE-2026-12-16.md`](research/issue-129/CONVERGENCE-2026-12-16.md) §7）：
> - **#129 自研保留**：**U3** 后台输出接线（`fl-bash/output.js` 的 `OutputCollector`/`processSources`/`ringDelta`，接入 `ctx.jobs`）与 **U4** `drainGraceMs` 排空宽限（默认 400，0 不设上限）。
> - **fork 既有增强 / 安全修复（非 #129 自研，当前仍在）**：`bg-job-guard`（含 pre-step 提醒 U6a + turn-stopping 门禁 U6b，默认挂载）、`fl-bash` 后台工具面与 5 分钟前台红线、`delivery-gate` / `tool-concurrency` / `fs-lock` / `package-integrity` / `row-overrides` / `compaction-config` 加固、两预设的 persona 文本增补。
> - **上游既有（不计 fork 自研）**：待命池 `fl-bash/standby.js`、同步与校验和（旧 P7a）、两预设 / 别名 / 计划模式 / `prompt-cache` / `fl-bash` 主干等。
> - **已退役 / 不采纳**：P1 `pwsh-slim` 已删除（仅归档）；P2 静默重定向从未落地。
> - **旧编号 P1–P7 仅用于历史归档引用，不再作为当前待办**；U6a/U6b 的“复用官方 / 合入上游”未在当前代码执行，`bg-job-guard` 现状仍在，是否退役需所有者决定。

| 文件 | 改动 | 做了什么 |
|---|---|---|
| `lib/fl-bash.js` · `plugins/flash-sh/lib/index.js` | +311（历史统计） | 历史实现：`run_in_background` 对接 `ctx.jobs`、5 分钟前台红线、环形输出缓冲、400ms 管道排空兜底；当前 U3/U4 已把输出源换成 `OutputCollector`/`processSources`，排空改为可配置 `drainGraceMs`（见上） |
| `lib/pwsh-slim.js` | **已退役（2026-12-16 删除）** | 历史实现：检测到 `fl_bash` 共存时在 `pwsh.description` 前追加路由声明（宿主原文与安全/沙箱契约不改），卸载自动还原。八臂消融未测出正确率收益（D 只把误路由 23/59 压到 0/17）；全文、接线与恢复步骤留档于[归档目录](research/issue-129/archive/2026-12-16-p1-p2-retirement/README.md) |
| `lib/bg-job-guard.js` | 新增 12.2KB（历史统计） | `agent/pre-step` 缓存友好尾部提醒（U6a 仍在此实现）+ `agent/turn-stopping` 熔断门禁（U6b 仍在此实现，maxRounds 2）；当前默认挂载，是否退役需所有者决定 |
| `lib/core.js` · `lib/bundle.js` | +9 / +28 | 历史统计（含 P1 接线）：挂载 `tool-concurrency` 与 `pwsh-slim`；P1 删除后接线见归档 |
| `plugins/flash-sh/lib/fl-bash/standby.js` | +13（历史统计） | 待命池后台支持；待命池当前已在上游 `cd0f698` 中，fork 对该文件的当前增量为 U4 `drainGraceMs`（不再把 P5(+13) 列为 fork 保留项） |

### 1.2 persona 四处修改（提交 `2661734`，即已关闭的 PR #117）

从根目录 `AGENTS.md` 宪法提示词起步，发现规则落不到工具面，于是固化进 persona：

| 段落 | 解决的问题 |
|---|---|
| `TASK TIER` | 短程有效的「小成本探测」在长程任务上失控 → 开局判 SHORT/LONG，不确定时按 LONG 规划、按 SHORT 执行 |
| `SHELL ROUTING & RUN_CODE` | `fl_bash` 与 `pwsh` 职责重叠 → `fl_bash` 管常规命令，`pwsh` 仅限 Windows 原生并要求说明理由 |
| `FRESHNESS` | 0.25 高压缩下上下文腐烂 → 动态状态实时重取，跨会话结论视为未验证假设 |
| `FRONT DOOR / VERIFICATION` | 长程缺规划与证据纪律 → 状态只凭可验证证据标记，worker 自报视为待核 |

外加规则 2/4/8/10 注记（规则 4 = SHORT tier 先跑 lint 再跑程序，lint 干净不等于行为已验证）。

> 这轮尝试的结论是：**收益不足**。所以最终方案放弃堆 prompt，转向下面的机制层。

---

## 二、我测了什么

### 2.1 基准一：dsh-bench Clean29×3（29 题 × 3 遍 = 87 次/臂）

![Clean29×3 三臂核心指标](research/issue-129/charts/clean29-relative.png)

![Clean29×3 绝对值](research/issue-129/charts/clean29-absolute.png)

| 实验臂 | 正确率 | 总 Token | 总费用 | 单答中位耗时 | `pwsh` 常规误选 |
|---|---:|---:|---:|---:|---:|
| A 原版 | 83/87（95.4%） | 28,054,770 | ¥12.20 | 72.0 s | 36 |
| **F 本次改动** | 82/87（94.3%） | **26,998,654** | **¥11.59** | **69.9 s** | **0** |
| B 提示词叠加（参考） | 83/87（95.4%） | 31,423,846 | ¥12.29 | 69.6 s | — |

F 相对 A：总 Token **−3.76%**、总费用 **−5.00%**、净耗时 **−6.68%**、单答中位耗时 **−2.92%**。
费用按官方高峰价（未缓存输入 ¥2/M、缓存命中 ¥0.04/M、输出 ¥8/M）从真实 token 重算，消除时段与渠道干扰。

> **口径已撤回（2026-12-16，原始数字保留）**：上面这组差值经补齐的混杂控制复核为「O08 单题 + 批次噪声」——
> 配对均值 ΔToken 95% CI 跨 0、同配置两批次相差 −12.70%、固定缓存命中率后费用差由 −5.00% 收紧到 −4.22%。
> **它只能作为历史数字，不能再当作「性能收益」引用**；修正与反证见 [`research/issue-129/README.md`](research/issue-129/README.md) §3.3 与 [`cache-compaction`](research/issue-129/experiments/cache-compaction/README.md)。

**Token 构成明细**：

| 实验臂 | 未缓存输入 | 缓存命中 | 输出 | 总计 | 缓存命中率 | 单答均值 / 中位 |
|---|---:|---:|---:|---:|---:|---|
| A 原版 | 1,062,195 | 25,862,656 | 1,129,919 | 28,054,770 | 96.05% | 108.6 s / 72.0 s |
| **F 本次** | 973,756 | 24,944,512 | 1,080,386 | **26,998,654** | **96.24%** | **101.3 s / 69.9 s** |
| B 叠加 | 871,617 | 29,380,992 | 1,171,237 | 31,423,846 | 97.12% | 111.2 s / 69.6 s |

### 2.2 基准二：MC Clone v4.2 Track S 六臂消融（73 项任务 + G0/G1/G2 门禁）

![六臂消融 4D 总分](research/issue-129/charts/mc-clone-ablation.png)

![六臂消融 Token 与工具报错](research/issue-129/charts/mc-clone-cost.png)

| 实验臂 | 配置 | 4D 总分 | 73 项 | 工具报错 |
|---|---|---:|---|---:|
| A-original | 纯原版，无 AGENTS.md | **100.00** | 73P/0p/0F | **14** |
| B-modified | 改版 preset + AGENTS.md | 100.00 | 73P/0p/0F | 32 |
| C-preset-only | 只改 preset | 100.00 | 73P/0p/0F | 20 |
| D-agents-only | 只加 AGENTS.md | 100.00 | 73P/0p/0F | 18 |
| E-freshness-only | 只保留 FRESHNESS 段 | 69.14 | 63P/3p/0F | 19 |
| F-bg-slim | A 臂 persona + 机制层三项 | 两套基准不跨表 | — | — |

**关键读数**：preset 改动和 `AGENTS.md` 各自单独都能到 100 分（C、D 臂），但叠加（B 臂）没多涨分，工具报错反而从 14 翻到 32。这就是我放弃 prompt 路线的直接证据。

### 2.3 集成测试 10 项 + 单测 547 项

- `research/issue-129/test_three_features.mjs`：文件现共 **10 项**；本分支执行 **7 项全部通过 + 3 项跳过**（`acceptance-gate` 属另一特性，基线缺 `lib/acceptance-gate.js`，如实标注「未执行 ≠ 通过」）。
  **13 项 / 34 处断言是 P1 退役前的快照口径**；P1 的 3 项已归档为 `research/issue-129/archive/2026-12-16-p1-p2-retirement/test/pwsh-slim.test.mjs`（3/3 可单独运行）
- `plugins/flash-sh/test/unit.mjs` + `test/sandbox.mjs`：**547 项**全通过
- DSH `0.3.0-rc.1` 实机：`run_in_background` → `job/registered` → `job_output(wait:true)` 跑通

---

## 三、完整研究历程

从宪法提示词 → tool_use 去重 → persona 四处修改 → A/B 双臂 → 关闭口径不纯的早先 issue → 六臂正交消融 → 机制层，每一步的动机、结果与踩到的坑，都记在：

**→ [`research/issue-129/README.md`](research/issue-129/README.md)**

里面还有：测试项逐条清单、原始数据文件索引、复现命令、以及我如实标注的测试边界（哪项没实测、哪项只有单测覆盖）。

---

## 四、安装

```console
# 从本 fork 的 GitHub 标签安装
dsh plugin --profile web add github:Hsunxl/dsh-flash-presets#v0.4.2

# 或按版本号安装（npm 上架后）
dsh plugin --profile web add dsh-flash-presets@0.4.2
```

要求 DSH `>=0.2.1-rc.5`，Windows x64 会自动启用 `fl-bash`。

---

## 五、上游原版文档

原作者 `0.4.2` 的完整说明（插件卡构成、全部组件详解、运行时开关、升级指南、排查手册）已原样保留在：

**→ [`upstream/README.md`](upstream/README.md)** · [`upstream/README.en.md`](upstream/README.en.md)

上游自 `0.1.7` 起改为「插件行补丁层」的预设机制，更早的 `<0.1.7` 目录式布局已于 `0.2.6` 移除；两代机制的差异见 [`upstream/README.md`](upstream/README.md) 的安装与升级章节。

上游项目：[LarryE135/dsh-flash-presets](https://github.com/LarryE135/dsh-flash-presets) · 许可证见 [LICENSE](LICENSE) / [NOTICE](NOTICE)
