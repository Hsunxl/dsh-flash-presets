# 原始测试数据（公开版）

本目录是 issue #129 全部基准测试的原始记录，供复核 README 里引用的每一个数字。
**只做了标识脱敏，没有改动任何数值、分数、耗时、token 计数与判分结果。**

## 脱敏规则

| 原始内容 | 替换为 | 替换次数 |
|---|---|---:|
| 本机网关地址与端口（`http://127.0.0.1:<port>`） | `<local-gateway>` | 612 |
| 网关名（大小写三种形式） | `gateway` / `Gateway` | 18 |
| 网关密钥环境变量名 | `GATEWAY_KEY` | 8 |
| 模型名前的渠道标识（斜杠 / 连字符两种形式） | 去掉，只留 `deepseek-v4-1-flash-1017` | 7,643 |
| 费用字段名里的渠道标识 | `channel_usd` / `channel_cny_7_25` | 10 |
| 独立出现的渠道名与「官方托管」表述 | 「第三方渠道」/「第三方渠道托管」 | 4 |
| 本机绝对路径（`D:/lib/...`） | `<bench-root>` / `<presets-src>` / `<presets-snapshot>` | 69 |
| 主机名（`DESKTOP-XXXXXXX`） | `<host>` | 261 |
| Windows 用户目录 | `C:\Users\<user>` | 11 |
| 对本人原话的直接引用 | 删除，只保留事实 | 3 |

硬凭据扫描：无 `sk-*` / `ghp_*` / `gho_*` / `AKIA*`；无邮箱、无手机号、无会话原文。
残留复扫：**0 处**。

## 数值保真验证

三臂各 87 条记录，脱敏前后逐项比对：

| 臂 | 记录数 | 总 Token | `pass=true` 条数 |
|---|---:|---:|---:|
| A-original | 87 → 87 | 28,054,770 → 28,054,770 | 77 → 77 |
| B-modified | 87 → 87 | 31,423,846 → 31,423,846 | 78 → 78 |
| F-bg-slim | 87 → 87 | 26,998,654 → 26,998,654 | 76 → 76 |

所有 JSON / JSONL 均通过解析校验。

## 目录

```
data/
├── clean29/          # Clean29×3：三臂 results（评分权威源）+ attempts（pending 态）+ usage（逐请求 token）
├── mc-clone/         # MC Clone v4.2 Track S：初测 / 六臂消融 / 修复后重测
├── baselines/        # 冻结基线 A-original-0.4.1-clean29.json
├── setup/            # setup 通行证、保真检查、配置 dump、profile 映射
├── configs/          # config.ab-{a..f}.json 六臂实验配置
├── overlays/         # 各臂实际生效的 preset 覆盖层
├── runs-meta/        # _gate.jsonl（门禁记录）、_map.jsonl（题号映射）
└── docs/             # 交接文档、实测数据、统计脚本输出、失败归因
```

## 读数提示

- **`results_*.jsonl` 是评分权威源**；`attempts_*.jsonl` 是运行中 pending 态记录，未判分，不可用于统计成绩。
- 通过率有两种口径：`pass` 字段 vs `frac >= 1.0`（`ab_stats.py` 用后者）。两者差异已在 README 说明。
- `unverified: true` 表示该实验 id 没有 setup 全绿通行证（F 臂属于此类）；三臂 `environment_id` 相同，`resampled` / `retried` 均为 0。
- `usage_*.jsonl` 是逐次上游请求的 token 明细，可与 `results_*.jsonl` 的 `events` 汇总交叉核对。
- `docs/HANDOVER.md` 记录的是早期双臂口径的结论（通过率 91.1% vs 90.5%），与 README 里 Clean29×3 的 29 题口径不同，不可混比。

## 复现

```bash
python ab_stats.py          # 重出统计与图表
bash run-clean29-ab.sh      # 重跑 F 臂单变量对照
```
