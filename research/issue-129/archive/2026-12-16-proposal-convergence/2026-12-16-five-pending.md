# 决策记录：5 个“待确认”提交（2026-12-16）

> 背景：`fix/high-risk-config-priority` 快照里有 5 个提交在消息里标了 `（待确认N）`，但它们已随 `d38c68b` 并入 `main`。
> 本文是对这 5 项的**事后签字**：逐条记录结论、理由、证据与剩余风险。签字不等于“已验证行为”，行为缺口单独列出。

| # | 提交 | 结论 | 理由 |
|---|---|---|---|
| 1 | `041e512` bg-job-guard 移交豁免改 jobId 整词匹配 + 最短 4 字符 | **签** | 旧实现 `includes(jobId)` 是子串匹配，`id="1"` 会命中任何含 1 的文本，等于给出一条假豁免通道。整词 + 最小长度是可验证的收紧。 |
| 2 | `0a84d2a` compaction 在 `retainTokens ≥ thresholdRatio×128k` 时打 warning | **签** | 只读提示，不改任何取值；避免 128k 窗口模型上“压完立刻再触发”被当成静默行为。 |
| 3 | `6bf5fa7` delivery-gate：脚本存在但无法执行不再当通过 | **带条件签，条件已补齐** | 方向正确（把假验收挡在门外），但原实现把分类逻辑内联在 catch 里，无法单测。已把分类抽成 `classifySpawnFailure()` 并补 8 条回归：ENOENT→skip，EACCES/EPERM/ENOEXEC/null/{}→fail，另加一条端到端“解释器不存在仍按跳过”。`delivery-gate: passed 27, failed 0`。 |
| 4 | `f578a9a` tool-concurrency：agent 销毁时撤销自己的并发标记 | **签 + 把测试接进闸门** | 语义最重的一项：撤销错了会让只读工具变串行或误标并发。原有 `plugins/plan-mode-ui/test/tool-concurrency.mjs` 17/17 通过，但**不在任何闸门里**（`npm run verify` 与 CI 都没跑它，等于白写）。现已加入 `npm run verify`。 |
| 5 | `9743216` verify 兼容闸门前置 + 文档同步 | **签** | 只改链路顺序与文档措辞；兼容闸门提前到最前，浅克隆缺 tag 时快速失败。 |

## 证据

| 项 | 命令 | 结果 |
|---|---|---|
| 3 | `DSH_HOST_NM=<dsh>/node_modules node plugins/plan-mode-ui/test/delivery-gate.mjs` | passed 27, failed 0 |
| 3（无宿主包） | `node plugins/plan-mode-ui/test/delivery-gate.mjs` | 跳过（exit 0），与 flash-sh 的 host/sandbox-real 同一约定 |
| 4 | `node plugins/plan-mode-ui/test/tool-concurrency.mjs` | passed 17, failed 0 |
| 全部 | `npm run verify`（22 项串联，含新增 2 项） | EXIT=0 |

## 顺带修的两处结构问题

1. `plugins/plan-mode-ui/test/delivery-gate.mjs` 之前**根本跑不起来**：它 import 真实 `lib/delivery-gate.js`，而后者依赖 `@deepseek-ai/dsh-llm` 与 `zod`，仓库根没有 `node_modules`。已加 `DSH_HOST_NM` 解析约定（`createRequire(hostNm/__host__.js)` + 裸包回退），与 `sandbox-real.mjs` / `host.mjs` 一致。
2. `npm run verify` 的检查项数从 20 变 22（新增 plan-mode 并发标记、交付门），已同步 `scripts/verify-all.mjs`、`.github/workflows/verify.yml`、`docs/PUBLISHING.md`、`docs/审计索引.md` 四处口径。

## 剩余风险（签字不免除）

- 第 1 项：`jobId` 短于 4 位时移交豁免失效，可能多拦一轮；属可接受的误报方向（宁可多提醒）。
- 第 3 项：Windows 上 `.sh` 若因缺少 bash 而无法执行，现在会走 ENOENT→skip；若是 ACL 拒绝（EPERM）则会如实失败。这两种情况没有真机用例覆盖，只有分类单测。
- 第 4 项：撤销逻辑只有假 ctx 单测，**没有真实 agent 销毁后重建的实测**；若上游改变 `agent/*` 事件载荷，这里会静默退化。