# #129 收敛决定（2026-12-16）

> 本文件是 **#129 收敛与现行保留口径的唯一权威**。旧提案原文已归档在 [`archive/2026-12-16-proposal-convergence/`](archive/2026-12-16-proposal-convergence/README.md)，未删除。
>
> **先读这里（现行口径，对账基线 main @0973152 / 上游 cd0f698）**：
> - **#129 自研提案原定只保留两项：U3 接线、U4 排空语义**。这是“#129 自研保留范围”，**不是整个 fork 相对上游 cd0f698 的完整改动清单**。
> - **当前 main 实际保留的真实范围**：
>   1. **#129 自研保留（已落地）**：U3、U4。
>   2. **fork 既有增强 / 安全修复（非 #129 自研，当前仍在）**：`bg-job-guard`（其中仍含 U6a pre-step 提醒，以及 U6b turn-stopping 门禁）、`fl-bash` 后台工具面（`run_in_background` / 5 分钟前台红线 / 沙箱与待命池后台路径）、`delivery-gate`、`tool-concurrency`、`fs-lock`、`package-integrity`、`row-overrides`、`compaction-config`，以及两预设里新增的 persona 文本。
>   3. **上游既有（不计 fork 自研）**：待命池 `fl-bash/standby.js`、同步与校验和（旧称 P7a）、两预设/别名/计划模式/`prompt-cache`/`fl-bash` 主干等。
>   4. **已退役 / 不采纳**：P1 `pwsh-slim` 已从当前代码删除（仅归档）；P2 静默重定向从未落地。
> - **旧编号 P1–P7 仅用于归档/历史报告引用，不再作为当前待办**；U6a/U6b 的“复用官方 / 合入上游”只是收敛计划，当前代码并未执行，**`bg-job-guard` 现状仍在，是否退役或迁移需所有者决定**。逐项证据与状态见 §7。

## 1. 保留项

### U3：`run_in_background` 接线

- 目标：`fl_bash` 的后台作业接 `ctx.jobs`，输出源不再自建环形缓冲。
- 必须照抄上游 `@deepseek-ai/dsh-tool-bash/src/background.ts` 的契约：
  - `processSources(() => proc)`：按 `observed.stdout/stderr.readFrom(offset)` 生成 pull source；
  - `ringDelta(chunks)`：前台停止等待时按 stdout 顺序、stderr 汇总段渲染；
  - 作业结算走 `JobOutcome` 词表（`completed` / `killed` / `failed`）。
- 删除：`JobStreamBuffer`、`BG_STREAM_CAP_BYTES = 256 * 1024`，以及对应的自研偏移/UTF-8 截断逻辑。
- 验收：`run_in_background` → `job_output` 的 offset/lossy 与上游一致；取消、结算、stderr 分段、尾输出不丢。

### U4：退出后排空 grace

- 目标：把硬编码 400 ms 改成显式配置 `drainGraceMs`，行为对齐 Go `Cmd.WaitDelay` 的“可配置等待窗口 + 超时标记”。
- 语义：
  - 默认 `400`，保留当前兼容行为；
  - `0` = 不设上限，等待 `close`（文档明确标注可能挂起）；
  - 正整数 = 根进程退出后等待该毫秒数，仍未 `close` 则销毁管道并以显式标记结算；
  - 标记保持显式，并附上实际 grace：
    - 前台：`output pipes closed after process exit (descendant or inherited handle kept pipe open; drainGraceMs=N)`；
    - 后台：`[output pipes closed after process exit: descendant or inherited handle kept pipe open; drainGraceMs=N]`。
- 验收：默认 400 行为不变；`0` 不启动计时器；自定义值生效；孤儿持管触发标记且不静默丢尾。

## 2. 非保留项

> 下表是收敛时的**处置决定**，不代表当前代码已经完成对应删除/迁移；各项现状（已实现 / 仍在 / 未执行 / UNVERIFIED）见 §6 与 §7。

