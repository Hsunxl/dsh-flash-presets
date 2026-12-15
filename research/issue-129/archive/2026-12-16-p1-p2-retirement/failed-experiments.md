# 失败实验记录索引（P1/P2 退役依据）

> 本文件只做**索引**：列真实路径、关键负结论与复算命令，不复制大日志、不改任何原始数据。
> `research/issue-129/experiments/` 下的全部文件（含 `results/`、`logs/`、`data/`）保持原样，本次退役未改动其中任何一个字节。

## 0. 路径核对说明（先读）

- `research/issue-129/` 下**没有** `runs/` 目录。
  `research/issue-129/README.md` §3.3 写的「权威成绩源是 `runs/results_*.jsonl`」是历史私有 bench 工作区的路径；
  该目录**未随公开分支发布**（私有归档），不要按字面去找。
- 公开分支里同名的数据实际在这些位置（均存在）：
  - `research/issue-129/data/clean29/results_{A-original,B-preset,F-bg-slim}_r{0,1,2}.jsonl`（Clean29×3 计分权威源）
  - `research/issue-129/experiments/pwsh-slim-ablation/results/results_amp-*.jsonl` 与 `attempts_amp-*.jsonl`（8 臂消融）
- 下面每条都给「是否存在」核对结论；标 ❌ 的是不存在的路径，只用于说明历史口径，不要当数据源。

## 1. D×C×M 八臂消融（负结果：无正确率收益）

**目录**：[`../../experiments/pwsh-slim-ablation/`](../../experiments/pwsh-slim-ablation/)（`README.md` 内标题为「实验 1」；任务书/审计口径称「实验 4」）

| 文件 | 存在 | 用途 |
|---|---|---|
| [`README.md`](../../experiments/pwsh-slim-ablation/README.md) | ✅ | 设计、主表、配对 CI、局限、复现命令 |
| [`summary.json`](../../experiments/pwsh-slim-ablation/summary.json) | ✅ | 机器可读统计（臂、工具行为、配对、因子效应） |
| [`summary.md`](../../experiments/pwsh-slim-ablation/summary.md) | ✅ | 同上的 Markdown 版 |
| `results/` | ✅ | 48 个 attempts + 24 个 results JSONL（脱敏，696 条作答） |
| `logs/` | ✅ | setup / 单次验证 / stage1 / 驱动日志（脱敏 ndjson 与文本） |
| `plugin/` | ✅ | 8 臂评估插件源码（D/C/M 三因子实现，含 `lib/redirect.js`） |
| `config/`、`overlays/`、`scripts/`、`setup/`、`single-validation/` | ✅ | 实验配置、8 臂覆盖层、运行脚本、通行证、单次验证报告 |
| `data/` | ✅ | 网关模型价目快照 |
| `redaction-report.json` | ✅ | 归档文件哈希与脱敏残留扫描 |

### 关键负结论

1. **正确率不升**：基线 `amp-000` 78/81（96.3%）；其余臂 71–76/80–81（88.8–93.8%）。
   配对差异方向全为负，除 `amp-001` 配对 bootstrap 外 95% CI 均跨 0；`amp-001` 的 task-cluster CI 也跨 0（McNemar p=0.070）。
   正确率有天花板（基线 96.3%）、样本仅 81 格/臂，**既不能证明有效，也不能宣称有害**。
2. **因子主效应≈0**：pass_rate 主效应 D −0.0006、C −0.0125、M +0.0006（绝对比例，探索性、未做多重校正）。
3. **D 只改变路由行为**：POSIX 命令误投 `pwsh` 23/59（39.0%）→ 0/17（0.0%）；合并 D=0 四臂 67/192（34.9%）→ D=1 四臂 4/54（7.4%）。
   行为变了，成绩没变——这是 P1 删除、P2 不采纳的直接依据。
4. **M 静默重定向技术成立但不该上线**：13/13 + 31/31 成功、0 失败，但改执行器而不告知模型，且无正确率收益。
5. **工程建议（报告原文）**：不要把 M 直接上线；若要减少误路由，优先用可见描述提示，或把 M 改成结构化 `MISROUTED` 错误。

### 复算命令

