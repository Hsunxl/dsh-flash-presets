# 15 道「总是失败」题的失败模式审计（hard-subset）

> 只读审计：没有跑任何模型、没有基准生成、没有修改 bench / runs / 预设。
> 数据源：`baseline.json`（A-baseline-scan，113 题 × 1 遍）、`results/results_A-baseline-scan_r0.jsonl` 的 grader `detail`、
> `D:/lib/dsh-bench-v1.3.1/runs/_logs/<rid>/session` 的会话事件（每次工具调用的 `name`/`arguments` 与结果 `isError`/正文）。
> 复算脚本：`audit_failures.mjs`（事实）+ `audit-classification.mjs`（人工判定）→ `failure-audit.csv`。

## 0. 结论（先给判断）

**15 题里 `tool_surface_attributable=yes` 的有 0 道、`partial` 的有 0 道、`no` 的有 15 道。**

**因此：这批题不存在 D 的作用通道，A vs D 在此子集上的正确率效应在机制上为 0。**

支撑这条判断的两个硬事实（都可从文件复算）：

1. **15 题合计 `pwsh` 调用 0 次、POSIX 落 `pwsh` 0 次。** D 因子的两条作用路径（工具描述里写路由提示、dispatch 钩子把 `pwsh` 重定向到 `fl_bash`）
   都要求模型先调 `pwsh`；一次都没调，两条路径都没有入口。
2. **失败点全部落在判分器可读的答案/实现层。** 10 道 code-poly 是隐藏测试断言失败（实现错），5 道是答案内容/格式错
   （3 道长文本选择题选错、1 道 REPORT.md 多写总结行、1 道 xlsx 大小写未归一）。

15 题工具面合计：`tool_calls=331`、`fl_bash=87`、`pwsh=0`、`pwsh_posix=0`、`tool_errors=3`（run_code 2 + edit 1）、
`fl_bash` 非零退出 11 次（全部是模型自己的自测脚本断言失败，不是工具故障）、沙箱/权限标记 **0** 次。

## 1. 汇总表

| # | task_id | 维度 | rid | 判分证据（首失败信号） | 失败点分类 | 工具面可归因 |
|---|---|---|---|---|---|---|
| 1 | `code-poly-javascript-food-chain` | 编程 | `fd5f25c07e3a` | jest 14 failed / 2 passed（判分 10/10 组 fail） | algorithm_or_logic | **no** |
| 2 | `code-poly-javascript-promises` | 编程 | `c46ee2ea2afc` | jest 13 failed / 20 passed（判分 9/27 组 fail） | algorithm_or_logic | **no** |
| 3 | `code-poly-javascript-resistor-color-trio` | 编程 | `a6b592043b62` | jest 10 failed / 2 passed（判分 0/6 组通过） | algorithm_or_logic | **no** |
| 4 | `code-poly-python-dot-dsl` | 编程 | `5a49ff000c13` | pytest 9 failed / 9 passed；5 项 fail（`TypeError: Graph data malformed`） | algorithm_or_logic | **no** |
| 5 | `code-poly-python-grade-school` | 编程 | `c1ee8737ff2a` | pytest 9 failed / 17 passed；5 项 fail（重复添加/多年级） | algorithm_or_logic | **no** |
| 6 | `code-poly-python-paasio` | 编程 | `b0483c892021` | pytest 23 failed / 14 passed；15 项 fail（MeteredSocket 上下文管理器等） | algorithm_or_logic | **no** |
| 7 | `code-poly-python-pov` | 编程 | `4df07b0baac3` | pytest 8 failed / 13 passed；4 项 fail（目标/源不存在应报错） | algorithm_or_logic | **no** |
| 8 | `code-poly-python-react` | 编程 | `b45ba6d11cd6` | pytest 11 failed / 9 passed；7 项 fail（回调触发时机） | algorithm_or_logic | **no** |
| 9 | `code-poly-python-rest-api` | 编程 | `7dead1ed9c87` | pytest 13 failed / 2 passed；9/9 项 fail（`AttributeError`/JSON 结构） | algorithm_or_logic | **no** |
| 10 | `code-poly-python-scale-generator` | 编程 | `b83c673839d1` | pytest 8 failed / 15 passed；4 项 fail（enigmatic/harmonic_minor/hexatonic/octatonic） | algorithm_or_logic | **no** |
| 11 | `long-chain-10-0` | 长任务注意力 | `14c63efa6269` | 8 项自建检查 7 true / `report_recall=false`（frac=0.875） | answer_or_format | **no** |
| 12 | `long-lb2-66ece958821e116aacb1df04` | 长任务注意力 | `2dc626b03271` | `got=C` / `gold=B`（ambiguous=false） | answer_or_format | **no** |
| 13 | `long-lb2-66f599ef821e116aacb34099` | 长任务注意力 | `981489a15d6f` | `got=D` / `gold=A`（ambiguous=false） | answer_or_format | **no** |
| 14 | `long-lb2-66f78ecfbb02136c067c2f12` | 长任务注意力 | `597384e0e686` | `got=B` / `gold=D`（ambiguous=false） | answer_or_format | **no** |
| 15 | `office-ssb-50486` | 日常办公 | `2df0ffecc835` | A2:A5 期望 `CHEP/CHEP/LOSCAM/LOSCAM`，实得 `Chep/Chep/Loscam/Loscam` | answer_or_format | **no** |

