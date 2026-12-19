# FIX_REPORT_MAIN（2026-12-19）

## 0. 基线

- 用户指定基线：`0973152`。
- 实际 `origin/main`：`55426a0`。两者代码零差异，`55426a0` 只多一个 docs-only 提交（`docs: reconcile retained scope and archive U4 drain repro`）。
- 本分支从实际 `origin/main` 创建：`fix/main-audit-2026-12-19`，未推送、未改 `main`。
- 上轮快照 `bf6600f` 之后的代码相关提交：
  - `9c81dee`：修 `host.mjs` 的 oneOf 输出 schema 断言，补 real-dsh Windows 分支。
  - `5fbf597`：delivery-gate 分类器抽测，verify 从 20 项扩到 22 项。
  - `5221941`：U3/U4，后台输出接 `processSources`，新增 `drainGraceMs`。
  - `27a7644`：P1 `pwsh-slim` 退役删除。
  - `918f4b4`：real-dsh 的 tar 盘符修复。
- 结论先行：`host.mjs`、plan-mode gate、P1 退役在 main 已修/已关闭，本轮跳过；fs-lock、tool-concurrency、bg-job-guard、M4 清单、P5 浅克隆和 U3/U4 的 UTF-8 窗口仍有问题，已在分支修复。

## 1. 修复前问题清单（当前 main）

| ID | 严重度 | 上轮项 | main 状态 | 本轮处理 |
|---|---|---|---|---|
| A | — | host.mjs oneOf | 已由 `9c81dee` 修复 | 跳过，未重复改 |
| B | 高 | fs-lock 陈旧锁 TOCTOU | 仍成立 | 已修（`4669a38`） |
| C | 高 | tool-concurrency disposed/淘汰清理 | 仍成立 | 已修（`383082c`） |
| D | 高 | bg-job-guard 对 `.` `/` `:` 的边界 | 仍成立 | 已修（`48cd448`） |
| E | 中 | M4 清单 41/76 | 仍成立 | 已修（`87e1026`，41→75；清单自身不自哈希） |
| F | 中 | P3 异步 EACCES | 行为本身 fail-closed，但测试/分类器仍只覆盖同步路径 | 未改产品代码；列为 Windows 残余 |
| G | 中 | P5 tag 对象缺失 fail-open | 仍成立 | 已修（`60871cd`） |
| H | 中 | L5 冻结文本/版本 | 文本已改，F-002 仍 UNVERIFIED；版本仍 0.4.2 | 未用代码替代 A/B；列为发布残余 |
| I | 中 | main U3/U4 OutputCollector | 新发现：窗口按字节裁剪会切进 UTF-8 多字节字符 | 已修（`48ec09d`） |
| J | 低 | 目录扫描性能断言 | 慢 FS/容器下 3 项固定阈值误红 | 已修（`48ec09d`，阈值放宽到 2s） |

补充确认：

- `27a7644` 已删除 `pwsh-slim`，上轮 M3/L6/L3 中与 pwsh 相关的运行时代码不再存在于 main；本轮不再修这个已退役模块。
- `5fbf597` 已把 `tool-concurrency`/`delivery-gate` 纳入 verify，但 `delivery-gate` 在无宿主环境仍是 skip；P3 的真实 EACCES 没有在 Linux 出证。
- `package.json` 版本仍为 `0.4.2`，`docs/CHANGELOG.md` 把 #129 变更标为“待并入下一版”；L5 的冻结文本变更没有 A/B 行为证据。

## 2. 逐项修复与验证

### 2.1 fs-lock 回收竞态（`4669a38`）

文件：`plugins/plan-mode-ui/lib/fs-lock.js`（权威源）、`lib/fs-lock.js`（同步副本）。

修复：陈旧锁不再“读 token → rename → unlink”直接删。rename 到唯一 `.stale` 路径后重新读回 token；若 token 与刚才判定死亡的 token 不一致，说明窗口内已有新持有者，恢复锁文件并让调用方重试；恢复失败则 `ELOCKRESTORE` fail-closed，不进入临界区。仍保留死 PID 回收和 token 不可解析的 mtime 兜底。

验证：

