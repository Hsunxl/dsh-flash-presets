# 旧提案归档（2026-12-16 收敛前）

> 目的：把被收敛的旧提案按原样保存，并逐条批注处置；**不删除任何原文**。
> 本目录只追加，不修改历史文件；新结论以 [`../../CONVERGENCE-2026-12-16.md`](../../CONVERGENCE-2026-12-16.md) 为准。

## 归档内容

| 文件 | 原位置 | 说明 |
|---|---|---|
| `2026-12-15-five-propositions.md` | `.workbuddy/orch/issue-129-comment.md` | 2026-12-15 的 5 命题版（P1–P5）；原文保留。 |
| `2026-12-16-defensive-only.md` | `.workbuddy/orch/issue-129-defensive-only.md` | 实验 1 的防御性收益结论；原文保留。 |
| `2026-12-16-five-pending.md` | `docs/决策记录-2026-12-16-待确认5项.md` | 5 个“待确认”提交的事后签字；原文保留。 |

## 批注（按内容归类，不按旧编号强行一一对应）

| 旧成果/命题 | 处置 | 批注 |
|---|---|---|
| P1 后台机制（旧 5 命题版） | **拆分保留 U3 + U4** | 旧 P1 把接线与 400 ms 排空捆在一起；现在只保留这两项，且输出泵改用上游 `background.ts` 的 `processSources` / `ringDelta` 契约。 |
| P2 pwsh-slim（旧 5 命题版） | **部分保留，降为上游一句话** | 删除“路由/示例”整段改写；只把 WMI/CIM 在受限模式下不可用（0x80041003，仅 danger-full-access 可用）提给上游。 |
| P3 bg-job-guard（旧 5 命题版） | **复用/合入上游** | pre-step 提醒复用官方 `repeat-tool-reminder`；Stop 门禁补进上游 `hooks-claude-code`，不在 fork 另起一套。 |
| P4 预设文本纪律（旧 5 命题版） | **保留自研文本，瘦身去重** | 机制上游已有；只保留行为上真正不同的文本，删重复句，不新增机制。 |
| P5 宿主侧进程托管（旧 5 命题版） | **独立保留，不并入本仓** | 仍是 `dsh-win-jobd` 的独立议题；本轮“P5 待命池”按上游 `cd0f698` 已有处理，二者不是同一项。 |
| 本轮 P5 待命池 / P7a 同步与校验和 | **删除出 fork 提案** | 上游 `cd0f698` 已有，不作为 fork 自研成果；原文和实验记录保留在本归档与 `research/issue-129/`。 |
| U1 pwsh 描述改写 | 见 P2 批注 | 删路由句，只提 WMI/CIM 一句给上游。 |
| U2 规则层 | 见 P4 批注 | 保留自研文本，瘦身去重。 |
| U3 `run_in_background` 接线 | **保留（fork 仅两项之一）** | 照抄上游 `background.ts` 的 `processSources` / `ringDelta`；删除自研 256 KiB 环形缓冲。 |
| U4 400 ms 排空 | **保留（fork 仅两项之一）** | 改成 Go `WaitDelay` 式可配置 grace + 显式标记；默认 400 ms 兼容，`0` 表示不设上限并明确文档化风险。 |
| U6a pre-step 提醒 | **删除自研，复用官方** | 官方 `repeat-tool-reminder` 同构，直接复用。 |
| U6b Stop 门禁 | **合入上游** | 上游 `hooks-claude-code` 半成品：`stop_hook_active` 硬编码、无 `background_tasks`、有 `TODO(stop-loop-guard)`；补连续上限后合入上游，不在 fork 另起。 |
| P2 `tools/execute` 静默重定向 | **放弃** | 与审计不变量冲突；不作为提案。 |
| dsh-context 的 P1/P3/P6 | **不删** | 只在观测层重叠，执行层零重叠；保留在独立评估/上游议题，不因 dsh-context 删除。 |

## 归档纪律

- 本目录文件是历史证据；后续结论写到 `../../CONVERGENCE-2026-12-16.md`，不回改这里。
- 旧实验数据、图表、原始 JSONL 继续留在 `research/issue-129/` 原位置；本归档只收提案文本。
- 若需要引用旧编号，必须同时写出“归档文件 + 旧编号”，避免与收敛后的编号混淆。