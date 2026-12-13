## 实测数据

所有数字均附带测试条件与样本规模；不可与上游 110 题四臂表直接对比绝对值。

### 一、DSH-Bench A/B 对照（hardcore 43 题 × 3 遍 + office 13 题 × 6 遍，两臂）

同一套题、同一模型族（`deepseek-v4-1-flash-1017` `max` 档）、同一预设底座（`flash-lean-ptc-v3`）、`env` 隔离环境（每臂 207 次有效作答，净耗时已扣除排队与退避）：**B-yes 正确率持平略高（+0.5pp，处于噪声区间），费用降低 8.8%，但总 token +19.0%、净耗时 +5.8%**。

![两臂正确率（合计 / hardcore / office-base / office-addendum，轴从 60 起）](images/fork-ab-accuracy.png)

| 配置 | 总正确率 | hardcore | office | Token | 相对 A | 单答费用 | 净耗时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A-no（原版基线） | 92.3% | 88.4% | 98.7% | 34,464.7 万 | — | ¥0.6710 | 10.23 h |
| **B-yes（增量 persona + AGENTS.md）** | **92.8%** | **89.9%** | **97.4%** | **40,996.7 万** | **+19.0%** | **¥0.6123** | **10.82 h** |

![两臂净作答耗时（单答均值 / 单答中位 / 每答对）](images/fork-ab-time.png)

![两臂 token 构成与总费用（缓存读取 / 未缓存输入 / 输出）](images/fork-ab-token.png)

#### office 补跑（r3–r5，两臂均为 Mistral 官方托管）

| 遍次 | A-no office | B-yes office | 备注 |
| --- | ---: | ---: | --- |
| r0–r2 | 38/39（97.4%） | 37/39（94.9%） | 主要为 mistral-vibe；B 的 addendum 15 条为官方托管 |
| r3–r5 | 39/39（100%） | 39/39（100%） | 两臂均为官方托管；O08 用时 190–630s，无超时 |
| **合计 r0–r5** | **77/78（98.7%）** | **76/78（97.4%）** | 差 1 题 ≈ 1.3pp |

读数口径：

- **正确率处于噪声区间**：合计 +0.5pp、hardcore +1.5pp（129 样本）、office −1.3pp（78 样本，差 1 题）均在波动范围内，结论应为「无明显掉点」而非「显著变强」。补跑后两臂 office 均满分，r0–r2 的 office 差异来自偶发故障与 O08 超时（见 [fork-ab-office失败分析.md](fork-ab-office失败分析.md)）。
- **Token 构成与费用差异**：B-yes 缓存读取更多（38,510.2 万 vs 31,346.7 万），总 token 高 19.0%；但未缓存输入 −28.8%（1,459.5 万 vs 2,051.2 万）、输出 −3.7%（1,027.0 万 vs 1,066.8 万），按价表折算总费用更低（¥126.75 vs ¥138.91，**−8.8%**）。
- **原 168 样本口径（r0–r2）对照**：A 152/168（90.5%）vs B 153/168（91.1%）；费用 ¥133.93 vs ¥121.76（−9.1%）；净耗时 9.19 h vs 9.83 h（+6.9%）。补跑未改变方向。
- **模型混跑说明**：hardcore 两臂全部为 `mistral-vibe/deepseek-v4-1-flash-1017`；office 的 r3–r5 两臂均为 `mistral/deepseek-v4-1-flash-1017`；r0–r2 中 A 全为 vibe，B 的 addendum 15 条为官方托管。两臂用 `_experiment` 冻结机制保留原实验 ID（A `7433967c...` / B `657f9610...`），全部 414 条记录仅此两个 ID。逐项构成见 `fork-ab-stats.json` 的 `model_mix`。
- **判分口径**：hardcore 为完整判分（`pass`）；office 为 `structural_only` 结构契约判分（`structural_pass`）。`leak_blocked` 占位记录已排除；`timeout` 计入分母，但若超时前已写出合规交付物，`structural_pass=True` 会被计为通过（r0–r2 的 O08 两臂各 1 条，详见失败分析）。
- **统一价表重算**：费用统一按 `config.ab-*.json` 中的 `pricing_cny_per_mtok`（DeepSeek flash 官方高峰价，2026-11-04 抓取：`cache_hit` 0.04、`cache_miss` 2、`output` 8 元/百万 tokens）从全样本 `events` 字段重算；官方托管记录也套用同一价表，以保证两臂可比。
- **与 `HANDOVER.md` 旧数字的差异**：「B 84.1s / 50.7 万 tok vs A 146.6s / 205.8 万 tok」只是首题单题对拍；「¥121.92 vs ¥127.07」来自不完整的 `usage_*.jsonl`。本页全部以 `runs/results_*.jsonl` 全样本为准（`events` 覆盖率 100%）。
- **复现命令**：在仓库根目录执行 `python ab_stats.py`，统计结果写入 [fork-ab-stats.json](fork-ab-stats.json)，图表写入 `docs/images/ab-*.png`。