- `node scripts/verify-core.mjs`：新增“死 PID 回收 / token 不一致恢复 / token 一致才删除 / 不残留 .stale”通过。
- 独立活锁测试：子进程持锁 2.5s，争用方 1236ms 超时，未抢占。

残余：文件锁协议仍有一个极小的“恢复时目标路径已被第三者占用”窗口；PID 复用和 Windows `process.kill(pid,0)` 语义仍需 Windows 真机验证。彻底方案应改用 OS 锁或目录 owner 协议。

### 2.2 tool-concurrency disposed/淘汰清理（`383082c`）

文件：`plugins/plan-mode-ui/lib/tool-concurrency.js`（权威源）、`lib/tool-concurrency.js`、`plugins/plan-mode-ui/test/tool-concurrency.mjs`。

修复：`markConcurrencySafe` 返回已标记的 def 引用；`state.marked` 保存 def 列表。`agent/disposed` 先按 def 引用 unmark，再按 names/scope 兜底，因此宿主“先拆 scope、后发 disposed”也能清理。`MARKED_MAX` 和 `LAZY_MAX` 淘汰前也先撤回自己的 marker，不再留下永久 `isConcurrencySafe`。

验证：`node plugins/plan-mode-ui/test/tool-concurrency.mjs` → `passed 18, failed 0`；新增“scope 已拆除后 disposed 仍清理”用例通过。

残余：真实 agent 销毁顺序未在真实宿主验证；如果宿主把同一个 def 对象复用给另一个 scope，仍需要在真机上确认生命周期。

### 2.3 bg-job-guard 边界（`48cd448`）

文件：`lib/bg-job-guard.js`。

修复：完整 id 词元判定改为：

- 前面不能紧邻 id 延续字符（含 `.` `/` `:`）；
- 后面允许句末 `.`，但 `.` `/` `:` 后若还有 id 字符，视为更长 id/路径，不命中。

验证（`verify-core`）：`job-1234` 命中；`job-1234.` 命中；`job-1234.5`、`job-1234/log`、`job-1234:5`、`job-1234x`、`path/job-1234` 均不命中。

残余：短 id（<4）按设计仍不豁免；含 Unicode 或空格的 id 词法未覆盖。

### 2.4 package-integrity 覆盖（`87e1026`）

文件：`lib/package-integrity.js`、`docs/fork兼容性风险.md`、`package-checksums.json`（最终在 `c73b06d` 刷新）。

修复：清单从 41 扩展到 75 个文件，覆盖 `package.json`、`.gitattributes`、README/LICENSE/NOTICE、`docs/**` 随包文档、`scripts/**` 安装/诊断/兼容脚本、`vendor/**` 许可文件；`package-checksums.json` 自身因无法自哈希排除。`npm pack` 共 76 个文件，75 个被校验。

验证：`checkPackageIntegrity` → `{ ok: true, checked: 75, modified: [], missing: [], extra: [] }`；`sync-checksums --check` → 75 文件一致；`verify-core` 增加关键随包文件必须被 `listTrackedFiles` 覆盖的断言。

残余：清单是显式列表，未来新增随包文件仍需更新列表；运行时的 `extra` 扫描仍只覆盖 lib/locale/vendor，新增 docs/scripts 文件不会自动报 extra。建议后续用 `package.json.files`/`npm pack` 派生。

### 2.5 check-preset-compat 浅克隆 fail-closed（`60871cd`）

文件：`scripts/check-preset-compat.mjs`。

修复：`ls-tree`/`show` 失败不再静默 `continue`；收集 `unreadableTags`，任意 tag 对象缺失直接 exit 2；tag 可读但 `history` 为空也 exit 2。零 tag 的原快速失败保留。

验证：`node scripts/check-preset-compat.mjs` → exit 0，读到 7 个历史 preset id，别名表 5 个，例外 0。

残余：没有在真实浅克隆仓库里制造“tag 存在但对象缺失”的自动化用例；本轮用代码路径审查 + 正常仓库回归验证。

### 2.6 U3/U4 OutputCollector UTF-8 边界（`48ec09d`）

文件：`plugins/flash-sh/lib/fl-bash/output.js`（权威源）、`lib/fl-bash/output.js`、`plugins/flash-sh/test/unit.mjs`。