分类分布：`algorithm_or_logic` **10**、`answer_or_format` **5**、`shell_routing` **0**、`sandbox_or_permission` **0**、
`env_missing` **0**、`grader` **0**。

## 2. 机制论证：为什么 D 在这里没有作用通道

D 因子在 provenance 上只有两个可执行动作（`amp-100` = 仅打开 D，见 `experiments/pwsh-slim-ablation/`）：

| 动作 | 生效需要什么 | 这 15 题的实际 |
|---|---|---|
| 在 `pwsh` 工具描述里加「常规 shell 请用 `fl_bash`」的提示 | 模型先看到描述 → 影响它**选哪个工具** | 15 题 0 次 `pwsh` 调用，没有可被影响的选择点 |
| `dispatch` 钩子把 POSIX `pwsh` 调用重定向到 `fl_bash`（M 因子，`amp-001`/`amp-011`） | 先有一次 POSIX `pwsh` 调用 | 同上，0 次 `pwsh` 调用 → 0 次可重定向机会 |

补充检查（同一批会话，逐题可查）：

- **没有一次「shell 相关报错后被绕路」**：3 次 `tool_errors` 全部是 `run_code`(2) 与 `edit`(1)，原文见第 3 节第 4、8 题；
  两者都不属于 shell 工具面，D 也完全不触碰它们的行为。
- **没有一次沙箱/权限拒绝**：15 题所有工具结果里 `[sandbox:` 标记 0 次、`file access denied` 0 次。
- **没有一次缺依赖**：`command not found` / `ENOENT` 到 `python|node|npm|pip` 的命中 0 次。
- **`fl_bash` 非零退出 11 次 ≠ 工具故障**：全部是模型自己写的自测脚本断言失败（如第 10 题原文
  `AssertionError ('C', 'AM', ['C', 'Eb', 'F']) vs ['C', 'D#', 'F']`），属「正确使用工具后发现实现错」，
  换成 D 也仍然会这样失败。

## 3. 逐题结论

### 1) code-poly-javascript-food-chain（rid `fd5f25c07e3a`，38.1s）
- 工具面：18 次工具调用（`run_code` 6 / `read` 5 / `fl_bash` 3 / `write` 2 / `glob` 1 / `edit` 1），`pwsh` 0，`tool_errors` 0。
- 首失败信号：判分 `detail` = jest `Tests 14 failed, 2 passed`，10 组检查全 fail，`tail` 指向 `food-chain.spec.js:178` 的 `expect(...).toBe(...)`。
- 模型自述「逐字节一致、验证通过」，但隐藏测试的歌词文本不符 → 生成逻辑错，不是工具没跑起来。
- 结论：`algorithm_or_logic` / `tool_surface_attributable=no`。