```bash
# 从归档数据重算 8 臂统计（写 summary.json / summary.md；只读原始数据）
cd research/issue-129/experiments/pwsh-slim-ablation
python analyze_exp1.py --config <bench-root>/config.ab-exp1.json --runs <bench-root>/runs \
  --plugin-log <exp1-root>/ab1_logs/pwsh-ab-eval.ndjson \
  --gateway-models data/gateway-models.json --out summary.json --out-md summary.md
# 注意：上面是原实验命令，<bench-root>/runs 与 <exp1-root> 为私有 bench 路径，未随公开分支发布；
# 公开分支可复算的是「工具行为」部分（见下一条），正确率配对需要私有 runs 原始记录。

# 仓库内可彻底复算的部分：误路由计数与 redirect 覆盖率（仅用公开归档数据）
cd <repo-root>
node research/issue-129/verification/collect_cases.mjs
```

## 2. 缓存/压缩混杂控制（负结果：撤回 Token/费用结论）

**目录**：[`../../experiments/cache-compaction/`](../../experiments/cache-compaction/)（`README.md` 内标题为「实验 4」）

| 文件 | 存在 | 用途 |
|---|---|---|
| [`README.md`](../../experiments/cache-compaction/README.md) | ✅ | 数据口径、四批对照、配对 bootstrap、结论 |
| [`analyze.mjs`](../../experiments/cache-compaction/analyze.mjs) | ✅ | 复算脚本（秒级，无模型调用） |
| [`results.json`](../../experiments/cache-compaction/results.json) | ✅ | 统计输出 |
| [`explore.json`](../../experiments/cache-compaction/explore.json) | ✅ | 探索性中间结果 |

### 关键负结论

1. **压缩不是混杂源**：四批 693 条记录里 `compaction_events` 全为 0，`compaction_dur_s` 全 0。
2. **Token 差异不可归因**：A→F1 配对均值 ΔToken 95% CI `[−85,146, +48,630]`（跨 0）；
   A→F1 总差 −1.06M 中 O08 单题占 −2.13M，其余 28 题合计 **+1.07M**（反向）。
3. **同配置两批次差 −12.70%**：F1（无通行证首跑）vs F2（有通行证补跑子集），批次噪声大于被归因的效应。
4. **费用差主要是命中率**：原始 −5.00% → 固定 96.05% 命中率后 −4.22%；B 臂反例 +0.74% → +5.91%。
5. 因此 `research/issue-129/README.md` §3.3 的 **Token −3.76% / 费用 −5.00% 只能读作「O08 单题 + 批次噪声」**，
   根 README 与 `.en` 已按同一口径加注（原始数字保留、不改写）。

### 复算命令

```bash
cd research/issue-129/experiments/cache-compaction
node analyze.mjs   # 写 results.json 并打印汇总，<1 秒
```

## 3. 其它相关归档（失败/未形成结论，只索引）

| 路径 | 存在 | 状态 |
|---|---|---|
| `../../experiments/hard-subset/` | ✅ | 只有 `analyze_baseline.py`、`stats_design.py` 与 `logs/stage1.log`（**0 字节**）；无 results/README，**未形成可引用结论** |
| `../../experiments/drain-grace/` | ✅ | 400ms 管道排空实验（`README.md`、`results.json`、`mechanism-results.json`、脚本）——本目录是**正结果/机制验证**，不属于失败实验，列此仅为路径对照 |
| `../../experiments/sandbox-matrix/` | ✅ | 沙箱 × PowerShell 语言模式矩阵（`README.md`、`results.json`、`run.mjs`）——同上，非失败实验 |
| `test_three_features.mjs`（原 P1 部分） | 归档至 [`test/pwsh-slim.test.mjs`](test/pwsh-slim.test.mjs) | 3 个 P1 测试随模块退役移出主测试，仍可单独运行 |
| `runs/results_*.jsonl` | ❌ | 历史私有 bench 路径，**未随公开分支发布**；公开等价物见 §0 |

## 4. 保留承诺

- `research/issue-129/experiments/`、`research/issue-129/data/`、`research/issue-129/verification/` 下所有文件（含负结果、判分器报错记录、脱敏报告）**不删除、不改写**。
- 本次退役只新增：本目录（归档与索引）与一份决策记录；删除的只有当前生产代码里的 P1 及其接线。
- 引用本议题的性能结论时，必须同时引用 §3.3 的口径修正与 [`../../experiments/cache-compaction/README.md`](../../experiments/cache-compaction/README.md)。