| 项 | 处置 | 落点 |
|---|---|---|
| P5 待命池 / P7a 同步与校验和 | 删除出提案 | 上游 `cd0f698` 已有，不作为 fork 成果。 |
| U1 pwsh 描述 | 仅 fork 内记录（FR-001） | 删路由/示例整段改写；WMI/CIM 受限模式不可用的说明只记在 `docs/问题记录.md`，不向上游提交。 |
| U2 规则层 | 保留文本、瘦身 | 机制上游已有；只留行为上不同的规则，删重复。 |
| U6a pre-step 提醒 | 复用官方 | `repeat-tool-reminder`；删自研同构提醒。 |
| U6b Stop 门禁 | 仅 fork 内记录候选（FR-003） | 补 `stop_hook_active` 连续上限与 `background_tasks` 仍只是候选设计，记录在 `docs/问题记录.md`；不向上游提交。 |
| P2 `tools/execute` 静默重定向 | 放弃 | 与审计不变量冲突。 |
| dsh-context 的 P1/P3/P6 | 不删 | 观测层重叠、执行层零重叠；留在独立评估/上游议题。 |

## 3. 与旧成果的关系

- 旧 5 命题版把 U3/U4 捆在 P1 里；本决定只拆出这两项，不否定旧实验数据。
- 旧 P1/P2/P3/P4/P5 的原文、实验数据、图表、原始 JSONL **全部保留**；归档目录只做批注，不搬运数据。
- 旧编号与新编号不是一一对应；引用时必须写“归档文件 + 旧编号”。

## 4. 实施顺序

1. 文档收敛（本文件 + 归档批注）。
2. U4：`drainGraceMs` 配置与两条路径（前台 `runFlashSh`、后台 `startBackgroundFlashSh`）的计时器。
3. U3：输出源改用上游 `processSources` / `ringDelta` 契约；删自研缓冲。
4. 回归：单测 + `npm run verify`；真机 `host.mjs`、`sandbox-real.mjs`；U3 另跑 `job_output` 集成。

## 5. 未决

- U3 运行时的 `observed` 适配层是否直接依赖 `@deepseek-ai/dsh-subprocess-local/output`，还是用上游 `ShellProcess`；在实现前需定一个不扩大 peer 依赖的接法。
- U4 的 `0` 仅作为显式逃生口；默认仍 400，避免默认行为变差。

## 6. 实施状态（2026-12-16 记录）

> 本节只记录 U3/U4 的实现与当时（2026-12-16）的验证记录，**不是本次对账的新鲜验证**，也不表示 U1/U2/U6a/U6b 已收口；当前代码对账见 §7。

| 项 | 状态 | 证据 |
|---|---|---|
| U3 输出泵 | **已实现** | 新增 `plugins/flash-sh/lib/fl-bash/output.js`（`OutputCollector` / `processSources` / `ringDelta`）；`plugins/flash-sh/lib/index.js` 删除 `JobStreamBuffer`，后台作业改走 `jobs.start({ output: processSources(...) })`；`lib/fl-bash.js` 与 `lib/fl-bash/output.js` 为同步产物。 |
| U3 回归 | **运行通过** | `node research/issue-129/test_three_features.mjs`：10/10，含 `run_in_background` 完成/取消/stderr/待命池、`job_output` offset/lossy；`node plugins/flash-sh/test/unit.mjs` 含新增 8 条 `OutputCollector` / `processSources` / `ringDelta` 断言。 |
| U4 配置 | **已实现** | `drainGraceMs` 进配置 schema（`natural().min(0)`）、`FIELD_TYPES` 的 `grace` 校验、`resolveConfig` 非法值复位 400；前台 `runFlashSh` 与后台 `startBackgroundFlashSh` 均传递并归一。 |
| U4 回归 | **运行通过（真机复现）** | `npm run verify` 全绿；`host.mjs` 全绿。另用真实 Windows 子进程复现孤儿持管：后台 `startBackgroundFlashSh` 路径在 `drainGraceMs=150/400` 时根退出后 177/420 ms 强制收尾，`detail` 含显式标记与 `drainGraceMs=N`，根 stdout 保留、延迟尾输出截断；`drainGraceMs=0` 等 937 ms 到 close 且抓到 922 ms 的尾输出、无强制标记。前台 `runFlashSh` 路径 `drainGraceMs=150` 的 `error` 含强制标记且未抓到 800 ms 尾输出；`0` 等 966 ms 抓到 600 ms 尾输出。首轮原始记录：`D:/E1/repro-u4-drain.mjs`（exit=0，5 行 ROW）与 `D:/E1/repro-u4-drain.log`；入库可复跑版本与本轮日志见 [u4-drain](verification/u4-drain/README.md)。 |
| 整体静态门禁 | **运行通过** | `npm run verify` 全绿；`node scripts/sync-fl-bash.mjs --check` 通过；`package-checksums.json` 已随新增 `output.js` 更新。 |