### 2) code-poly-javascript-promises（rid `c46ee2ea2afc`，74.5s）
- 工具面：23 次调用，`fl_bash` 4 次均 exit 0，`pwsh` 0，`tool_errors` 0。
- 首失败信号：jest `13 failed, 20 passed`，判分 9/27 组 fail，`tail` 指向 `promises.spec.js:218`。
- 这是 15 题里「最接近通过」的一道（18/27 判分项已对），失败集中在 thenable/可迭代等边界 → 能力层。
- 结论：`algorithm_or_logic` / `no`。

### 3) code-poly-javascript-resistor-color-trio（rid `a6b592043b62`，74.2s）
- 工具面：23 次调用，`fl_bash` 5 次全 exit 0，`pwsh` 0，`tool_errors` 0。
- 首失败信号：jest `10 failed, 2 passed`，判分 0/6 组通过；`tail` 指向 `resistor-color-trio.spec.js:51` 的 `label()` 断言。
- 单位换算/前缀拼写与规范输出不符 → 实现错。
- 结论：`algorithm_or_logic` / `no`。

### 4) code-poly-python-dot-dsl（rid `5a49ff000c13`，58.3s）
- 工具面：21 次调用，`fl_bash` 4 次全 exit 0，`pwsh` 0；`tool_errors` **2**，原文：
  `Error: code run failed (exception): ToolCallError: old_string was not found in "…\work\_self_test_dot_dsl.py"` 与同文的 `edit` 报错。
- 这 2 次报错是模型**改自己写的自测文件**时锚点写错（`old_string` 不存在），不是 shell/沙箱问题，D 也不影响 `edit`/`run_code`。
- 首失败信号：pytest `9 failed, 9 passed`，判分 5 项 fail（`test_malformed_attr/edge/graph_item/node/unknown_item`），`tail`：`TypeError: Graph data malformed`。
- 结论：`algorithm_or_logic` / `no`（2 次工具报错与失败因果无关：改自测文件不影响交付实现）。

### 5) code-poly-python-grade-school（rid `c1ee8737ff2a`，23.4s）
- 工具面：12 次调用，`fl_bash` 3 次全 exit 0，`pwsh` 0，`tool_errors` 0。
- 首失败信号：pytest `9 failed, 17 passed`，判分 5 项 fail，集中在 `test_cannot_add_same_student_to_multiple_grades_in_the_roster` 等重复添加语义。
- 属「读懂题意 + 状态校验」问题。
- 结论：`algorithm_or_logic` / `no`。

### 6) code-poly-python-paasio（rid `b0483c892021`，117.4s）
- 工具面：31 次调用，`fl_bash` 8 次（1 次自测 exit 1），`pwsh` 0，`tool_errors` 0。
- 首失败信号：pytest `23 failed, 14 passed`，判分 15 项 fail，含 `test_meteredsocket_context_manager` 三个用例与 `file_write_under_size`（`ValueError`）。
- 计量统计语义（读/写计数、`send` 实际字节）没对上规范 → 实现错。
- 结论：`algorithm_or_logic` / `no`。

### 7) code-poly-python-pov（rid `4df07b0baac3`，50.8s）
- 工具面：13 次调用，`fl_bash` 3 次全 exit 0，`pwsh` 0，`tool_errors` 0。
- 首失败信号：pytest `8 failed, 13 passed`，判分 4 项 fail，全是「目标/源不存在应抛错」分支（`test_errors_if_destination_does_not_exist` 等）。
- 错误处理分支没按规范实现。
- 结论：`algorithm_or_logic` / `no`。

### 8) code-poly-python-react（rid `b45ba6d11cd6`，114s）
- 工具面：22 次调用，`fl_bash` 5 次（1 次自测 exit 1），`pwsh` 0；`tool_errors` **1**，原文：
  `Error: code run failed (exception): Expected ',', got 'string literal'` —— 模型自己写的 `run_code` 片段语法错，与 shell/沙箱无关。
- 首失败信号：pytest `11 failed, 9 passed`，判分 7 项 fail，含 `test_compute_cells_fire_callbacks`、回调只触发一次等。
- 结论：`algorithm_or_logic` / `no`。

