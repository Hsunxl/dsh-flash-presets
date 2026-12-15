# 预注册（pre-registration）：机制层能否提升能力 —— A vs D-only，太难子集，δ=10pp

- 版本：v1（2026-12-16 05:44，写于**任何 D 臂数据产生之前**）
- 上游：issue #129 收尾主张 B（太难子集基线扫描 + 预注册，任务 t-b）
- 基线证据：`baseline.json` / `selection.md`（A 臂 full 套 113 题 × 1 遍，`experiment_id=f58ddb815b96f918f220d2a5`）
- 目的：把“机制层是否提升能力”从**数学上不可能给结论**（clean27/29 上 78/81=96.3%，n=81 最小可检出 ≈8.3pp，天花板仅 3.7pp）换成一台**有分辨率的仪器**。

## 1. 命题、假设与判定方向

- 命题：在不加任何路由/persona 规则提示的前提下，机制层改动（D 臂）能否提升任务通过率。
- 主假设（双侧）：
  - H0：`Δ = p_D − p_A = 0`
  - H1：`Δ ≠ 0`
- 效应量定义：`Δ` = 通过率之差（百分点），极小有意义效应 **δ = 10pp**。
- 检验水平：**α = .05（双侧）**；目标功效：**1−β = .80**。
- 先验方向：机制层过去在**成本/路由行为**上有收益、在**正确率**上没有可测收益（pwsh-slim-ablation 八臂消融：全部臂 88.8–96.3%，配对 CI 除 amp-001 外全跨 0）。因此本次不预设方向，若出现 D < A 也按双侧规则判“明确有害”。

## 2. 两臂定义（只跑两臂）

| 臂 | 定义 | preset / 覆盖层 | 相对 A 的差异 |
|---|---|---|---|
| **A**（对照） | A-original：lean-a-original，**0 条额外路由 prompt** | profile `bench-fl`、preset `flash-lean-ptc-v3`、patches `overlays/lean-a-original.patch.yml` + `overlays/enable-fl-bash.patch.yml`，+ 公共 `overlays/common.patch.yml` | 基准 |
| **D-only**（处理） | 只加 AGENTS.md 的机制臂（历史 D 臂语义） | 同上 + **D 臂自己的 AGENTS.md 覆盖层** | 仅 AGENTS.md 注入这一处差异 |

其它条件两臂完全一致：模型 `mistral/deepseek-v4-1-flash-1017`、`reasoning_effort=max`、DSH `0.3.0-rc.2`、网关 `127.0.0.1:3425`、`isolation=env`、`permission_mode=danger-full-access`、`block_network_env=true`、`seed=20261103`、同一题序（`stagger_arms` 只错开起点）。

> ⚠ **前置阻断项（必须在开跑前解决，否则本预注册不可执行）**：`config.ab-d.json` 当前的 `D-agents-only` 臂与 `config.ab-a.json` 的 `A-original` **除 `proxy_port` 外逐字段相同**（`diff keys: ['proxy_port']`），`bench/overlays/` 里也没有任何 AGENTS.md 注入覆盖层。也就是说 D 臂此刻并未被实现，按现配置跑 A vs D 的 Δ 会**构造性地为 0**。开跑前必须：① 落地 D 覆盖层（内容、注入点、`expect.mustHave` 断言全部写死）；② 用 `bench.py setup` 让两臂金丝雀/保真/启动探针全绿；③ 用 `--dump-config` 的 diff 证明两臂的**唯一差异**就是该覆盖层（该项作为装置检查写进判分前的门禁）。

## 3. 主指标与格子

- 主指标：**通过率**。一格 = `题 × 遍`，`pass = frac ≥ 1.0`（与 bench 现有口径、与动态基线一致）。
- 分母：**可判分格**。`grader_error` / `leak_blocked` / `provider_error` 等不可判分格不进分母，且必须逐条列出（不得静默丢弃）。
- 不使用“平均 frac”作主指标（部分给分会让 δ=10pp 的语义漂移）；`mean_frac` 仅作次要描述。
- 子集固定为 `题数 K` 道（见 §4 选择规则），两臂跑同样的 K 道题、同样的 r 遍；题目清单在 §8 冻结，**开跑后不得增删**。

