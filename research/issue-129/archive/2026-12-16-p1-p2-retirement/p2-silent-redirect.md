# P2：dispatch 静默重定向（设计、证据与不上线理由）

> P2 指：当模型把一条明显是 POSIX 命令的调用投给 `pwsh` 时，插件在 `tools/execute` 层**静默**改由 `fl_bash` 执行，
> 并按 `pwsh` 的结果契约渲染回模型。
> **本仓库从未落地 P2**：只有实验插件实现过它（`../../experiments/pwsh-slim-ablation/plugin/lib/redirect.js`），
> 在当前代码里搜不到任何 `tools/execute` 钩子或重定向分支。
> 本文件把它作为「已评估、不采纳」的设计记录保留，避免以后重复讨论或误以为被遗忘。

## 1. 设计（实验实现）

| 环节 | 做法 |
|---|---|
| 判定 | 取 `command` 首 token；白名单（`ls`/`cat`/`grep`/`git`/`npm`/`node`/`python`/`pytest`/`sed`/`awk`/… 或 `./`、`../` 前缀）才转 |
| 排除 | 含 PowerShell 变量/字面量/参数/比较运算符/赋值、`Verb-Noun` cmdlet、PS 别名、`.ps1` 脚本 → 不转 |
| 安全 | 带 `sandbox_permissions` / `justification`（沙箱升级语义）→ 不转；参数含未知键 → 不转 |
| 执行 | 把 `pwsh` 参数映射成 `fl_bash` 参数（`command`/`description`/`workdir`/`timeoutMs`/`run_in_background`），调用 `fl_bash` |
| 回写 | 按 `pwsh` 的结果契约渲染，模型侧看到的是「`pwsh` 执行成功」，看不到换过执行器 |

实验实现位置（只读引用，未随本次改动修改）：

- [`../../experiments/pwsh-slim-ablation/plugin/lib/redirect.js`](../../experiments/pwsh-slim-ablation/plugin/lib/redirect.js)（120 行：白名单、PS 语法识别、参数映射）
- [`../../experiments/pwsh-slim-ablation/plugin/lib/plugin.js`](../../experiments/pwsh-slim-ablation/plugin/lib/plugin.js)（`tools/execute` 钩子注册与 `event=redirect` 日志）

## 2. 实验证据

来源：[`../../experiments/pwsh-slim-ablation/README.md`](../../experiments/pwsh-slim-ablation/README.md) §「工具行为与重定向」与 `summary.json`。

| 臂（D,C,M） | 可重定向机会 | redirect 命中 | redirect 失败（日志/会话） | 工具报错 |
|---|---:|---:|---|---:|
| amp-000（0,0,0）基线 | 23 | 0 | 0/0 | 23 |
| amp-001（0,0,1）仅 M | 13 | **13** | 0/0 | 26 |
| amp-011（0,1,1）C+M | 31 | **31** | 0/0 | 26 |
| amp-101 / amp-111（M=1 且 D=1） | 0 | 0 | 0/0 | — |

读法：

1. **技术可执行性成立**：出现重定向机会的 44 次里 44 次成功（13/13 + 31/31），日志与会话按 `callId` 交叉核对无错误、无 unresolved、无跳过。
2. **收益为 0**：M 因子在正确率上的主效应约 +0.0006（绝对比例，探索性、未做多重校正）；
   而 D/C 把可重定向机会压到 0 后，M 在这些臂没有发挥作用。
3. 重定向本身不是「修复」：它把一条错误路由变成一次成功执行，但没有改变路由决策质量。

## 3. 为什么不上线

1. **静默替换执行器不可审计**：模型请求 `pwsh`，实际跑的是 `fl_bash`；日志/会话/用户回看都容易误判执行环境。
   这与本仓库「状态只凭可核验证据」的取向冲突。
2. **没有正确率收益**（§2 第 2 点），却引入一条隐式行为分叉，属于纯风险加项。
3. **安全语义不一致**：`pwsh` 与 `fl_bash` 的沙箱、批准、升级路径是两套契约。
   实验实现虽然对带 `sandbox_permissions`/`justification` 的调用拒绝重定向，但仍是「两把壳共用一个结果契约」的脆弱假设。
4. **实验报告自身的工程建议就是不要上线**：
   「不要把 M 的静默重定向直接上线……如需减少误路由，优先采用 D 的可见描述提示，或把 M 改成结构化 `MISROUTED` 错误/显式提示，让模型自己纠正。」
   —— [`../../experiments/pwsh-slim-ablation/README.md`](../../experiments/pwsh-slim-ablation/README.md) §一句话结论。

## 4. 若将来要重做，可接受的方向

| 方向 | 与 P2 的差别 |
|---|---|
| 返回结构化 `MISROUTED` 错误/提示，让模型改正并重发 | 可见、可审计；模型保留决策权 |
| 纯提示层（persona 规则 / 工具描述提示） | 不改执行路径；D 因子的做法，且已被本次实验证明只影响路由行为 |
| 直接隐藏 `pwsh`（仅保留 `fl_bash` 的预设） | 显式收窄工具面，而不是运行时偷换；属预设设计选择，不是 Hook |

以上方向都**没有**在本分支实施；本文件只记录取舍，不构成路线承诺。

## 5. 与 P1 的关系

- P1（描述路由改写）与 P2（dispatch 重定向）是两件独立的事：P1 改**模型看到的描述**，P2 改**实际的执行路径**。
- D×C×M 消融把两者与 C（system prompt section）拆成了 8 个正交臂，因此「P1 有效/无效」与「P2 是否值得做」是两个结论：
  P1 无正确率收益 → 删除；P2 无收益且不可审计 → 不采纳。
- 失败实验的原始数据、日志与统计一律保留，见 [`failed-experiments.md`](failed-experiments.md)。