修复：尾窗口按字节裁剪时向前跳过 UTF-8 continuation byte；`readFrom` 的任意偏移也向前对齐，避免窗口起点或读取偏移落在多字节字符中间时输出 `�`。

验证：unit 新增用例：`a😀b` 在 4 字节窗口下输出 `b` 且无 `�`；`readFrom(1)` 落在 emoji 中间时返回空串且无 `�`；`npm run verify` 中 unit 全部通过。

残余：窗口为了边界会多丢 0–3 个字节；这是有界输出的预期代价。

### 2.7 目录扫描性能断言（`48ec09d`）

文件：`plugins/flash-sh/test/unit.mjs`。

问题：Linux 容器 overlay FS 下 1 万项目录扫描可到近 900ms，原 200ms 固定阈值造成 3 项误红；这不是产品回归。

修复：10k 项上限放宽到 2s，20k 项上限放宽到 2s；仍保留“只读到上限就停”的行为断言。

验证：`npm run verify` 中 unit 全部通过。

## 3. 验证结果

| 命令/测试 | 结果 |
|---|---|
| `npm run build` | 0；`cordis.patch.yml` 已最新（38768 字符 / 40292 字节） |
| `npm run check` | 0；生成物一致 |
| `npm run verify` | 0；22 项串联通过；unit 全部通过；548 sandbox / 32 standby 通过 |
| `node plugins/plan-mode-ui/test/tool-concurrency.mjs` | 18/18 通过 |
| `node plugins/plan-mode-ui/test/delivery-gate.mjs` | 0（无宿主环境 skip；未执行真实 EACCES） |
| `node plugins/plan-mode-ui/test/audit8-plan-mode.mjs` | 1（缺 `@deepseek-ai/*` 宿主依赖；环境限制，不是本次改动失败） |
| `node plugins/flash-sh/test/run.mjs` | 300s 超时；重型 1 万/2 万项目录清理在沙箱慢；同一 unit 在 `npm run verify` 中通过 |
| `checkPackageIntegrity` | ok，checked 75 |
| `sync-lib --check` / `sync-fl-bash --check` / `sync-checksums --check` | 通过 |

## 4. 残余与未验证

1. **P3 异步 EACCES/EPERM**：main 的 `classifySpawnFailure` 只在同步 `spawn` 异常路径使用；Node 对 EACCES/ENOENT 走异步 `error`，旧异步路径本来就把非 ENOENT 当失败，因此不是 fail-open，但“修复分类器”并未改变真实行为。真实 ACL 场景只能在 Windows 验证；本轮不伪造通过。
2. **L5 冻结预设文本**：`flash-lean-ptc-v3-balance` 规则文本仍是修改后的版本，`FAULTS.md` F-002 仍 UNVERIFIED，版本仍 0.4.2，`CHANGELOG` 标“待并入下一版”。发布前必须补 A/B 或明确接受未验证，并 bump 版本/更新版本表。
3. **fs-lock 残余**：token 二次确认已消除“直接删活锁”，但文件锁没有内核 CAS；恢复窗口、PID 复用、Windows `process.kill(pid,0)` 仍需 Windows 真机压测。长期建议 OS 锁。
4. **tool-concurrency 真实宿主**：disposed 顺序用 fake ctx 覆盖，真实 DSH 的 agent 生命周期仍需真机测试。
5. **M4 未来文件**：新增随包文件需要手动加入 `FIXED_FILES`；`extra` 检测未覆盖 docs/scripts。
6. **Windows 项**：`host.mjs` 已由 main 修复但本环境无法跑；`real-dsh.sh`、PowerShell、vendor exe、EACCES ACL 均未验证。
7. **`drainGraceMs=0`**：按设计“只等 close”，孤儿子进程持管时作业可能长期挂起；这是文档化的选择，不是本轮回归。

## 5. 结论

当前 main 的 `host.mjs`、plan-mode gate 和 P1 退役已经由后续提交处理，本轮跳过；fs-lock、tool-concurrency、bg-job-guard、M4、P5 和 U3/U4 输出窗口的问题已在本分支逐项修复并附回归。分支 `fix/main-audit-2026-12-19` 上 `npm run verify` 为 0，但 P3 真实 EACCES、L5 行为证据、fs-lock 的 Windows 语义和 tool-concurrency 真实宿主仍需在 Windows 验收前补证。
