## 补充：把本议题拆成 5 个可独立评估的命题（不请求合并）

你上次说「内容较多，需要先评估一下」。这条评论只做三件事：把正文拆成可以**分别判断**的单元；给每个单元补上独立证据与公开入口；把已经作废的口径、未验证项和我自己否掉的部分标清楚。**不主动开 PR**，你需要哪条我们再单独展开。

---

### 一、命题总表

| 编号 | 命题 | 层级 | 改动面 | 独立证据 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| **P1** | **后台机制引入**：`fl_bash` 的 `run_in_background` 对接 `ctx.jobs`（含 5 分钟前台红线、复用待命池、`OUTPUT_SCHEMA` 兼容、400 ms 排空兜底） | 运行时 | `plugins/flash-sh/lib/index.js`（+311）、`standby.js`（+13） | Clean29×3 F 臂 | 无 |
| **P2** | **`pwsh` 工具摩擦清除**：与 `fl_bash` 共存时收窄 `pwsh` 描述、去掉 `ls` / `git status` 示例 | 运行时（工具描述层） | 新增 `lib/pwsh-slim.js`、`lib/core.js` 接线 | 87 次逐题 `pwsh` 调用明细 | 无 |
| **P3** | **运行期新鲜度机制**：`agent/pre-step` 从权威 `ctx.jobs` 重取活跃作业 + `agent/turn-stopping` 熔断门禁（`bg-job-guard`） | 运行时（生命周期） | 新增 `lib/bg-job-guard.js` | 13 项集成测试第 4 组 | 需要 P1 |
| **P4** | **预设文本纪律**：`TASK TIER` / `SHELL ROUTING & RUN_CODE` / `FRESHNESS` / `FRONT DOOR` 四段 + 4 处注记 | 预设文本 | 两份 `presets/*.patch.yml` + 合成物 | 六臂正交消融（结果**不支持**合入） | 与 P1–P3 无代码依赖 |
| **P5** | **宿主侧进程托管**（另仓）：进程树原子托管、崩溃后可证清空、内核卡顿归因 | 宿主 / 原生 | 不在本仓库范围 | 12 道真进程门禁 | 另仓，与 P1 同一 `ctx.jobs` 接缝 |

---

### 二、逐条

#### P1 后台机制引入（本议题主线）

- **改什么**：`run_in_background` 参数接 `ctx.jobs`；参数说明里写死「预估 5 分钟内完成的命令必须前台跑（可把 `timeoutMs` 提到 300000–600000）」；后台同样走 `StandbyPool` / `SandboxedStandbyPool`，沙箱模式预备 `confine` 回退不降级；`OUTPUT_SCHEMA` 升 `oneOf` 保持前台结构兼容；退出后 400 ms 管道排空兜底，防 Windows 下孙进程攥住写端导致 `close` 不结算。
- **证据**（F 臂 = A 臂 persona，配置 `patches: [lean-a-original, enable-fl-bash-bg-slim]`，0 条新增规则）：`run_in_background` 误用 **1 次（报错）→ 0 / 561**；同批 87 次/臂里，F 相对 A **总 Token −3.76%、总费用 −5.00%、净耗时 −6.68%、单答中位 −2.92%、输出 −4.42%**（这批合并数字由 P1+P2 同时开启测得，不能单独归因给 P1）。集成测试 13 项：完整快照 13/13，0.4.1 基线 10 通过 + 3 跳过（跳过的是当时不存在的 acceptance-gate 特性，未让空 emit 假通过）。
- **边界**：F 臂实测用的 `fl-bash` 比最终归档版少 61 行——排空兜底是跑完基准后补的，**只有单测/集成测试，没有基准成绩**；`ctx.jobs` 缺失时明确报错、不静默降级；正确率**没有可测提升**（首跑 82/87、补跑 81/87，这个样本量分辨不出 1–2 个百分点，既不能说降也不能说平）。

#### P2 `pwsh` 工具摩擦清除

- **改什么**：Windows 作用域下检测到 `fl_bash` 与 `pwsh` 共存时，运行期收窄 `pwsh.description`（聚焦注册表 / 服务 / WMI / COM / .NET），移除 `ls` / `git status` 示例；卸载或移除 `fl_bash` 时自动还原；`DSH_FLASH_PRESETS_PWSH_SLIM=0` 可关。
- **证据**：87 次/臂的逐次工具调用记录里，原版 `pwsh` 调用 **47 / 590（7.97%），其中常规脚本/文件/构建命令误选 36 次**；新版 **14 次（2.43%），常规误选 0**，剩下 14 次逐条日志确认全是 Windows 原生 COM/OCR（`New-Object -ComObject Excel.Application`、`ocr.ps1`）。逐题明细：7 题有变化（如 `office-ssb-33722` 14→0、`office-ssb-37462` 17→4、`O08` 0→10 全为 OCR），其余 22 题两臂完全一致。
- **边界**：这是工具描述层改动，属「让模型选对工具」，不改任何行为契约；只在 win32 且检出 `fl_bash` 时生效；宿主若重写 `pwsh` 工具定义，需要重新验证。

#### P3 运行期新鲜度机制（针对 0.25 早期压缩叠加）

