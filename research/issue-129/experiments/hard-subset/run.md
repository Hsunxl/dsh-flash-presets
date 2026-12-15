# 复跑命令（run.md）

本目录的所有数字都来自下面这条链路。`<bench>` = `D:/lib/dsh-bench-v1.3.1`。

## 0. 本次实际执行了什么（事实记录）

| 步骤 | 命令 | 状态 | 结果 |
|---|---|---|---|
| 1 | `.venv/Scripts/python.exe bench/bench.py --config config.ab-baseline-scan.json doctor` | 完成 | 3 项 ✘ 全是“work_root/state_root/dsh_home 在包目录下”的**已知隐患**（与既有 A-original 配置相同），不阻塞 |
| 2 | `.venv/Scripts/python.exe bench/bench.py --config config.ab-baseline-scan.json setup` | 全绿 | 13 条 FLASH OPERATING RULES、PTC 工具面、5 项 mustHave、保真=与合成配置一致、启动探针通过；通行证 `runs/_setup/verified_f58ddb815b96f918f220d2a5.json` |
| 3 | `.venv/Scripts/python.exe bench/bench.py --config config.ab-baseline-scan.json stage1 --suite full` | 113/113 `ok` | 33.4 min（04:55:26→05:28:51），6 并发槽；`grading=after` 因此在作答结束后**自动跑了 grade**（同一命令内） |
| 4 | 自动评分（stage1 内嵌） | 113 份已评、97 对、1 份 `grader_error` | 见 §4；`grade_runs.py` 退出码 1 → stage1 退出码 1（**不重试、不掩盖**） |
| 5 | `analyze_baseline.py` | 完成 | 生成 `baseline.json`（逐题 p̂/耗时/tokens/费用 + 完整性校验） |

总消耗：20,717,976 tokens（miss 911,024 / cache-hit 18,750,592 / out 1,056,360），按 config 高峰价 **CNY 11.0230**。

## 1. 关键等价性说明（**必读**）

`bench/runs/` 里已存在 `results_A-original_r0.jsonl`、`attempts_A-original_r0_p8701.jsonl` 等历史文件，直接沿用 `A-original` 会与既有 runs 同名/续跑混写。因此本次用**新臂标签 `A-baseline-scan`**，条件与 `A-original` **逐字段相同**（同一份 arm dict 深拷贝）：

```
arm identical (excl. name): True
diff keys: []           # profile / plugins / patches / proxy_port(8701) / preset / expect / preset_file 全部一致
```

差别只在这三处，且都**不构成实验条件**：① 臂名；② 本次实验 id 因此不同（`f58ddb815b96f918f220d2a5`，历史 A-original 记录不会被误复用）；③ `stages.stage1` 改成 rep_to=1 / slots_per_arm=1 + `slot_shards=6`（并发切分，不进实验 id）。

配置文件：`config/config.ab-baseline-scan.json`（由 `config.ab-a.json` 程序化派生，见 §3）。

## 2. 一键复跑（本次用过的确切命令）

```bash
cd D:/lib/dsh-bench-v1.3.1
# 1) 装置检查（可选，已知 3 项 ✘ 是包内路径隐患，不阻塞）
.venv/Scripts/python.exe bench/bench.py --config config.ab-baseline-scan.json doctor

# 2) profile/插件/预设 + 金丝雀/保真/启动探针（必须全绿才会发通行证）
.venv/Scripts/python.exe bench/bench.py --config config.ab-baseline-scan.json setup

# 3) 作答 113 题 × 1 遍（6 槽）；grading=after，所以作答结束后同一进程内自动评分
.venv/Scripts/python.exe bench/bench.py --config config.ab-baseline-scan.json stage1 --suite full

# 4) 如果第 3 步在评分段失败（例如 grader_error），可单独重评（会重写 results_*.jsonl 的对应格，注意会追加记录）
#    .venv/Scripts/python.exe bench/bench.py --config config.ab-baseline-scan.json grade --runs runs --experiment f58ddb815b96f918f220d2a5

# 5) 逐题统计（生成 baseline.json；--suite-file 用来核对 113 题是否缺题）
.venv/Scripts/python.exe -X utf8 D:/A_Whats_DSH/dsh-flash-presets/research/issue-129/experiments/hard-subset/analyze_baseline.py \
  --runs runs --experiment f58ddb815b96f918f220d2a5 --arm A-baseline-scan \
  --suite full --suite-file suites/full.json \
  --hard-suite-file suites/hardcore.json --clean-suite-file suites/clean27.json \
  --threshold 0.75 \
  --out D:/A_Whats_DSH/dsh-flash-presets/research/issue-129/experiments/hard-subset/baseline.json
```