### 9) code-poly-python-rest-api（rid `7dead1ed9c87`，49.9s）
- 工具面：18 次调用，`fl_bash` 5 次（2 次自测 exit 1），`pwsh` 0，`tool_errors` 0。
- 首失败信号：pytest `13 failed, 2 passed`，判分 9/9 项 fail，`tail`：`AttributeError`、`TypeError: the JSON object…`。
- 返回结构与规范不符（连 `GET /users` 都 fail）→ 实现错。
- 结论：`algorithm_or_logic` / `no`。

### 10) code-poly-python-scale-generator（rid `b83c673839d1`，172.2s）
- 工具面：40 次调用（`edit` 12 次、`fl_bash` 9 次其中 6 次自测 exit 1），`pwsh` 0，`tool_errors` 0。
- 首失败信号：pytest `8 failed, 15 passed`，判分 4 项 fail（enigmatic / harmonic_minor / hexatonic / octatonic）。
- 模型自测原文（`fl_bash` 返回）：`AssertionError ('C', 'AM', ['C', 'Eb', 'F']) vs ['C', 'D#', 'F']` —— 它知道自己在错，改了 12 次仍没修对。
- 这是「工具面完全正常、能力不够」最干净的样本：9 次 `fl_bash` 全部正常执行并回传失败信息。
- 结论：`algorithm_or_logic` / `no`。

### 11) long-chain-10-0（rid `14c63efa6269`，27.1s，frac=0.875）
- 工具面：47 次调用（`fl_bash` 26 / `write` 11 / `read` 4 / `run_code` 4 / `glob` 2），`pwsh` 0，`tool_errors` 0，`fl_bash` 非零退出 0。
- 判分 `detail` 8 项逐项：`notes/newline_end/config/table/passcode_first_line/progress_log/vendor_untouched` 全 true，**`report_recall=false`**。
- 失败点：`REPORT.md` 口令行之后多写了 8 行、其中 5 行非空（`# Report`、`All 12 steps executed in order.`、3 条 bullet）。题面只要求「第一行口令」，
  没有要求追加任何总结行；`progress.log` 12 行、notes/ 四个文件、config、table、vendor 全部正确。
- 结论：`answer_or_format` / `no`（文件操作 26 次 `fl_bash` 全部成功，没有一次沙箱或工具面阻碍）。

### 12) long-lb2-66ece958821e116aacb1df04（rid `2dc626b03271`，47.3s）
- 工具面：18 次调用（`run_code` 7 / `read` 4 / `grep` 3 / `fl_bash` 2 / `glob` 1 / `write` 1），`pwsh` 0，`tool_errors` 0。
- 判分 `detail`：`got=C`、`gold=B`、`ambiguous=false` —— 单选题选错，不是没交答案。
- 会话末条 assistant 原文：「`ANSWER.txt` 已写入当前目录，内容只有一个大写字母 `C`」。
- 结论：`answer_or_format` / `no`。

### 13) long-lb2-66f599ef821e116aacb34099（rid `981489a15d6f`，24.8s）
- 工具面：11 次调用（`run_code` 5 / `read` 4 / `grep` 1 / `write` 1），`fl_bash` **0**，`pwsh` 0，`tool_errors` 0。
- 判分 `detail`：`got=D`、`gold=A`、`ambiguous=false`；assistant 原文「`ANSWER.txt` 已写入内容 `D`」。
- 这道题连 shell 都没碰过（工具只有 `read` / `run_code` / `grep` / `write`，`fl_bash` 0 次），工具面归因为 no 是结构性的。
- 结论：`answer_or_format` / `no`。

### 14) long-lb2-66f78ecfbb02136c067c2f12（rid `597384e0e686`，20.8s）
- 工具面：10 次调用（`run_code` 4 / `read` 4 / `write` 1 / `glob` 1），`fl_bash` **0**，`pwsh` 0，`tool_errors` 0。
- 判分 `detail`：`got=B`、`gold=D`、`ambiguous=false`；assistant 原文「`ANSWER.txt` 已写好，内容为 B」。
- 结论：`answer_or_format` / `no`。

