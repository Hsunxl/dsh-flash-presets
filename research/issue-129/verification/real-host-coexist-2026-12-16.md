# §7.3 补验：真实宿主 dsh-context 0.95.3 + dsh-flash-presets 0.4.2 共存（2026-12-16）

> 范围：隔离 `DSH_HOME` 的真实 DSH 0.3.0-rc.2 安装 + 读取本机真实会话数据；不修改活的 `%USERPROFILE%\.dsh\profiles\*`，不写入其他用户目录。
> 结果分级：**PASS（真实宿主）** / **UNVERIFIED（没有条件）**。没有成功的模型调用；一次 headless 尝试在模型调用前因缺凭据失败。

## 1. 结论表

| 项目 | 证据 | 结果 |
|---|---|---|
| dsh-context + 本包在真实 DSH 0.3.0-rc.2 同时安装 | 隔离 profile `verify`；`dsh plugin --profile verify add ...` 三次 exit 0 | **PASS**：`package.json` 依赖与 bundles 同时含 `dsh-context@0.95.3`、`dsh-flash-presets`（本地 tgz）、`@deepseek-ai/dsh-headless@0.3.0-rc.2` |
| 双插件组合 `--dump-config` | `DSH_HOME=<隔离目录> dsh --profile verify --dump-config` | **PASS**：exit 0；1149 行，插件 id 111 个，重复 id 0，`dsh-context` 1 次、`fl-bash` 1 次；不区分大小写搜索 `error|warn|duplicate|conflict` 为 0 行 |
| 双插件真实启动 | headless 探针 `Reply with exactly OK.` | **启动 PASS，模型调用未完成**：宿主产生 session、`turn_start`、`step_start`、`step_end`、`turn_end`；随后因隔离 `DSH_HOME` 无 API key 报 `MISSING_CREDENTIAL`（exit 1），没有模型返回 |
| 真实宿主事件监听顺序 | 未插桩 | **UNVERIFIED**：只核对了组合配置与插件 id，未测运行时 hook 实际触发顺序 |
| 前缀缓存（默认空 prefix/suffix） | 本机真实会话 usage + dsh-context 持久化 `contextTimeline.cost` | **观测值**：桌面 profile 活跃会话 97.61%；另两个 2026-12-16 会话 96.63% / 98.90%。这是观察数据，不是受控 A/B |
| 前缀/后缀**非空**时真实命中率 | 未完成真实模型调用 | **UNVERIFIED**：隔离 `DSH_HOME` 缺凭据；未复制或读取用户 `.env`（被安全策略阻断，未绕过） |
| dsh-context 真实面板对 `fl_bash` 的计数 | 2026-12-16 持久化 `overview-cache.v3` 两个会话 + 源级白名单 | **已取到真实数字**：`toolTally.fl_bash` 分别 86、22（211 个概览条目 `fl_bash>0`）；但 `programTally` 无 `fl_bash`。白名单漏的是**命令/程序细分**，不是工具调用总数 |

## 2. 共存安装与启动：精确命令与结果

在隔离 `DSH_HOME`（`D:\A_Whats_DSH\dsh-verify-home-v2`，全新目录；`TEMP`、npm/pnpm cache 均指向该 D: 隔离目录）执行：

```powershell
npm pack --pack-destination D:\A_Whats_DSH\dsh-verify-pack-v2   # exit 0; dsh-flash-presets-0.4.2.tgz
dsh plugin --profile verify add dsh-context@0.95.3                # exit 0
dsh plugin --profile verify add <tgz>                             # exit 0
dsh plugin --profile verify add @deepseek-ai/dsh-headless@0.3.0-rc.2  # exit 0
dsh --profile verify --dump-config                                # exit 0
```

- 打包时主仓库 HEAD：`fa95b6472dd87a7896a5c40c42333947ac2d8284`；tgz SHA-256：`d228b2347fafde98638dd3efb52dc08cdcc99073456fff6c0aeed48b3d18a055`。
- 隔离 profile 的 `package.json` bundles 顺序：`@deepseek-ai/dsh-base`、`dsh-context`、`dsh-flash-presets`、`@deepseek-ai/dsh-headless`。依赖：`dsh-context@0.95.3`、本地 `dsh-flash-presets`（tgz）、`@deepseek-ai/dsh-headless@0.3.0-rc.2`。
- `--dump-config` 最终 dump（加 headless 后）：1149 行；`^- id: ` 匹配 111 个 id；Group-Object 重复 0；`dsh-context` 与 `fl-bash` 各 1；`error|warn|duplicate|conflict` 0 行。
- 真实启动探针命令：`dsh --profile verify --json --permission-mode read-only "Reply with exactly OK."`。stdout 首行是 `session` 事件（`session-399f8f70-2304-405b-85ff-f5dc9ed81dd6`），随后 `turn_start` → `step_start` → `step_end` → `turn_end`；`turn_end` / `final` 的 error 为 `MISSING_CREDENTIAL`（provider route `deepseek-official`）。stderr 1 行，同错误。exit 1。
- 启动日志确认挂载：`[flash-presets] 单行组合 flash-presets｜core=mounted promptCache=mounted planMode=mounted alias=mounted deliveryGate=mounted(默认关)｜compaction=eager(auto=true,ratio=0.25,retain=20000,src=default)｜旧行覆盖 0 处`；`[fl-bash] 组件 fl-bash｜mounted`；`[tool-concurrency] v0.4.2 生效｜targets=glob,grep｜sweep=500ms｜witness=glob=true grep=true｜scopes=1`。
- 单独跑 `dsh --profile verify --help` 时曾输出 `no-profile-context` 警告（flash-presets/fl-bash 未读取 profile 补丁）；实际 headless 启动 stdout/stderr 未出现该警告。此差异未进一步归因，保留为观察项。
- **未测**：运行时监听顺序；本隔离 profile 内的真实模型回复与工具调用（缺凭据）。