## 3. 配置是怎么造出来的（可重放）

```python
import json, copy
src = json.load(open('<bench>/config.ab-a.json', encoding='utf-8'))
cfg = copy.deepcopy(src)
arm = copy.deepcopy(cfg['arms']['A-original'])          # 条件不变
cfg['arms'] = {'A-baseline-scan': arm}                  # 只换标签
cfg['base_arm'] = 'A-baseline-scan'
cfg['stages']['stage1'] = {'arms': ['A-baseline-scan'], 'rep_from': 0, 'rep_to': 1, 'slots_per_arm': 1}
cfg['stages']['stage2'] = dict(cfg['stages']['stage1'])
cfg['slot_shards'] = 6      # 单臂切成 6 个并发槽（不进实验 id，不影响统计）
cfg['max_parallel'] = 6
json.dump(cfg, open('<bench>/config.ab-baseline-scan.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
```

## 4. 已知异常与偏差（不重试、不掩盖）

1. **`stage1` 退出码 1**：113 份已全部作答并评分（97 对），但 `office-ssb-37462` 判分器报错 → `grade_runs.py` 返回 1 → `stage1` 返回 1。数据完整，退出码只反映这 1 格。
2. **`office-ssb-37462` 的 `grader_error`**：`ParseError('not well-formed (invalid token): line 2, column 2214')`；已用归档答卷复现：`openpyxl.load_workbook('runs/_logs/54faed5e9c5b/work/output.xlsx')` 抛同一错误。与 pwsh-slim-ablation 实验同一题同一现象（openpyxl 对 10 位十六进制 ARGB 的 `styles.xml` 不容忍）。**未重跑 grade 掩盖**；该格记为不可判分。
3. **`A-baseline-scan` 是标签替换**，不是第二个臂：见 §1。
4. **1 格 `leak_suspect`**：`code-poly-javascript-tournament`（`rid=638db2ffc3fc`，p̂=1.0）。源于 `config.ab-a.json` 把 `work_root/state_root/dsh_home` 放在包目录下的已知隐患（doctor 会 ✘），**不影响判分**，在子集外。
5. **日志缓冲**：stage1 的 stdout 走 PowerShell 重定向时有块缓冲，`logs/stage1.log` 会延迟落盘；实时进度改用 `wc -l runs/attempts_A-baseline-scan_r0_p*.jsonl` 观察，最终退出码由后台任务回传（`EXITCODE=1`，原因见第 1 条）。
6. **未做**：未删任何既有 runs、未改 bench 源码、未 git add/commit/push、未在 benchmark 里引入新 prompt。只新增 `config.ab-baseline-scan.json`（新文件）与本实验目录。

## 5. 原始数据位置（只读）

| 路径 | 内容 |
|---|---|
| `<bench>/runs/attempts_A-baseline-scan_r0_p{8701,8751,8752,8753,8754,8755}.jsonl` | 6 个槽的作答记录，共 113 条 |
| `<bench>/runs/results_A-baseline-scan_r0.jsonl` | 评分后的 113 条（逐题 `pass`/`frac`/`detail`/`wall_s`/`events`） |
| `<bench>/runs/usage_A-baseline-scan_r0_s{0..5}.jsonl` | 记账代理的逐请求 token/费用流水 |
| `<bench>/runs/_setup/verified_f58ddb815b96f918f220d2a5.json` | setup 全绿通行证 |
| `<bench>/runs/_setup/A-baseline-scan.dump.txt` | 该臂的合成配置 dump（金丝雀/保真输入） |
| `<bench>/runs/_logs/<rid>/` | 每题的工作目录（`move` 策略归档，含判分用的答卷） |
| 本目录 `results/` | 上述 attempts + results 的副本（便于独立复核，未脱敏：只含题号/元数据） |
| 本目录 `config/` | `config.ab-baseline-scan.json` 副本 |

## 6. 下一步（不在本任务范围）

按 `preregistration.md` 执行 A vs D-only 的确认性实验；开跑前必须先解决两处待签：① 太难子集选择（T0/T2/T3）；② D 臂覆盖层落地（现 `config.ab-d.json` 的 `D-agents-only` 与 A 除 `proxy_port` 外完全相同，未落地则 Δ 构造性为 0）。