改动文件：`plugins/flash-sh/lib/index.js`、`plugins/flash-sh/lib/fl-bash/standby.js`、`plugins/flash-sh/lib/fl-bash/output.js`（新增）、`plugins/flash-sh/test/unit.mjs`、`scripts/sync-fl-bash.mjs`、`package-checksums.json`，以及同步产物 `lib/fl-bash.js`、`lib/fl-bash/standby.js`、`lib/fl-bash/output.js`（新增）。

## 7. 当前 main 代码对账（现行口径；基线 `0973152`，上游 `cd0f698`）

> 口径：本节状态来自**当前仓库文件与 `git diff cd0f698..HEAD` 的静态核对（OBSERVED）**。除 U4 已在本轮以当前 main 代码完成真机复跑（见 §7.1 与 [u4-drain 证据](verification/u4-drain/README.md)）外，其余标注“历史记录”的测试结果仍是 §6/归档里已有的运行记录，本次文档对账**未重跑**，按 **UNVERIFIED（本次未验证）** 处理，不冒充新结论。

### 7.1 保留范围总表

| 项目 | 当前代码现状 | 归类 | 证据 / 验证等级 |
|---|---|---|---|
| U3 后台输出接线 | 已实现，仍在：`plugins/flash-sh/lib/index.js`（同步副本 `lib/fl-bash.js`）导入并导出 `OutputCollector`/`processSources`/`ringDelta`，后台作业 `jobs.start({ output: processSources(...) })`；`plugins/flash-sh/lib/fl-bash/output.js`（同步 `lib/fl-bash/output.js`）提供三符号的本地副本（对齐上游语义，不引入 spill）；旧 `JobStreamBuffer` / `BG_STREAM_CAP_BYTES` 已无，保留每流 256 KiB 窗口上限 `BG_STREAM_MAX_BYTES` | #129 自研保留（fork 相对上游新增） | OBSERVED（本次读 `output.js`/`index.js` 并 grep）；历史运行记录见 §6（本次未重跑 → UNVERIFIED） |
| U4 排空 grace | 已实现，仍在：`drainGraceMs` 进入配置 schema（natural min 0）、`FIELD_TYPES` 校验、`resolveConfig` 非法值复位 400；前台 `runFlashSh` 与后台 `startBackgroundFlashSh` 均使用，默认 400、`0` 只等 close；强制排空标记带 `drainGraceMs=N` 与实际 grace | #129 自研保留（fork 相对上游新增） | OBSERVED（读 `index.js`/`standby.js` 并 grep，26 处引用）+ **VERIFIED（2026-12-16 本轮真机复跑，代码基线 main @0973152）**：`node research/issue-129/verification/u4-drain/repro-u4-drain.mjs` exit 0、5/5 用例断言通过，脚本与 stdout 已入库，见 [u4-drain](verification/u4-drain/README.md)；沙箱桩边界见该 README |
| `fl-bash` 后台工具面 | 当前在：`run_in_background` 参数、结果 schema `oneOf`（前台/后台）、5 分钟前台红线描述、沙箱与待命池的后台启动路径；历史实现里的自研环形缓冲与硬编码 400ms 已分别由 U3/U4 取代 | fork 既有增强（#129 实现批次的工具面；非上游 cd0f698；非独立 U 项） | OBSERVED（`git diff cd0f698..HEAD -- plugins/flash-sh/lib/index.js`、`lib/fl-bash.js`） |
| `bg-job-guard`：U6a pre-step 提醒 | 当前仍在且默认挂载：`lib/bg-job-guard.js` 在 `agent/pre-step` 追加缓存友好的 `<system-reminder>`（仅活跃作业集合变化/压缩后/新回合，无活跃作业 0 字节）；`lib/bundle.js` 默认 `bgJobGuard` 开启（`enabled !== false`），可经配置或 `DSH_BG_JOB_GUARD=0` 关闭 | fork 既有增强 / 安全修复（非 #129 U3/U4；不在上游 cd0f698） | OBSERVED（本次读 `lib/bg-job-guard.js:214-247`、`lib/bundle.js:17,135,148`）。收敛计划原意是删自研、复用官方 `repeat-tool-reminder`，**该计划未在当前代码执行**；现状仍在，是否退役/迁移需所有者决定 |
| `bg-job-guard`：U6b Stop 门禁 | 当前仍在且默认挂载：`agent/turn-stopping` 在仍有活跃后台作业且最终回复未点名全部 jobId 时 `agent.steer`，每回合最多 `maxRounds=2`（可配 0–5），计划/只读会话与子会话豁免 | fork 既有增强 / 安全修复（非 #129 U3/U4；不在上游 cd0f698） | OBSERVED（本次读 `lib/bg-job-guard.js:249-288`）。收敛计划原意是补连续上限后合入上游 `hooks-claude-code`，**当前仓库未见该迁移落地**；现状仍在，是否退役/迁移需所有者决定 |
| 其它 fork 既有安全/鲁棒性修复 | 当前仍在（均相对 cd0f698 有差异，上游只有基础实现）：`delivery-gate` spawn 失败只有 ENOENT 算跳过，EACCES/EPERM/ENOEXEC 等按失败；`tool-concurrency` 为无 id agent 用稳定 WeakMap key、销毁时撤销自己的并发标记；`fs-lock` 仅在持有 PID 已退出/不可解析且过期时回收陈旧锁，不抢占活持有者；`package-integrity` 追加校验 `legacy-preset-map.json`/`compat-exceptions.json`/`locale/**/*.json`/`vendor/**/*.exe|*.sha256`；`row-overrides` 让用户显式新行配置优先于旧行与默认值；`compaction-config` 在 128k 窗口下 `retainTokens ≥ thresholdRatio×131072` 时只读告警 | fork 既有增强 / 安全修复（非 #129 自研；非上游 cd0f698） | OBSERVED（`git diff cd0f698..HEAD` 逐文件核对；对应单测/签字见 `docs/决策记录-2026-12-16-待确认5项.md`，属历史记录，本次未重跑） |
| 预设 persona 文本（TASK TIER / SHELL ROUTING & RUN_CODE / FRESHNESS / FRONT DOOR 及规则注记） | 当前仍在两个 `presets/*.patch.yml` 与合成物 `cordis.patch.yml` 中（相对 cd0f698 为新增）；对应收敛项 U2“保留文本、瘦身去重”未见瘦身落地 | fork 既有文本增强（非 #129 U3/U4；非上游 cd0f698） | OBSERVED（本次 `git diff cd0f698..HEAD -- presets/` 与 grep）。是否按 U2 瘦身/退役需所有者决定 |
| 待命池 `fl-bash/standby.js`（旧 P5 (+13)） | 上游 cd0f698 已有 `standby.js`（StandbyPool 等）；当前 fork 对该文件的增量只有 U4 的 `DRAIN_GRACE_MS`/drain timer 等 | **上游既有**，不计 fork 自研；旧 P5(+13) 不再是当前 fork 保留项 | OBSERVED（`git ls-tree cd0f698` 有该文件；`git diff cd0f698..HEAD -- lib/fl-bash/standby.js` 仅 U4 相关行） |
| 同步与校验和（旧 P7a） | 上游 cd0f698 已有 `scripts/sync-checksums.mjs` 等；fork 仅在 `lib/package-integrity.js` 上追加校验范围（见上） | **上游既有**，不计 fork 自研 | OBSERVED（`git ls-tree cd0f698` 有 `scripts/sync-checksums.mjs`；diff 中无 `scripts/sync-checksums.mjs`） |
| P1 `pwsh-slim` / P2 静默重定向 | P1 当前代码不存在：`lib/pwsh-slim.js` 仅存于归档目录，`lib/core.js`/`lib/bundle.js` 不再加载；P2 从未落地（仅实验插件/归档文档） | 已退役 / 不采纳 | OBSERVED（本次文件查找仅命中 `research/issue-129/archive/2026-12-16-p1-p2-retirement/lib/pwsh-slim.js`；grep 当前 `lib/` 无 `pwsh-slim` 接线） |

