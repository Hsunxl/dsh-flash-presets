# 实验 3：400ms 退出后管道排空宽限的分布与尾输出截断

日期：2026-12-15　脚本：`run.mjs`（真 flash-sh 路径）、`mechanism.mjs`（真实 `startBackgroundFlashSh` 代码路径，宽限参数化）、`analyze.mjs`　原始结果：`results.json`、`mechanism-results.json`

被测代码：`plugins/flash-sh/lib/index.js:3607-3618`（`attachChild` 里的 `exitDrainTimer`：根进程 `exit` 后 400ms 仍未 `close` 就销毁管道并用 `settleExit(..., pipeForced=true)` 结算）。为做 100/200/400ms 对照，实验把 `lib/fl-bash.js` 复制到临时目录，仅把这段的 `400` 换成了 `Number(process.env.FLB_EXIT_DRAIN_MS ?? 400)`，其余逻辑原样。

## 3A 真实 flash-sh.exe 路径（`run.mjs`）

做法：用 `research/issue-129/test_three_features.mjs` 同款 mock `ctx.jobs` + 真 `fl_bash` 工具定义 + 真 `vendor/win32-x64/flash-sh.exe`；命令是 `node root-runner.js <delay> <tag>`：根进程派生**继承 stdout/stderr 的孙进程**后立刻退出，孙进程 `delay` ms 后写 `TAIL:<tag>`。宽限 100/200/400ms × delay 0..800ms × 2 次 = 66 次。

结果：

- 所有 66 次 `pipeForced=false`、`tailCaptured=false`，结算发生在根进程退出后 **20–31ms**（`settleMsFromRootExit` 均值约 23ms），与宽限值无关；
- 单独验证（`dbg2.mjs` 删除前的结果）：flash-sh 退出时它的孙进程被一并终止（标记文件从未写出），且管道随即关闭——**根进程之后的尾输出无论等多久都收不到**。

结论：真实 `flash-sh.exe` 路径下，`close` 总在 `exit` 后约 20–30ms 到来，400ms 兜底计时器**从未触发**；此时 100/200/400ms 的取值不影响行为（根退出后孙进程写不出东西）。这条兜底只在「子进程退出后管道仍被外部句柄持有」的场景有意义（见 3B）。

## 3B 真实 `startBackgroundFlashSh` 代码路径（`mechanism.mjs`）

做法：mock `ctx.sandbox.confine()` 返回 `argv = [node, root-runner.js, <delay>, <tag>, <exitFile>, <tailFile>]`（`enforcement:'full'`），让真实沙箱封装分支（`index.js:3839-3844`）以 `argv` 直启 node 根进程；根进程派生继承 stdio 的孙进程后退出（与 `spawnDirect` 的直启形态一致），孙进程 `delay` ms 后写时间戳文件再写 `TAIL`。宽限 100/200/400ms × delay 0/50/…/700ms × 2 次 = 66 次。

结果（`captured` = 抓到了 TAIL；`lag` = 孙进程写 TAIL 的实际时刻 − 根进程退出时刻；`settle` = 作业结算时刻 − 根进程退出时刻，单位 ms）：

| 宽限 | delay | captured | 实测 lag (ms) | settle (ms) | 触发强制关管 |
|---|---|---|---|---|---|
| 100 | 0 | 2/2 | 83, 98 | 102, 112 | 否 |
| 100 | 50 | 0/2 | — | 117, 131 | 是 |
| 100 | ≥100 | 0/2 | — | 115–134 | 是 |
| 200 | 0 | 2/2 | 80, 87 | 94, 101 | 否 |
| 200 | 50 | 2/2 | 138, 140 | 151, 154 | 否 |
| 200 | 100 | 2/2 | 183, 191 | 197, 205 | 否 |
| 200 | 150 | 0/2 | — | 224, 231 | 是 |
| 200 | ≥200 | 0/2 | — | 217–233 | 是 |
| 400 | 0 | 2/2 | 76, 84 | 89, 97 | 否 |
| 400 | 50 | 2/2 | 122, 135 | 138, 149 | 否 |
| 400 | 100 | 2/2 | 185, 189 | 198, 203 | 否 |
| 400 | 150 | 2/2 | 230, 238 | 244, 252 | 否 |
| 400 | 200 | 2/2 | 284, 296 | 298, 310 | 否 |
| 400 | 250 | 2/2 | 335, 338 | 348, 352 | 否 |
| 400 | 300 | 2/2 | 384, 386 | 398, 400 | 否 |
| 400 | ≥350 | 0/2 | — | 419–430 | 是（detail 带 `[output pipes closed after process exit: descendant or inherited handle kept pipe open]`） |

规律：

- 尾输出能否抓到，取决于**实测尾输出到达时刻（lag）是否落在宽限内**，临界点约为 `grace − 10~15ms`（如 grace=400 时 lag=384/386 还能抓到，delay=350 的 lag 已超过 400 → 截断）；
- 触发强制关管时，结算时刻 = 根退出 + grace + 约 15–30ms（定时器调度 + 关闭管道）；
- 未截断时，结算时刻 = 尾输出到达 + 约 10–15ms；
- 100ms 宽限连 50ms 延迟的尾刷（实际 lag ≈130ms）都保不住；200ms 覆盖到约 150ms 内；400ms 覆盖到约 380ms 内。

## 结论

1. 400ms 硬截止在机制层能兜住约 380ms 以内的合法尾输出（延迟刷新/孙进程收尾），超过则截断但会在作业 `detail` 里留下明确说明（不是静默丢）；
2. 现实 `flash-sh.exe` 路径里这条兜底是**休眠**的：flash-sh 退出即杀进程树并关管（20–30ms），400ms 从未触发；
3. 因此“400ms 会不会截断合法尾输出”在真实 `fl_bash` 调用上没有观测到截断样本，但在机制层会截断 lag > ~385ms 的尾输出；若未来去掉 flash-sh 的 kill-on-close 或改为外部 runner 持管，这条边界的意义就会显现。

## 复跑

```bash
cd research/issue-129/experiments/drain-grace
node run.mjs         # 3A，约 60 秒
node mechanism.mjs   # 3B，约 90 秒
node analyze.mjs     # 打印上面的汇总
```