## 3. 前缀缓存观测（默认空 prefix/suffix）

- 配置事实：`dsh-context` 0.95.3 `lib/index.js`（约 char 28864）中 `promptPrefix: V(r.string().default('').loose()), promptSuffix: V(r.string().default('').loose())`。本机 desktop profile 的 `settings.yaml` 与 `cordis.patch.yml` 中 `grep -i promptPrefix|promptSuffix|dsh-context` 无匹配。因此以下真实数据属于**默认空**场景。
- 桌面 profile 活跃会话（`session-ce97835e-5c2c-4d40-88f0-91347e8a1a30`，只读解压 `session.v4.jsonl.zstd` 后聚合 `assistant/message.data.usage`）：151 个 assistant steps，4 个 turns；合计 `inputTokens=530696`、`cacheReadTokens=21633664`、`outputTokens=107384`、`totalTokens=22271744`。按 `cacheReadTokens / (inputTokens + cacheReadTokens)` 计：**97.6056%**；151 步中 150 步 `cacheReadTokens > 0`。
- dsh-context 自己持久化的 2026-12-16 会话 `contextTimeline.cost`（`overview-cache.v3/shard-09.json`，session `ea9bc852-6c57-4424-99a6-2708cb68e8c4`）：`uncached=612709`、`cacheRead=17586432`、`cacheWrite=0`、`output=158464` → `cacheRead/(uncached+cacheRead)=96.63%`。
- 另一文件 `shard-54.json`，session `d7859fb0-a4a4-402d-8b31-3b90bf112609`：`uncached=141254`、`cacheRead=12655872`、`cacheWrite=0`、`output=105041` → **98.90%**。
- **边界**：这些是真实宿主真实模型调用的观察值；桌面 profile 同时装有 billion-context、live-compact 等其他插件，不是单变量实验；不能据此推断「非空前缀/后缀也安全」。非空场景仍 **UNVERIFIED**。

## 4. fl_bash 在 dsh-context 真实概览中的计数

- 真实数据（`%USERPROFILE%\.dsh\storages\dsh-context\overview-cache.v3`，`savedAt` 1797405368240 / 1797405368273）：
  - `shard-54.json`，session `d7859fb0-a4a4-402d-8b31-3b90bf112609`：`toolTally` 含 `run_code=102`、`fl_bash=86`、`pwsh=1` 等；`programTally = {run_code:102, pwsh:1, Get-ChildItem:1, Select-Object:1}`，**没有 `fl_bash` 键**。
  - `shard-09.json`，session `ea9bc852-6c57-4424-99a6-2708cb68e8c4`：`toolTally` 含 `pwsh=71`、`run_code=143`、`fl_bash=22` 等；`programTally` 含 `run_code=143`、`pwsh=16`、`python=23`、`bash=1` 等，**也没有 `fl_bash` 键**。
  - 遍历 `overview-cache.v3/shard-*.json`：`toolTally.fl_bash > 0` 的会话条目共 **211** 个。
- 源级解释（`%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-context\lib\index.js` char ~10189）：`function Ge(e){return e==='bash'||e==='pwsh'||e==='run_code'?e:null}`。`tool/call` 只有 `Ge(s.name) !== null` 才进入 `commands` 列表；`wt`/`Et` 从同一白名单提取程序名。`toolTally` 仍按所有工具名统计，所以 `fl_bash` 出现在 `toolTally`、不出现在 `programTally`。
- **结论修正**：此前源级审计的「会漏统」应收窄为「**命令/程序细分漏掉 `fl_bash`**」；不是 `fl_bash` 在面板里完全不可见。

## 5. 仍未验证（UNVERIFIED）

- 非空 `promptPrefix` / `promptSuffix` 的真实前缀缓存命中率（隔离 profile 缺 API 凭据；未读取/复制活 profile 的 `.env`）。
- 真实宿主运行时事件监听顺序（只核对了 dump 配置与 id，没有插桩事件顺序）。
- 压缩后重读、PTC 嵌套 `run_code` 调 `fl_bash`/`pwsh` 的过滤差异、400 ms 管道排空、计划模式 enter/exit 完整链路。