## 4. 太难子集（这一步的产出）与选择规则

预先写定的规则：`p̂ ≤ 0.75`（r=1，p̂∈{0,1}）→ 实测入选 **15 题（13.3%）**，低于任务书 30 的下限，故按约定**不硬凑**，报告分布并给替代阈值（详见 `selection.md` §3）。可选方案与代价：

| 方案 | K | 扫描 p̂ | 题簇 | 备注 |
|---|---:|---:|---|---|
| T0 p̂≤0.75 | 15 | 0.000 | 少 | 需 r≈27（p1 取乐观 0.0 也需 r≈16），格数同价但簇少 |
| **T2 维度=编程（推荐）** | **44** | **0.773** | **44** | 已在扫描内，无需补扫；p̂ 落在可测区间 |
| T3 T0 ∪ 57 候补题补扫 | 15+k | 未知 | 中 | 多 57 次作答（≈¥5.6）后才知 k |

**本预注册以 T2（K=44，编程维度全量）为默认设计**，并在 §11 留一张“子集选择签字表”：若队长改选 T0 或 T3，只需签 K 与清单，r 从下表直接取，其余口径不变。

选择规则的两条硬约束：

1. 选择单位是**既有维度标签**（编程 44 题整体），不是逐题挑结果；T0 那种逐题挑法（单遍 0/1）会有“赢家诅咒”——真实 p 高的题也会因一次失手入选，因此**设计不得假设 p̂=0**，功效按 §5 的保守 p1 算。
2. 子集确定后**不再按任何新数据改口径**；D 臂数据一律不在选择阶段使用。

## 5. 样本量（两比例公式，可复算：`stats_design.py`）

两比例（合并方差）每臂所需格数：

```
n_arm = [ z_{1-α/2}·√(2·p̄·(1-p̄)) + z_{1-β}·√(p1(1-p1)+p2(1-p2)) ]² / (p2-p1)²
p1 = A 臂真实通过率, p2 = p1 + δ, p̄ = (p1+p2)/2, δ = 0.10, α = .05 双侧, 1-β = .80
```

| p1（A 臂） | p2 | 每臂格数 | 向上取整 |
|---|---:|---:|---:|
| 0.00 | 0.10 | 73.4 | 74 |
| 0.10 | 0.20 | 199.0 | 199 |
| 0.20 | 0.30 | 293.2 | 294 |
| 0.30 | 0.40 | 355.9 | 356 |
| 0.40 | 0.50 | 387.3 | 388 |
| 0.45 | 0.55 | 391.3 | **392（最坏）** |
| 0.50 | 0.60 | 387.3 | 388 |
| 0.60 | 0.70 | 355.9 | 356 |
| 0.70 | 0.80 | 293.2 | 294 |
| 0.773 | 0.873 | 227.8 | 228（T2 点估计） |

**设计点（T2）**：扫描 p̂=0.773（34/44），1 次扫描的二项标准误 ±6.3pp；取偏保守的下界 **p1=0.65–0.70 → 每臂 294–329 格**，取 **r=8**：44×8 = **352 格/臂 ≥ 329**，功效 ≥0.80 覆盖整个合理区间；即使 p1 真落在最坏 0.45，352 格也接近 392 的下限（功效 ≈0.77），由 §6 的次要分析兜底并如实报告。

换算表（两臂总作答数 = 2·K·r）：