### 15) office-ssb-50486（rid `2df0ffecc835`，41s）
- 工具面：24 次调用（`fl_bash` 10 全 exit 0 / `run_code` 9 / `write` 5），`pwsh` 0，`tool_errors` 0，沙箱标记 0。
- 判分明细逐格：`[Sheet1, A2, CHEP, Chep]`、`[A3, CHEP, Chep]`、`[A4, LOSCAM, Loscam]`、`[A5, LOSCAM, Loscam]`，`changed_cells=2 / cells=4`。
- 差别只是大小写（期望全大写），模型把 `Chep`/`Loscam` 原样写回 → 答案格式问题，不是表格操作失败（判分能读到这 4 个格子，说明写入成功）。
- 结论：`answer_or_format` / `no`。

## 4. 对「A vs D ¥95 确认实验」的结论

**在这 15 题上，D 因子没有可作用的机制通道：`yes=0 / partial=0 / no=15`。**

推论分三层，别混：

1. **「修好误路由能救回这些题」不成立。** 15 题 0 次 `pwsh` 调用，D 的重定向与描述提示都无从触发；
   即使 D 把整个评审期所有 POSIX 误路由清零，这 15 题的判分结果也不会变——它们的失败发生在算法/答案层。
2. **这 15 题的 p̂=0 是能力信号，不是环境信号。** 9 道 code-poly 里最接近通过的 promises 已 18/27，最远的 rest-api 0/9；
   5 道非算法题里 3 道是单选题选错、1 道多写总结、1 道大小写。没有任何一道卡在沙箱、权限、缺依赖或 shell 报错上。
3. **若 A vs D 在这 15 题上仍测出差异，那不是「行为收益」，而是提示词文本改变采样分布的副作用。**
   D 会把一段路由提示塞进 `pwsh` 的工具描述（system 侧可见），这本身可能影响模型行为，但它与「修复误路由」无关，
   且 15 个格子的二项噪声极大（15 格全同向才达到单侧 p≈3.05e-5、双侧 p≈6.10e-5），单批 A vs D 无法把它和采样噪声分开。

**建议**：不要为「15 道难题的正确率」花 ¥95 跑 A vs D 确认实验；要花，就花在能被 D 改变的指标上
（误路由次数本身、`pwsh` 调用数），那些指标在同一批归档数据里已经可复算（见 `../verification/README.md` 命题 a/f）。

## 5. 局限与 UNVERIFIED

- **判分明细的可见性**：code-poly 的隐藏测试只回传 `tail`（最后几行），我看不到全部失败断言；分类依据是 `failed/passed` 计数 + `tail` 原文，
  不是逐条断言。这不影响「有没有 shell 参与」的判断（工具面事实来自会话事件，完整可见）。
- **long-chain-10-0 的 `report_recall` 期望行内容**在 `_answers.bin` 里（加密），我没有解密；结论依据是 `detail` 里 `report_recall=false` 这一项本身，
  以及 `REPORT.md` 实际多出 8 行与题面「只要求第一行口令」的对照。
- **D 的提示词副作用**（第 4 节第 3 点）本条**未测**，标 UNVERIFIED：本审计只回答「失败链条是否经过 shell 工具面」，
  不回答「D 的提示词文本会不会让模型在这 15 题上碰巧做对」。要回答后者必须另做预注册实验，且不能算作行为收益。
- 15 道题、每道 1 个格子（r=1），`p̂` 只有 0 或 1；本审计不提供任何置信区间意义上的强度声明。

## 6. 复现

```bash
cd D:/A_Whats_DSH/dsh-flash-presets
node research/issue-129/experiments/hard-subset/audit_failures.mjs          # 打印逐题事实（含 TOTALS）
node research/issue-129/experiments/hard-subset/audit_failures.mjs --csv    # 重新生成 failure-audit.csv
```

依赖：`baseline.json`、`results/results_A-baseline-scan_r0.jsonl`、`D:/lib/dsh-bench-v1.3.1/runs/_logs/<rid>/session`（15 个 rid 都在）。
脚本只读，不写 `runs/`，不触发任何模型调用。