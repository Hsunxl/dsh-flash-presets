# 原始测试数据（公开版）

本目录是 issue #129 全部基准测试的原始记录，供复核 README 里引用的每一个数字。
**只做了标识脱敏，没有改动任何数值、分数、耗时、token 计数与判分结果。**

数据分两批：`clean29/` 是三臂正式对照（29 题 × 3 遍 × 3 臂 = 261 条），
`supplement/` 是机制层 F 臂的全量补跑（115 题 × 3 遍 = 345 条）。

## 脱敏规则

| 原始内容 | 替换为 | clean29 批次 | 补跑批次 |
|---|---|---:|---:|
| 本机网关地址与端口（`http://127.0.0.1:<port>`） | `<local-gateway>` | 612 | 345 |
| 网关名（大小写三种形式） | `gateway` / `Gateway` | 18 | 0 |
| 网关密钥环境变量名 | `GATEWAY_KEY` | 8 | 0 |
| 模型名前的渠道标识（斜杠 / 连字符两种形式） | 去掉，只留 `deepseek-v4-1-flash-1017` | 7,643 | 690 |
| 费用字段名里的渠道标识 | `channel_usd` / `channel_cny_7_25` | 10 | 0 |
| 独立出现的渠道名与「官方托管」表述 | 「第三方渠道」/「第三方渠道托管」 | 4 | 0 |
| 本机绝对路径（`D:/lib/...`） | `<bench-root>` / `<presets-src>` / `<presets-snapshot>` | 69 | 0 |
| 主机名（`DESKTOP-XXXXXXX`） | `<host>` | 261 | 345 |
| Windows 用户目录 | `C:\Users\<user>` | 11 | 15 |
| 对本人原话的直接引用 | 删除，只保留事实 | 3 | 0 |

硬凭据扫描：无 `sk-*` / `ghp_*` / `gho_*` / `AKIA*`；无邮箱、无手机号、无会话原文。
残留复扫：**0 处**（两批分别扫描，均无残留）。

## 数值保真验证

脱敏前后逐项比对，记录数 / 总 Token / `pass` 条数三项必须完全一致：

| 批次 | 文件 | 记录数 | 总 Token（`events.ev_total` 求和） | `pass=true` |
|---|---|---:|---:|---:|
| A-original | `clean29/results_A-original_r*.jsonl` | 87 → 87 | 28,054,770 → 28,054,770 | 77 → 77 |
| B-modified | `clean29/results_B-modified_r*.jsonl` | 87 → 87 | 31,423,846 → 31,423,846 | 78 → 78 |
| F-bg-slim 首跑 | `clean29/results_F-bg-slim_r*.jsonl` | 87 → 87 | 26,998,654 → 26,998,654 | 76 → 76 |
| F-bg-slim 补跑 | `supplement/results_F-bg-slim_rerun_r*.jsonl` | 345 → 345 | 63,535,351 → 63,535,351 | 292 → 292 |

补跑批次的逐 rep 保真明细在 [`supplement/fidelity.json`](supplement/fidelity.json)，
比对项包括 `task_n` / `rep_dist` / `status` / `unverified` / `ev_input` / `ev_cache_read` /
`ev_output` / `ev_total` / `wall_s` / `ts_min` / `ts_max`，全部相等。

所有 JSON / JSONL 均通过解析校验。

## 目录

```
data/
├── clean29/          # Clean29×3：三臂 results（评分权威源）+ attempts（pending 态）+ usage（逐请求 token）
├── supplement/       # F 臂全量补跑 115 题 × 3 遍 = 345 条（有通行证）+ 逐题表 + 保真明细
├── mc-clone/         # MC Clone v4.2 Track S：初测 / 六臂消融 / 修复后重测
├── baselines/        # 冻结基线 A-original-0.4.1-clean29.json
├── setup/            # setup 通行证、保真检查、配置 dump、profile 映射
├── configs/          # config.ab-{a..f}.json 六臂实验配置
├── overlays/         # 各臂实际生效的 preset 覆盖层
├── runs-meta/        # _gate.jsonl（门禁记录）、_map.jsonl（题号映射）
└── docs/             # 交接文档、实测数据、ab_audit.json 统计输出、失败归因
```

## 读数提示

- **`results_*.jsonl` 是评分权威源**；`attempts_*.jsonl` 是运行中 pending 态记录，未判分，不可用于统计成绩。
- **通过率只有一个口径**，即 `ab_audit.py` 里的 `eff_pass`：
  `structural_only` 的题（O06 / O08）看 `structural_pass`，其余题看 `frac >= 1.0`。
  不能直接读 `pass` 字段——那 23 条 `structural_only` 记录 `graded=false`，`pass` 恒为 `False`，
  直接用会把 A 臂从 83/87 压到 77/87。`ab_audit.py` 每次运行都会打印该口径的自检表。
- **`unverified` 分批次看**：
  F 臂首跑（`790ddb06…`，12-14）87 条全部 `unverified=true`，该实验 id 没有 setup 全绿通行证；
  F 臂补跑（`2a27204d…`，12-15）345 条全部 `unverified=false`，通行证齐全。
  两批不可混用，引用 F 臂成绩时必须注明是哪一批。
- 三臂 `environment_id` 相同，`resampled` / `retried` 均为 0。
- `usage_*.jsonl` 是逐次上游请求的 token 明细，可与 `results_*.jsonl` 的 `events` 汇总交叉核对。
- `docs/HANDOVER.md` 记录的是早期双臂口径的结论（通过率 91.1% vs 90.5%），与 README 里 Clean29×3 的 29 题口径不同，不可混比。

## 复现

`tools/ab_audit.py` 是本目录所有数字的唯一出处，口径写死在脚本里，不靠人工现算：

```bash
# 只用本仓库的公开数据复核（无需原始 bench）
python research/issue-129/tools/ab_audit.py --src published

# 用本机原始 bench 数据复核（结果必须与上面完全一致）
python research/issue-129/tools/ab_audit.py --src bench

# 重出 JSON / CSV 产物
python research/issue-129/tools/ab_audit.py --src bench --write
```

脚本会先核对每个 `experiment.id` 的记录数与登记值是否一致，不一致直接中止，
不会静默给出一个少了几条记录的数字。