| K | p1=0.30（356） | p1=0.45（392） | p1=0.70（294） | 推荐 r | 两臂总次数 | 预算（¥0.117/次） | 6 槽墙钟（≈100s/次） |
|---:|---|---|---|---:|---:|---:|---|
| 15（T0） | r=24 | r=27 | r=20 | 27 | 810 | ≈¥95 | ≈3.8 h |
| 16（T1） | r=23 | r=25 | r=19 | 25 | 800 | ≈¥94 | ≈3.7 h |
| **44（T2）** | r=9 | r=9 | r=7 | **8** | **704** | **≈¥82** | **≈3.3 h** |
| 43（hardcore，备用） | r=9 | r=10 | r=7 | 10 | 860 | ≈¥101 | ≈4.0 h |
| 57（T3 上界） | r=7 | r=7 | r=6 | 7 | 798 | ≈¥93 | ≈3.7 h |

说明：单次费用用本次扫描中**失败题**的实测均值 ¥0.117（失败题更贵：15 题 ¥1.75），墙钟用编程题实测均值 ≈100 s（本次全库 mean 66 s、median 42 s、max 806 s）。预算与时长是估算，不是承诺。

**固定 N，不做期中分析**：两臂各跑满 `K × r` 格再判。禁止“看到趋势就停/加遍数”。

## 6. 分析计划

- **主要分析**（预先指定，唯一可用于主判决）：格级两比例 z 检验（合并方差），双侧 α=.05；效应量 `Δ = p̂_D − p̂_A`，并给 95% CI（Wilson/Newcombe 混合法，或 bootstrap 百分位，二者写死其一：**用 Newcombe 混合法**）。
- **次要分析**（必须报告，不用于翻转主判决）：
  1. **题簇配对 bootstrap**：以 44 个题为重采样单位（同一题的 r 遍整簇带走），配对到题，10,000 次重采样，报 95% CI（这是对“同一题多遍相关”的正确处理）。
  2. **McNemar 精确检验**：按 `题×遍` 配对（同题同遍），报不一致格的臂间方向与精确 p。
  3. 逐题表：每题的 `p̂_A / p̂_D / Δ` 与 8 遍里的翻转情况（只作描述）。
  4. 成本与时长：tokens（miss/hit/out）、CNY、墙钟 mean/median/max（按臂、按题）。
  5. 装置检查：两臂 `--dump-config` 的 diff 只有 D 覆盖层；两臂 `tool_stats` 的实际工具面；`leak_suspect`/`unverified`/`resampled` 计数（必须为 0，除注明者）。
- 多重比较：主分析只有一个对比（A vs D-only），无多重校正；上述次要分析**一律标注为探索性**。

## 7. 判决规则（写死，不允许事后调整）

设 `Δ̂` 为格级点估计、`CI95` 为其 95% 置信区间（Newcombe），α=.05 双侧：

| 条件 | 判决 | 允许的表述 |
|---|---|---|
| z 检验 p < .05 且 `Δ̂ ≥ +10pp` | **提升成立** | “机制层在主指标上带来 ≥10pp 的可测提升（A vs D-only，K=44×r=8）” |
| z 检验 p < .05 且 `Δ̂ ≤ −10pp` | **明确有害** | “机制层带来 ≥10pp 的下降” |
| z 检验 p < .05 但 `|Δ̂| < 10pp` | **统计显著、未达实际阈值** | 只能说“有差异”，不得说“提升/有害” |
| z 检验 p ≥ .05 且 `CI95` 上界 < +10pp | **可排除 ≥10pp 的提升** | “在本次设计下可排除 ≥10pp 的提升”（这是本次仪器最有价值的结论形态） |
| z 检验 p ≥ .05 且 `CI95` 上界 ≥ +10pp | **证据不足（仪器分辨率不够）** | 只能说“未测出差异”，禁止说“无差异/等价” |
| 题簇 bootstrap 与格级结论不一致 | 降级为**弱信号** | 必须同时给出两个 CI，并写明“簇级不稳健” |

任何判决都必须与 `selection.md`/`baseline.json` 的原始数据、`baseline_scan` 的实验 id 一起引用；不得只用百分比。

## 8. 冻结清单

### 8.1 T2 子集（K=44，维度=编程，来自本次 113 题扫描）

