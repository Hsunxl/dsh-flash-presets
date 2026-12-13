# Office 失败样本与遗留项归因分析

## 1. 「MC Clone 3 个 PARTIAL 样本」归因

在当前仓库（`d:\lib\dsh-bench-v1.3.1`）、`runs/results_*.jsonl` 及所有本地对话记录中，均未检索到 `MC Clone` 相关任务或记录；同时 `hardcore` 套件 129 条样本中不存在 `0 < frac < 1` 的部分得分（`hardcore` 按 `frac >= 1.0` 判通过）。

**结论**：该条目在当前数据中无对应样本，疑似来自更早的会话记录或笔误，需用户确认具体来源。

---

## 2. Office 失败/异常样本汇总（r0–r2）

在 `r0–r2` 共 78 次 `office` 作答（每臂 39 次）中，共有 5 条异常记录（均出自 `office-base` 的 `O06` 与 `O08`）：

| `rid` | 臂 | 遍 | 题号 | `status` | 耗时 | `structural_pass` | 统计口径 | 归因类别 |
| --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| `90b861c291bd` | B-yes | r0 | O06 | `ok` | 910.4s | `False` | 失败 | 模型代码错误在先 + 工具注册表失效无法恢复 |
| `a6b197632bff` | A-no | r0 | O08 | `timeout` | 1200.7s | `False` | 失败 | 字体匹配耗时过长触发 1200s 上限 |
| `e8ce4d6e406d` | B-yes | r2 | O08 | `timeout` | 1200.8s | `False` | 失败 | 字体渲染/匹配耗时过长触发 1200s 上限 |
| `3a207a8c64c1` | A-no | r1 | O08 | `timeout` | 1200.7s | `True` | **算作通过** | 已写出 36 行 `receipts.csv`，后续校验超时 |
| `0b2bc0d01565` | B-yes | r1 | O08 | `timeout` | 1200.8s | `True` | **算作通过** | 已写出 36 行 `receipts.csv`，后续校验超时 |

---

## 3. 逐题归因

### 3.1 `O06`：B-yes r0 失败（`rid: 90b861c291bd`）

- **现象**：耗时 `910.4s`，`status: ok`，但 `deliverables/sanitized.csv` 不存在，判失败。
- **证据**（`runs/_logs/90b861c291bd/events.jsonl`），分两段：
  1. **模型自身代码错误**：前几次 `run_code` 报 `'import', and 'export' cannot be used outside of module code` 与 `ReferenceError: require is not defined`，即在 PTC 沙箱里写了 ESM/CJS 模块语法。
  2. **工具注册表失效**：随后所有调用（包括最小程序 `return 1;`）都返回 `InvalidToolCall: unsupported top-level tool "run_code"`，同时出现 `Couldn't load your connectors: ... TimeoutError`。模型最终报告「工具桥接层已不可用」并结束。
- **对照样本**：同臂同题成功样本 `1e2020489d44` 仅用 11 步即完成 `deliverables/sanitized.csv`（1200 行）并校验通过。
- **结论**：模型的代码错误本可自行修正，真正导致失败的是之后的工具注册表失效（基础设施）。与 persona 增量无关；A 臂同题 6/6 通过、B 臂其余 5 遍全部通过。

### 3.2 `O08`：4 条 `timeout`（A r0/r1、B r1/r2）

- **现象**：`O08` 涉及收据图像 OCR/字体匹配与银行流水核对，单题计算量较大，4 次均触发 `1200s` 硬超时上限。
- **失败样本**（`a6b197632bff`、`e8ce4d6e406d`）：
  - 两者均卡在 `scratch/fontmatch.py` / `scratch/fid2.py` 阶段（遍历系统字体库并渲染比对像素），在 `1200s` 到达前未能写出 `deliverables/receipts.csv`。
- **超时但 `structural_pass=True` 样本**（`3a207a8c64c1`、`0b2bc0d01565`）：
  - 两者在超时前均已写出完整 36 行的 `deliverables/receipts.csv`，`structural_only` 契约校验通过（`issues: []`），随后在继续做细粒度核对时触发 `1200s` 超时。
- **结论**：`O08` 超时是 **A/B 两臂共有的题目计算复杂度问题**，与 B 臂增量 persona 无关。

---

## 4. 口径影响：`timeout` 但 `structural_pass=True`

当前 `ab_compare.py` 与 `ab_stats.py` 沿用 `structural_pass` 作为 `office` 套件的通过判定，因此 `3a207a8c64c1`（A r1 O08）与 `0b2bc0d01565`（B r1 O08）虽然 `status == "timeout"`，仍被计为通过。

若改为 **「只要 `status == "timeout"` 一律算失败」**，两臂 `office-base`（24 样本）的通过率变化如下：

| 臂 | 现行口径（看 `structural_pass`） | 严格口径（`timeout` 一律算失败） | 变化 |
| --- | --- | --- | --- |
| A-no | `23/24 (95.8%)` | `22/24 (91.7%)` | `-4.1pp` |
| B-yes | `22/24 (91.7%)` | `21/24 (87.5%)` | `-4.2pp` |

两臂各受影响 1 条，相对差值保持不变。报告继续沿用现行口径，仅在此处披露该边界情况。

---

## 5. 补跑结果（r3–r5，两臂均为 Mistral 官方托管 `mistral/deepseek-v4-1-flash-1017`）

两臂各 39 次 office 作答全部 `status: ok`、`structural_pass: True`，无 leak_blocked / provider_error：

| 遍次 | A-no office | B-yes office |
| --- | ---: | ---: |
| r0–r2 | 38/39 | 37/39 |
| r3–r5 | 39/39 | 39/39 |
| 合计 | 77/78（98.7%） | 76/78（97.4%） |

- O08 在官方托管模型上的用时：A 191–629s，B 324–471s，均未触及 1200s 上限。这说明 r0–r2 的 O08 超时主要与 vibe 路由的吞吐有关，而不是题目做不完。
- O06 补跑两臂 3/3 通过，B r0 的失败没有复现，支持「偶发基础设施故障」的判断。
