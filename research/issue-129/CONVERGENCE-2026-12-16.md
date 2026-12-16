# #129 收敛决定（2026-12-16）

> 本文件是**收敛后的唯一口径**。旧提案原文已归档在 [`archive/2026-12-16-proposal-convergence/`](archive/2026-12-16-proposal-convergence/README.md)，未删除。
> fork 只保留两项自研：**U3 接线**、**U4 排空语义**；其余按“复用 / 合入上游 / 删除”处理。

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

| 项 | 处置 | 落点 |
|---|---|---|
| P5 待命池 / P7a 同步与校验和 | 删除出提案 | 上游 `cd0f698` 已有，不作为 fork 成果。 |
| U1 pwsh 描述 | 只提上游一句 | 删路由/示例整段改写；只提 WMI/CIM 在受限模式不可用（0x80041003，仅 danger-full-access）。 |
| U2 规则层 | 保留文本、瘦身 | 机制上游已有；只留行为上不同的规则，删重复。 |
| U6a pre-step 提醒 | 复用官方 | `repeat-tool-reminder`；删自研同构提醒。 |
| U6b Stop 门禁 | 合入上游 | 补 `stop_hook_active` 连续上限与 `background_tasks`，提交上游 `hooks-claude-code`。 |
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

## 6. 实施状态（2026-12-16）

| 项 | 状态 | 证据 |
|---|---|---|
| U3 输出泵 | **已实现** | 新增 `plugins/flash-sh/lib/fl-bash/output.js`（`OutputCollector` / `processSources` / `ringDelta`）；`plugins/flash-sh/lib/index.js` 删除 `JobStreamBuffer`，后台作业改走 `jobs.start({ output: processSources(...) })`；`lib/fl-bash.js` 与 `lib/fl-bash/output.js` 为同步产物。 |
| U3 回归 | **运行通过** | `node research/issue-129/test_three_features.mjs`：10/10，含 `run_in_background` 完成/取消/stderr/待命池、`job_output` offset/lossy；`node plugins/flash-sh/test/unit.mjs` 含新增 8 条 `OutputCollector` / `processSources` / `ringDelta` 断言。 |
| U4 配置 | **已实现** | `drainGraceMs` 进配置 schema（`natural().min(0)`）、`FIELD_TYPES` 的 `grace` 校验、`resolveConfig` 非法值复位 400；前台 `runFlashSh` 与后台 `startBackgroundFlashSh` 均传递并归一。 |
| U4 回归 | **运行通过（真机复现）** | `npm run verify` 全绿；`host.mjs` 全绿。另用真实 Windows 子进程复现孤儿持管：后台 `startBackgroundFlashSh` 路径在 `drainGraceMs=150/400` 时根退出后 177/420 ms 强制收尾，`detail` 含显式标记与 `drainGraceMs=N`，根 stdout 保留、延迟尾输出截断；`drainGraceMs=0` 等 937 ms 到 close 且抓到 922 ms 的尾输出、无强制标记。前台 `runFlashSh` 路径 `drainGraceMs=150` 的 `error` 含强制标记且未抓到 800 ms 尾输出；`0` 等 966 ms 抓到 600 ms 尾输出。证据：`D:/E1/repro-u4-drain.mjs`（exit=0，5 行 ROW）与 `D:/E1/repro-u4-drain.log`。 |
| 整体静态门禁 | **运行通过** | `npm run verify` 全绿；`node scripts/sync-fl-bash.mjs --check` 通过；`package-checksums.json` 已随新增 `output.js` 更新。 |

改动文件：`plugins/flash-sh/lib/index.js`、`plugins/flash-sh/lib/fl-bash/standby.js`、`plugins/flash-sh/lib/fl-bash/output.js`（新增）、`plugins/flash-sh/test/unit.mjs`、`scripts/sync-fl-bash.mjs`、`package-checksums.json`，以及同步产物 `lib/fl-bash.js`、`lib/fl-bash/standby.js`、`lib/fl-bash/output.js`（新增）。