```
c
o
d
e
-
l
c
b
-
3
7
0
8


c
o
d
e
-
l
c
b
-
3
7
3
3


c
o
d
e
-
l
c
b
-
3
7
3
7


c
o
d
e
-
l
c
b
-
3
7
3
9


c
o
d
e
-
l
c
b
-
3
7
4
4


c
o
d
e
-
l
c
b
-
3
7
7
9


c
o
d
e
-
l
c
b
-
3
7
9
3


c
o
d
e
-
l
c
b
-
a
b
c
3
8
7
_
c


c
o
d
e
-
l
c
b
-
a
b
c
3
8
9
_
e


c
o
d
e
-
l
c
b
-
a
b
c
3
9
0
_
c


c
o
d
e
-
l
c
b
-
a
b
c
3
9
0
_
f


c
o
d
e
-
l
c
b
-
a
b
c
3
9
1
_
f


c
o
d
e
-
l
c
b
-
a
b
c
3
9
3
_
e


c
o
d
e
-
l
c
b
-
a
b
c
3
9
4
_
b


c
o
d
e
-
l
c
b
-
a
b
c
3
9
4
_
e


c
o
d
e
-
l
c
b
-
a
b
c
3
9
5
_
b


c
o
d
e
-
l
c
b
-
a
b
c
3
9
6
_
f


c
o
d
e
-
l
c
b
-
a
b
c
3
9
6
_
g


c
o
d
e
-
l
c
b
-
a
b
c
3
9
7
_
c


c
o
d
e
-
l
c
b
-
a
b
c
3
9
8
_
f


c
o
d
e
-
l
c
b
-
a
b
c
4
0
0
_
a


c
o
d
e
-
l
c
b
-
a
r
c
1
9
4
_
c


c
o
d
e
-
l
c
b
-
a
r
c
1
9
5
_
b


c
o
d
e
-
p
o
l
y
-
j
a
v
a
s
c
r
i
p
t
-
c
o
n
n
e
c
t


c
o
d
e
-
p
o
l
y
-
j
a
v
a
s
c
r
i
p
t
-
f
o
o
d
-
c
h
a
i
n


c
o
d
e
-
p
o
l
y
-
j
a
v
a
s
c
r
i
p
t
-
p
r
o
m
i
s
e
s


c
o
d
e
-
p
o
l
y
-
j
a
v
a
s
c
r
i
p
t
-
r
e
s
i
s
t
o
r
-
c
o
l
o
r
-
t
r
i
o


c
o
d
e
-
p
o
l
y
-
j
a
v
a
s
c
r
i
p
t
-
t
o
u
r
n
a
m
e
n
t


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
b
o
t
t
l
e
-
s
o
n
g


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
d
o
t
-
d
s
l


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
g
r
a
d
e
-
s
c
h
o
o
l


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
g
r
e
p


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
p
a
a
s
i
o


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
p
o
v


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
r
e
a
c
t


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
r
e
s
t
-
a
p
i


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
s
c
a
l
e
-
g
e
n
e
r
a
t
o
r


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
v
a
r
i
a
b
l
e
-
l
e
n
g
t
h
-
q
u
a
n
t
i
t
y


c
o
d
e
-
r
e
p
o
-
a
c
l
-
0


c
o
d
e
-
r
e
p
o
-
c
a
c
h
e
-
0


c
o
d
e
-
r
e
p
o
-
l
e
d
g
e
r
-
0


c
o
d
e
-
r
e
p
o
-
m
i
g
r
a
t
e
-
0


c
o
d
e
-
r
e
p
o
-
q
u
e
r
y
-
0


c
o
d
e
-
r
e
p
o
-
s
c
h
e
d
u
l
e
r
-
0
```

### 8.2 T0 子集（K=15，p̂≤0.75，供签字时对照）