### 7.2 收敛条目实施状态（U1–U6）

| 条目 | 收敛决定 | 当前代码 / 证据状态 |
|---|---|---|
| U1 `pwsh` 描述 | 删路由/示例整段改写；WMI/CIM 受限模式不可用仅在 fork 内记录（FR-001） | 当前 fork 的 `pwsh-slim.js` 已删除，故当前代码无描述改写（OBSERVED）；按所有者约束不向上游提交，仅见 `docs/问题记录.md` FR-001 |
| U2 规则层 | 保留文本、瘦身去重 | 两预设仍含四段增补与注记原文，未见瘦身 diff（OBSERVED）；“瘦身”未完成/待所有者决定 |
| U3 `run_in_background` 接线 | 保留（fork 自研两项之一） | 已实现且当前在（OBSERVED）；历史回归见 §6（本次未重跑 → UNVERIFIED） |
| U4 退出后排空 grace | 保留（fork 自研两项之一） | 已实现且当前在（OBSERVED）；历史真机记录见 §6，本轮已在 main @0973152 新鲜复跑通过并入库，见 [u4-drain](verification/u4-drain/README.md)（VERIFIED）；沙箱为桩的边界不变 |
| U6a pre-step 提醒 | 删除自研、复用官方 `repeat-tool-reminder` | **未执行**：当前仍由默认挂载的 `bg-job-guard` 在 `agent/pre-step` 实现（OBSERVED）；是否退役/迁移由所有者决定 |
| U6b Stop 门禁 | 补上限后原拟合入上游 `hooks-claude-code` | **未在本仓库落地、未向上游提交**：当前仍由默认挂载的 `bg-job-guard` 在 `agent/turn-stopping` 实现（OBSERVED）；仅 fork 内记录候选 FR-003；是否退役/迁移由所有者决定 |