- **改什么**：`agent/pre-step` 从权威 `ctx.jobs` 实时列出 `running`/`stopping` 作业——无活跃作业时 0 字节；仅在集合变化 / 新回合 / 压缩后追加离散 `<system-reminder>`，不含秒级计时器（不破坏前缀缓存），作业结算后立即停发。`agent/turn-stopping` 加熔断门禁（`maxRounds: 2`）：模型遗忘活跃后台直接交差时提醒 `job_output` / `job_kill` 或显式点名移交；最终回复里已包含全部活跃 `jobId` 则直接放行。`DSH_BG_JOB_GUARD=0` 可关。
- **证据**：集成测试第 4 组覆盖「空闲 0 开销 / 压缩后重注 / 结算去脏 / 门禁触发与显式 jobId 放行」。这一条我**没有对照组基准**，只能给行为测试——它的收益是「防遗忘」而非「提分」，如实标注。
- **边界**：需要 P1 先有真实后台作业；`ctx.on` 未加保护，宿主缺少 `agent/*` 事件时该子插件 mount-failed（会记录状态，其余功能不受影响）。

#### P4 预设文本纪律（我自己否掉的这条）

- **改什么**：`TASK TIER`（长程任务先规划）、`SHELL ROUTING & RUN_CODE`（`fl_bash` 管常规、`pwsh` 管 Windows 原生）、`FRESHNESS`（动态状态实时重取）、`FRONT DOOR / VERIFICATION`（状态只凭可验证证据）+ 规则 2/4/8/10 注记。
- **诚实结论**：六臂正交消融里 A/B/C/D 四臂**全是 100 分**，只留 FRESHNESS 的 E 臂 69.14（缺 G2）；preset 与 `AGENTS.md` 叠加（B 臂）分数没涨，工具报错反而 14 → 32、Token +11.98%。所以这条是「文本纪律与可复现性」，**不是可测收益**；它对应的 PR #117 已经关闭。如果以后要重启，按 `CONTRIBUTING.md` 先开 issue 讨论冻结文本的动机，不带数字承诺。

#### P5 宿主侧进程托管（另仓，供后续方向参考）

- 背景：`ctx.jobs` 定义的是抽象 `JobRegistry`，宿主侧「结束卡死不等于子进程消失」的缺口仍在（Discussion #9515 里点名的那个 seam）。另起了一个仓库 <https://github.com/Hsunxl/dsh-win-jobd>：用 Job object（`KILL_ON_JOB_CLOSE`、无 breakaway）做原子托管、崩了也能用 `(pid, process_seq, creation_time)` 对账后**证明进程树为空**，并给内核级卡顿归因（CPU/IO、句柄、监听端口、`input_required`、日志模板 livelock）。
- 证据：Rust 338 测试、adapter 164 测试、12/12 真进程门禁（含 50 并发 EOF、崩溃对账、输出配额、ConPTY、退出码托管 180/180、事件流完整性）全通过。
- 边界：**不属于本仓库范围**，跨仓且依赖 Windows 原生层；这里只作为 P1/P3 之上「谁来回收进程」的一层参考，评审面在它自己的仓库。

---

### 三、口径与作废声明（避免后续被误引）

1. **旧的 MC Clone `75.35` 作废**：那是初测阶段评测脚本并行跑 CI 误报 + A 臂被 22 轮硬截断时的数。修复脚本、续跑 A 臂到 T30 后，A-original 是 **100.00**（30 回合 / 716 步）。任何「四段规则让 A 臂从 75.35 涨到 100」的说法都不要再用——**这个对比我撤回**。
2. **F 臂两批次不可混用**：首跑 87 条 `unverified=true`（实验 id 无 setup 全绿通行证，显式放行），补跑 345 条 `unverified=false`（通行证齐全）；同题同遍 82 vs 81 属采样波动。
3. **两套基准不跨表**：Clean29×3 与 MC Clone v4.2 Track S 各自判读，不做跨表混比。
4. **费用口径**：一律按官方高峰公开价（未缓存输入 ¥2/M、缓存命中 ¥0.04/M、输出 ¥8/M）从真实 token 重算，消除时段折扣与渠道差异。

---

### 四、可复现入口（全部公开、已脱敏）

- 探索历程（含作废、自我否定、被丢弃提交的恢复）：<https://github.com/Hsunxl/dsh-flash-presets/blob/main/research/issue-129/README.md>
- 原始数据 87 个文件（`results_*` 评分源、`usage_*` 逐次 token、`attempts_*` 未判分态、六臂 `overlays/`、基线快照）：<https://github.com/Hsunxl/dsh-flash-presets/tree/main/research/issue-129/data>
- 13 项集成测试（34 处断言）：<https://github.com/Hsunxl/dsh-flash-presets/blob/main/research/issue-129/test_three_features.mjs>
- 宿主侧托管：<https://github.com/Hsunxl/dsh-win-jobd>
- 脱敏口径：本机网关 → `<local-gateway>`、渠道标识去掉、绝对路径 → `<bench-root>`、主机名 → `<host>`；**只替换标识、未改任何数值**，三臂各 87 条脱敏前后记录数 / 总 Token / `pass` 条数逐项一致，硬凭据扫描 0 命中。

---

### 五、建议的评估顺序

**P2（最小、纯描述层、零 prompt）→ P1（运行时核心）→ P3（依赖 P1）→ P4（冻结文本，先开 issue）→ P5（另仓/上游讨论）。**

P1 与 P2 无代码依赖、可各自独立评审；P3 依赖 P1；P4 我明确不建议现在合入；P5 不在本仓库范围。你只想先看一条的话，我建议从 P2 开始——它改动最小、收益最直接、且完全不碰 persona 与既有规则文本。