```
c
o
d
e
-
p
o
l
y
-
j
a
v
a
s
c
r
i
p
t
-
f
o
o
d
-
c
h
a
i
n


c
o
d
e
-
p
o
l
y
-
j
a
v
a
s
c
r
i
p
t
-
p
r
o
m
i
s
e
s


c
o
d
e
-
p
o
l
y
-
j
a
v
a
s
c
r
i
p
t
-
r
e
s
i
s
t
o
r
-
c
o
l
o
r
-
t
r
i
o


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
d
o
t
-
d
s
l


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
g
r
a
d
e
-
s
c
h
o
o
l


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
p
a
a
s
i
o


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
p
o
v


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
r
e
a
c
t


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
r
e
s
t
-
a
p
i


c
o
d
e
-
p
o
l
y
-
p
y
t
h
o
n
-
s
c
a
l
e
-
g
e
n
e
r
a
t
o
r


l
o
n
g
-
c
h
a
i
n
-
1
0
-
0


l
o
n
g
-
l
b
2
-
6
6
e
c
e
9
5
8
8
2
1
e
1
1
6
a
a
c
b
1
d
f
0
4


l
o
n
g
-
l
b
2
-
6
6
f
5
9
9
e
f
8
2
1
e
1
1
6
a
a
c
b
3
4
0
9
9


l
o
n
g
-
l
b
2
-
6
6
f
7
8
e
c
f
b
b
0
2
1
3
6
c
0
6
7
c
2
f
1
2


o
f
f
i
c
e
-
s
s
b
-
5
0
4
8
6
```

### 8.3 排除项

- `office-ssb-37462`：本次 `grader_error`（openpyxl ParseError，已用归档答卷复现），**不进任何子集**，除非判分器先修好。

## 9. 停止规则与中止规则

**必须中止整个实验（不是“少分析一点”，而是直接停、报告，不得用局部数据凑结论）**，遇到任一条：

1. 任一臂 `bench.py setup` 未全绿（金丝雀/保真/启动探针），或两臂 `--dump-config` 的 diff 不止 D 覆盖层。
2. 网关 `http://127.0.0.1:3425` 不通（`/v1/models` 非 200）或上游熔断暂停累计 > 15 min。
3. 任一臂不可判分格（`grader_error` 等）> 3% 的格（K=44, r=8 时 >10 格）。
4. 任一臂 `timeout`/`exit*`/`provider_error` 等无效失败 > 10% 的格（>35 格）；这类格按 ITT 记为失败，**禁止 retry 重抽**（重抽只会抬高正确率）。
5. 发现两臂任一条件不一致（模型/档位/DSH 版本/网关/隔离/题面指纹 `task_sha`）。
6. 需要改 δ/α/power/子集/口径才能“跑出结果”。

正常结束条件：两臂各 `K × r` 格全部有记录（不可判分格除外），且 `duplicate_cells = 0`。

## 10. 不得中途改口径

- 开跑后**不得**改动：主指标定义、δ、α、power、子集清单、r、停止/判决规则、主要分析的检验方法。
- 允许且必须记录的中途事件：环境故障、判分器报错、上游 5xx、时长超预算而**停机**（停机不等于允许改口径）。
- 所有偏离写进 §11 表格，并在最终报告里逐条列出；**偏离不得进入数字**（即：不能“因为偏离所以换个算法”）。
- 若最终发现原设计不可执行（例如 D 臂无法落地），结论只能是**“未执行/未验证”**，不得退化成“没差异”。

## 11. 变更记录（append-only）

| 时间 | 变更 | 原因 | 影响 |
|---|---|---|---|
| 2026-12-16 05:44 | v1 建立 | 基线扫描完成（A 臂 full 113×1） | 无（本预注册先于任何 D 臂数据） |
| — | 待签：子集选择（T0/T2/T3） | 15 < 30 下限 | 只需签 K 与清单，r 由 §5 表取 |
| — | 待签：D 臂覆盖层落地 | 现 `config.ab-d.json` 与 A 除端口外无差异 | 未落地则实验不可执行 |