### 7.3 旧 P 编号与现行口径的关系（仅归档引用，不再作为待办）

- 仓库历史文档存在**不可混用的两套 P 编号**，另有 `dsh-context` 自己的 P1/P3/P6（属另一项目/议题，不是本仓库保留项）：
  - **旧 5 命题版**（[`archive/2026-12-16-proposal-convergence/2026-12-15-five-propositions.md`](archive/2026-12-16-proposal-convergence/2026-12-15-five-propositions.md)）：P1 后台机制 → 拆出 **U3 + U4**；P2 `pwsh-slim` → **U1**；P3 `bg-job-guard` → **U6a + U6b**；P4 预设文本 → **U2**；P5 是另仓的宿主侧进程托管，与本轮“P5 待命池”不是同一项。
  - **P1/P2 退役决策表与旧 README**中的批次编号：P1 = `pwsh-slim`（已退役）；P2 = dispatch 静默重定向（从未落地）；P5 (+13) = 待命池（上游 cd0f698 已有）；P7a = 同步与校验和（上游 cd0f698 已有）；P3/P4/P6 只是当时的实现批次标签（对应代码现状见 §7.1），**不强行一一映射到 U 编号**。
- 因此，“当前代码保留 P3/P4/P5(+13)/P6”的旧表述不再使用；现行表述一律用 §7.1 的三分类（#129 自研保留 / fork 既有增强·安全修复 / 上游既有）+ 已退役·不采纳。旧编号只可用于引用归档文件并同时注明“归档文件 + 旧编号”。
- 对账后仍待所有者决策的事项：`bg-job-guard`（含 U6a/U6b）是保留、退役还是迁移；U2 是否执行瘦身；`fl-bash` 后台工具面/其它既有安全修复是否继续随 fork 保留。按所有者约束，不向上游提交任何 issue/PR/评论或推送。
