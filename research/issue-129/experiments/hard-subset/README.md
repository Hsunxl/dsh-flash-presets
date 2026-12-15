# hard-subset：A 臂 full 套基线扫描 + 太难子集 + 预注册（issue #129 / t-b）

- 时间：2026-12-16 04:54–05:45（UTC+8）
- 装置：`D:/lib/dsh-bench-v1.3.1`；`mistral/deepseek-v4-1-flash-1017`；`reasoning_effort=max`；DSH 0.3.0-rc.2；网关 `127.0.0.1:3425`（`/v1/models` 200）
- 实验 id：`f58ddb815b96f918f220d2a5`；臂标签 `A-baseline-scan`（= A-original 的逐字段拷贝，见 `run.md` §1）

## 结论（2026-12-16 收口）：这条路线**已关闭**，确认实验不跑

1. **基线是二模态的**：113 题里 97 题 p̂=1.00、15 题 p̂=0.00，**中间没有任何题**。所以「p̂≤0.75 的太难子集」实际选出来的是「失败过一次的题」——1 遍测量下 p̂=0 的真实通过率 95% 上界约 0.95，等于按噪声选样。
2. **这 15 题没有 D 的作用通道**：失败模式审计（`failure-audit.md`）逐题判定 `tool_surface_attributable` **yes=0 / partial=0 / no=15**。硬事实：15 题合计 `pwsh` 调用 **0 次**、POSIX 落 pwsh **0 次**；D 的两条作用路径（描述提示 / dispatch 重定向）都需要模型先调 `pwsh`，一次都没有，入口不存在。失败点是 10 道算法实现断言 + 3 道长文本选择题 + 1 道 REPORT 格式 + 1 道 xlsx 大小写。
3. **因此 A vs D 在这个子集上的正确率效应在机制上为 0**；T0（810 次 / ≈¥95 / ≈2.5h）与 T2（704 次 / ≈¥82 / ≈3.3h）都只会在噪声里产出「CI 跨 0」。
4. **仪器上限（可复算）**：n=81 时最小可检出效应 ≈ **8.3pp**，而 96.3% 基线的天花板只有 **3.7pp**；再叠上第 1 条的二模态，这套基准在能力层上**不可测**。

**重开条件**（只有这两条，别在现模型加 r）：
- 换更弱模型，把基线压到 60–75% 后再重跑基线扫描与预注册；
- 自建 churn-heavy 长任务集（每一步的 shell 报错会级联），让 D 的作用通道真实存在。

下面的基线扫描记录、preregistration 与 selection 全部保留，作为「为什么没跑」的证据，不再作为待签字的缺口。

## 一句话结果

A 臂在 full 113 题上 **97/112 = 86.61%**（1 格判分器报错不可判分），逐题 p̂ 只有 97×1.00 与 15×0.00；**预先写定的 `p̂ ≤ 0.75` 只选出 15 题（<30 下限）**，故不硬凑：报告分布并给出替代阈值（推荐“维度=编程”44 题，扫描 p̂=0.773），把选择权与 r 的换算写进预注册交队长签字。

## 文件

| 文件 | 内容 |
|---|---|
| `baseline.json` | 逐题 p̂ / frac / 墙钟 / tokens / 费用 + 总量与完整性校验（0 重复格、0 缺题、0 重采样） |
| `selection.md` | 基线实测、p̂≤0.75 的 15 题清单、替代阈值 T1–T5 与代价、判分异常定位、leak_suspect 说明 |
| `preregistration.md` | 两臂定义、格子口径、两比例样本量表、K×r 换算与预算、主/次分析、判决规则、停止规则、冻结清单（44 题 / 15 题 ID） |
| `run.md` | 本次实际执行的命令、等价性说明、已知偏差、原始数据位置 |
| `analyze_baseline.py` | 生成 `baseline.json` 的脚本（只读 runs，不改 bench） |
| `stats_design.py` | 两比例样本量/换算复算脚本 |
| `config/` | `config.ab-baseline-scan.json`（由 `config.ab-a.json` 程序化派生） |
| `results/` | attempts ×6、results ×1、usage ×6 的副本（只读复核用） |
| `logs/stage1.log` | stage1 控制台日志（PowerShell 块缓冲，末尾含自动评分段） |

## 两个曾待签字的缺口（现已处置）

1. **太难子集**：`p̂≤0.75` 只有 15 题（<30）→ **已驳回**：这 15 题为噪声选样且无 D 作用通道（见上「结论」与 `failure-audit.md`），T0/T2/T3 均不执行。
2. **D 臂未落地（诊断有误，若重开需按此口径）**：`bench-scan` 查的是 `config.ab-d.json` 的 `D-agents-only`——那是 MC Clone 六臂里「只加 AGENTS.md」的臂，不是 D 因子。真正的 D 臂在实验 1：`../pwsh-slim-ablation/overlays/exp1-amp-100.patch.yml`（`description: true, promptSection: false, dispatch: false` + `pwsh-ab-eval` 插件）。原始记录如下：`config.ab-d.json` 的 `D-agents-only` 与 `A-original` **只有 `proxy_port` 不同**（`diff keys: ['proxy_port']`），`bench/overlays/` 也没有 AGENTS.md 注入层 → 按现状跑 A vs D 的 Δ 会构造性为 0，必须在开跑前补覆盖层 + `setup` 全绿 + dump diff 证明唯一差异。
