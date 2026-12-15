# dsh-flash-presets 问题修复报告（M1–L6 + 待确认 1–5）

> **历史说明（2026-12-16）**：本报告是 2026-12-15 修复工作的原始记录，其中 M3 / L3 / L6 与 `lib/pwsh-slim.js` 有关。该模块（P1）已于 2026-12-16 因 D×C×M 八臂消融未测出正确率收益而退役并从当前代码删除，文中相关行号、开关与验证记录**仅作历史存档**；实现与恢复步骤见 [`research/issue-129/archive/2026-12-16-p1-p2-retirement/`](research/issue-129/archive/2026-12-16-p1-p2-retirement/README.md)。

- 仓库：`/workspace/dsh-flash-presets-zsn8s3nx`
- 分支：`fix/high-risk-config-priority`（基于 `main` 的 `c812136`）
- 起点提交：`c8293ac`（H1 已完成，本报告不重复）
- 终点提交：`9743216`
- `main` 未动（仍为 `c812136`），未推送任何远端
- 环境：Linux x64、Node v22.23.4、npm 10.9.9、容器 locale 为中文；未安装 `@deepseek-ai/*` 宿主包；git tag 已 fetch

## 总览

| 编号 | 状态 | 提交 | 主要改动文件 |
| --- | --- | --- | --- |
| M1 | 已修复 | `0e93f94` | `plugins/flash-sh/test/sandbox.mjs`、`package.json` |
| M2 | 已修复 | `9e87741` | `plugins/plan-mode-ui/lib/fs-lock.js`、`lib/fs-lock.js`、`package-checksums.json` |
| M3 | 已修复 | `4ee2102` | `lib/pwsh-slim.js`、`package-checksums.json` |
| M4 | 已修复 | `b900023` | `lib/package-integrity.js`、`package-checksums.json`（脚本重生成）、`docs/fork兼容性风险.md` |
| L1 | 已修复 | `b9abac4` | `plugins/flash-sh/test/unit.mjs`、`package.json` |
| L2 | 已修复 | `04ec817` | 删除根目录 `.miora`、`scripts/verify-presets.mjs`、`.gitattributes`、`docs/fork兼容性风险.md` |
| L3 | 已修复 | `0c97ecd` | `docs/plugin-detail.zh.md`、`docs/plugin-detail.en.md` |
| L4 | 已修复 | `6c1a405` | `.github/workflows/verify.yml`、`docs/PUBLISHING.md`、`docs/审计索引.md`、`docs/技术文档-精简预设实现.md`、`docs/技术文档-省token四机制.md`、`scripts/verify-all.mjs` |
| L5 | 已修复（触碰冻结规则文本，见单列说明） | `c7954df` | `presets/flash-lean-ptc-v3-balance.patch.yml`、`cordis.patch.yml`（build 生成）、`package-checksums.json` |
| L6 | 已修复 | `9d0247a` | `lib/pwsh-slim.js`、`package-checksums.json` |
| 待确认 1 | 按缺陷修复 | `041e512` | `lib/bg-job-guard.js`、`package-checksums.json` |
| 待确认 2 | 按缺陷修复（只警告不改值） | `0a84d2a` | `lib/compaction-config.js`、`docs/技术文档-省token四机制.md`、`package-checksums.json` |
| 待确认 3 | 按缺陷修复 | `6bf5fa7` | `lib/delivery-gate.js`、`package-checksums.json` |
| 待确认 4 | 按缺陷修复 | `f578a9a` | `plugins/plan-mode-ui/lib/tool-concurrency.js`、`lib/tool-concurrency.js`、`package-checksums.json` |
| 待确认 5 | 按缺陷修复 | `9743216` | `package.json`、`.github/workflows/verify.yml`、`docs/PUBLISHING.md`、`docs/审计索引.md`、`scripts/verify-all.mjs` |

---

## M1 沙箱测试与 OUTPUT_SCHEMA 漂移，并把 fl-bash 测试纳入硬门槛

- 状态：已修复
- 提交：`0e93f94 fix(fl-bash): 修正 sandbox 测试与 OUTPUT_SCHEMA 漂移并纳入 verify 硬门槛（M1）`
- 改动：
  - `plugins/flash-sh/test/sandbox.mjs:127`：`mod.OUTPUT_SCHEMA.properties.sandbox` 已不存在（`OUTPUT_SCHEMA` 现在是 `oneOf` 包装）。改为读 `mod.FOREGROUND_OUTPUT_SCHEMA.properties.sandbox`，并新增断言 `OUTPUT_SCHEMA.oneOf` 确实包含该前台 schema，防止以后再漂移。
  - `package.json`：`verify` 链尾追加 `adversarial.mjs`、`sandbox.mjs`、`sandbox-standby.mjs`（L1 之后再追加 `unit.mjs`）。
- 复现（修复前）：

```text
file:///.../plugins/flash-sh/test/sandbox.mjs:127
  const v = mod.OUTPUT_SCHEMA.properties.sandbox;
TypeError: Cannot read properties of undefined (reading 'sandbox')
```

- 验证（修复后）：

```text
node plugins/flash-sh/test/sandbox.mjs  → 沙箱单元测试 548 项：全部通过
node plugins/flash-sh/test/adversarial.mjs → 对抗 376/376、良性 33/33
node plugins/flash-sh/test/sandbox-standby.mjs → 32 项全部通过
```

- 「纳入 verify/CI 硬门槛」的落地与取舍：
  - 能安全落地的部分已做：三个无需宿主、无需 exe 的测试进入 `npm run verify`；L1 又把 `unit.mjs` 纳入。现在本地 `verify` 和 CI 用同一条链。
  - 未纳入 `verify` 的测试：`host.mjs`、`read-regress.mjs`、`job-tree.mjs`、`standby-output.mjs` 需要 `FLASH_SH_TEST_BIN` 或真实宿主依赖，`real-dsh.sh` 需要 `DSH_REAL_NM`。它们在无二进制的环境会自动跳过，放进 `verify` 只会制造「假绿」，故保持按需运行。
  - CI 里原有的独立 fl-bash 步骤（`.github/workflows/verify.yml:55-62`）保留：`verify` 是 `&&` 串联，前面的检查一旦失败就不会跑到 fl-bash 测试；独立步骤保证 fl-bash 回归在任何情况下都有结论。代价是 CI 多跑一遍这四个脚本（几十秒量级）。

## M2 fs-lock 按 3 秒抢占仍存活的持有者

- 状态：已修复
- 提交：`9e87741 fix(fs-lock): 只回收持有进程已退出的锁，不再按 3 秒抢占（M2）`
- 改动：权威源 `plugins/plan-mode-ui/lib/fs-lock.js`，`sync-lib` 同步到 `lib/fs-lock.js`，`sync-checksums` 重生成清单。
  - 锁 token 形如 `pid:时间戳:随机串`。遇到 `EEXIST` 时读取 token 里的 PID，用 `process.kill(pid, 0)` 判断存活（`EPERM` 视为存活，未知错误也按存活处理）。
  - 只有确认持有进程已退出才 `rename` + `unlink` 回收；token 不可解析时保留旧的 `mtime > 3000ms` 兜底。绝不因为「等得久了」抢占活进程。
- 验证（临时脚本 `/tmp/fslock-demo.mjs`：holder 持锁 5 秒，contender 0.5 秒后抢）：

```text
contender error: [plan-mode-ui] lock acquisition timed out: /tmp/fslock-demo.lock
waited ms: 1231
events: "holder-enter\n"
PASS: 存活持有者未被抢占
```

- 残余风险：
  - 极端 PID 复用：持有者崩溃后 PID 被无关进程复用，会被判存活，表现为等锁超时（错误可见），不会写坏数据。
  - 等锁窗口是 `120 × 10ms ≈ 1.2s`，长持锁场景下竞争者会较快失败而不是继续等待；这是原有的超时设计，调用方需要处理该错误。
  - 仅 token 不可读时才用 mtime 兜底，若锁文件刚创建、内容尚未写入且进程随后崩溃，最坏多等 1.2 秒后超时，不会误删新锁。

## M3 pwsh-slim 用旧快照覆盖宿主更新后的描述

- 状态：已修复
- 提交：`4ee2102 fix(pwsh-slim): 宿主更新描述后不再用旧快照覆盖（M3）`
- 改动：`lib/pwsh-slim.js`
  - 快照增加 `slimmed`（我们上次写入的值）。再次扫描时若当前描述既不是原始快照、也不是上次写入值，说明宿主改过描述，先把快照基线刷新为宿主新文本。
  - `restorePwshDef` 只在当前描述仍等于我们写入的 `slimmed` 时才恢复旧快照；宿主已改过则保留宿主文本。
- 验证（`/tmp/pwsh-slim-demo.mjs`）：

```text
first slimmed starts with note: true
after host change, second slimmed contains NEW: true
restore keeps host text: true
restore untouched: true
host reset detected: true
```

另外用 mock ctx 跑 `installPwshSlim`（Win32）→ `installed: true / slimmed: true / restored: true`，dispose 后描述回到原文。

- 残余风险：若宿主直接替换整个 def 对象，旧对象只留在 `WeakMap` 里等待 GC，新对象会在下一轮扫描重新收窄，行为正确但会多一次日志/写入。

## M4 包完整性清单漏收关键随包文件

- 状态：已修复
- 提交：`b900023 fix(package-integrity): 覆盖别名表/locale/随包 exe 并重生成清单（M4）`
- 改动：`lib/package-integrity.js`
  - `FIXED_FILES` 增加 `presets/legacy-preset-map.json`、`presets/compat-exceptions.json`。
  - 新增按扩展名的目录遍历：`locale/**/*.json`、`vendor/**/*.exe`、`vendor/**/*.sha256`。
  - `package-checksums.json` 由 `node scripts/sync-checksums.mjs` 重生成，未手改；覆盖从 33 → 41 个文件。
  - `docs/fork兼容性风险.md` 两处「33 个文件」同步为 41。
- 验证：

```text
node scripts/sync-checksums.mjs        → ✓ 已更新 package-checksums.json（41 个文件）
node scripts/sync-checksums.mjs --check → ✓ 与当前包内文件一致（41 个文件）
node scripts/verify-core.mjs           → 包完整性断言通过
node scripts/verify-fl-bash-release.mjs --offline → 通过
```

- 说明：清单只覆盖「运行时会加载/会被升级覆盖」的文件；`docs/`、`scripts/`、`research/` 等不进 npm 包的白名单，未纳入，避免把开发文件算进安装目录完整性。

## L1 unit 的 git 断言依赖英文 locale

- 状态：已修复
- 提交：`b9abac4 test(fl-bash): git 断言固定 C locale，并把 unit 纳入 verify（L1）`
- 改动：
  - `plugins/flash-sh/test/unit.mjs` 真实 git 用例的 `base` 环境增加 `LC_ALL=C`、`LANG=C`。
  - `package.json` 的 `verify` 链追加 `node plugins/flash-sh/test/unit.mjs`。
- 复现（用修复前的文件在中文 locale 下运行）：

```text
✖ 注入 safe.bareRepository=explicit 后 git 拒绝隐式裸仓库
  致命错误：无法使用纯仓库 '/tmp/flb-bare-.../y.git' （safe.bareRepository 为 'explicit'）
unit 自检：1 项失败
```

断言用 `/bare repository/i` 匹配英文文案，中文 locale 下 git 输出被本地化，导致误报。固定 `LC_ALL=C` 后通过。

- 验证：

```text
node plugins/flash-sh/test/unit.mjs → unit 自检：全部通过（中文容器 locale 下）
npm run verify                      → EXIT=0（含 unit）
```

- 残余风险：CI 的 Windows 运行器若没有 git ≥ 2.38，该组真实 git 用例会按既有逻辑跳过；这是原有设计，不影响其他断言。

## L2 根目录误入的 .miora 二进制与 SKIP_EXT 豁免

- 状态：已修复
- 提交：`04ec817 chore: 移出误入库的 .miora 并回退 EOL 豁免（L2）`
- 改动：
  - 删除仓库根目录的 `澄清补跑与重跑问题.miora`（601 字节二进制）。
  - `scripts/verify-presets.mjs` 的 `SKIP_EXT` 去掉 `miora`，不再对整个扩展名开豁免。
  - 仓库里还有一个 `research/issue-129/charts/clean29-four-batches.miora`（309 字节，图表源文件，与本条「误入库的根目录文件」不是同一对象）。保留它，并在 `.gitattributes` 增加 `*.miora -text`，按字节保真、不参与行尾断言。
  - `docs/fork兼容性风险.md` 相关描述同步更新。
- 验证：

```text
node scripts/verify-presets.mjs --repo-only
  ✓ eol=lf 的文件无 CRLF
  ✓ eol=crlf 的文件确实是 CRLF
  校验通过
```

- 残余风险/待确认：如果要求仓库里**完全不出现** `.miora`，还需删除 `research/issue-129/charts/clean29-four-batches.miora` 并移除 `.gitattributes` 的 `*.miora -text`。本次按「移出根目录误入文件 + 回退代码豁免」处理，避免删除研究归档里的图表源文件。

## L3 组件文档缺 bgJobGuard / pwshSlim 开关

- 状态：已修复
- 提交：`0c97ecd docs: 补齐 bgJobGuard/pwshSlim 的用户开关说明（L3）`
- 改动：`docs/plugin-detail.zh.md`、`docs/plugin-detail.en.md`
  - 「五个功能」改为「七个功能」。
  - 新增「后台作业守卫」：默认开；回合开始/作业集合变化时追加极简提醒；结束回合未点名移交时最多拦 `maxRounds=2` 次；关闭 `config.bgJobGuard.enabled=false` 或 `DSH_BG_JOB_GUARD=0`。
  - 新增「pwsh 描述收窄」：默认开；仅 Windows 且同时有 fl-bash 时生效；只在描述前追加路由声明，宿主原文与安全契约不改，卸载还原；关闭 `config.pwshSlim.enabled=false` 或 `DSH_FLASH_PRESETS_PWSH_SLIM=0`。
  - 第 22 行配置列表补 `bgJobGuard` / `pwshSlim`。
- 验证：

```text
node scripts/verify-presets.mjs --repo-only → 校验通过（含文档相对链接与 #锚点）
node scripts/lint-presets.mjs               → ✓ 预设文本审计通过（0.4.2）
```

## L4 verify 检查项计数与实现不符

- 状态：已修复
- 提交：`6c1a405 docs: 校正 npm run verify 的检查项数量（L4）`
- 改动：
  - 实际链在 M1/L1 后是 **20 项**（原 16 项 + fl-bash 的 adversarial / sandbox / sandbox-standby / unit）。
  - `.github/workflows/verify.yml` 注释「13 个检查」→ 20 个并补全名称。
  - `docs/PUBLISHING.md:7`「16 个检查」→ 20 个。
  - `docs/审计索引.md:67`「权威 16 项闸门」→ 20 项。
  - 顺带同步 `docs/技术文档-精简预设实现.md`（3 处 16→20，并在校验分层表补 fl-bash 功能回归一行）、`docs/技术文档-省token四机制.md`、`scripts/verify-all.mjs` 注释里的同一计数。
  - 历史 CHANGELOG / 版本表 / `upstream/README.md` 中的「16 项」是历史记录或上游快照，不改写。
- 验证：`node scripts/verify-presets.mjs --repo-only`、`lint-presets` 通过；`sync-checksums --check` 一致。

## L5 balance 预设规则 1 的语言/范围措辞（冻结规则文本，单列说明）

- 状态：已修复
- 提交：`c7954df fix(presets): 修正 balance 规则 1 的语言/范围措辞（L5）`
- 改动：`presets/flash-lean-ptc-v3-balance.patch.yml:21`

```diff
- 1. Answer in the user scope. Honour the requested language and the stated scope literally; do not read or copy files outside it.
+ 1. Answer in the user's language. Honour the requested language and the stated scope literally; do not read or copy files outside it.
```

- 理由：原句把「语言」写成了「范围」，与后半句 `Honour the requested language and the stated scope` 语义重复且自相矛盾；改成 `Answer in the user's language.` 与 `flash-lean-ptc-v3` 规则 10 的表述一致。
- 冻结文本处理（按仓库规则执行，未手改生成物）：
  - 只改 `presets/` 权威源；`npm run build` 重新生成 `cordis.patch.yml`（diff 仅该行）。
  - `node scripts/sync-checksums.mjs` 重新生成 `package-checksums.json`。
  - 预设 id 未改（`flash-lean-ptc-v3-balance`），规则条数仍为 3，`order: 26`、`thresholdRatio 0.25`、`retainTokens 20000` 均未变。
  - 全仓 grep `Answer in the user` 未发现脚本/测试钉死该字面值；`research/issue-129/data/**` 是基准数据，按字节保真未触碰。
- 验证：

```text
npm run build  → = cordis.patch.yml 已是最新（38768 字符 / 40292 字节）
npm run check  → ✓ cordis.patch.yml 与 presets/* 合成结果一致
node scripts/verify-presets.mjs --repo-only → 校验通过（规则条数 3 等断言全过）
node scripts/lint-presets.mjs → ✓ 预设文本审计通过
```

## L6 pwsh-slim 强引用已改写定义导致长跑泄漏

- 状态：已修复
- 提交：`9d0247a fix(pwsh-slim): 用 WeakRef 跟踪已改写定义，避免长跑进程泄漏（L6）`
- 改动：`lib/pwsh-slim.js`
  - `trackedDefs` 从强引用 `Set` 改为 `Set<WeakRef>`；`restoreAll` 迭代 `deref()`，已回收的跳过。
  - 增加按对象去重；集合超过 256 时清理已回收的 `WeakRef`。
- 验证：mock ctx 跑 `installPwshSlim`（Win32）→ 收窄成功、dispose 恢复原文；`verify-core`、`sync-checksums --check` 通过。

---

## 待确认 1 bg-job-guard 子串豁免使熔断形同关闭

- 状态：按缺陷修复
- 提交：`041e512 fix(bg-job-guard): 移交豁免改为 jobId 整词匹配并要求最小长度（待确认1）`
- 改动：`lib/bg-job-guard.js`
  - 新增 `mentionsJobId`：只有 jobId 作为完整词元出现（前后不是 `[A-Za-z0-9_-]`）才算「已点名移交」；正则元字符已转义。
  - 新增 `HANDOFF_MIN_ID_LEN = 4`，短于 4 的 id 不参与豁免。
- 推理：
  - **为什么按错误处理**：旧实现是 `lastAssistantText.includes(String(j.id))`。只要答复里出现 id 的任意子串（例如 active 作业 `job-1234`，答复里出现 `job-12345` 或路径中的片段）就整体豁免，Stop 门禁再也拦不住，等于把「防遗忘后台进程」的熔断关掉。实测三条用例在修复前全部返回「未被拦」（0/0/0）。
  - **改动为何安全**：只收紧豁免条件，不放宽；仍然允许模型用完整 jobId 明确移交（如 `server handed off: job-1234`）。标记以 `isOwnMarker` 语义无关，这里只是文本匹配，不影响审批或其他链路。
  - **残余风险**：宿主若生成短于 4 个字符的纯数字 jobId，模型无法通过点名豁免，最多被拦 `maxRounds`（默认 2）次后放行；不会死循环，也不会阻断用户操作。
- 验证（`/tmp/bg-guard-demo.mjs`，修复前 → 修复后）：

```text
修复前：精确整词 0 / 更长 id 子串 0 / 过短 id 0  → FAIL（全部被误豁免）
修复后：精确整词 0（豁免）/ 更长 id 子串 1（被拦）/ 过短 id 1（被拦） → PASS
```

## 待确认 2 retainTokens 与 thresholdRatio 在小窗口下自相矛盾

- 状态：按缺陷修复（只新增警告，不改配置值）
- 提交：`0a84d2a fix(compaction): 保留 token 超过 128k 窗口阈值时给出警告（待确认2）`
- 改动：
  - `lib/compaction-config.js`：当 `auto` 开启且 `retainTokens >= thresholdRatio × 131072` 时，往 `warnings` 追加一条说明（达到 128k 窗口的触发阈值、压缩后可能立刻再次触发、建议调大 ratio 或调小 retain）。
  - `docs/技术文档-省token四机制.md` 机制 1 段补「小窗口边界」说明。
- 推理：
  - **为什么按错误处理**：宿主侧 `if (retainTokens >= thresholdTokens) throw 配置错误`，但在窗口信息不可得时，`0.25 × 128k = 32768`，一旦用户把 `retainTokens` 调到 32768 以上，压缩刚完成就会再次越过阈值，可能形成反复压缩、持续消耗 token 的坏循环。这属于配置自洽性缺陷，值得显式告警。
  - **为何不自动 clamp**：插件拿不到宿主真实上下文窗口（不同模型/宿主配置不同），改默认值会直接改变所有用户的 token 经济性和压缩行为，风险大于收益。
  - **改动为何安全**：不改变 `thresholdRatio` / `retainTokens` / `auto` 的任何取值，只新增 `warnings` 数组元素；关闭压缩（`auto=false`）时不告警。
  - **残余风险**：小窗口模型仍可能在用户忽略警告时多次压缩；需要用户按提示调参，插件不会替用户做取舍。
- 验证：

```text
默认配置 warnings: 0
retainTokens=40000 warnings: ["retainTokens=40000 已达到/超过 128k 窗口下 thresholdRatio=0.25 的触发阈值（约 32768 token）..."]
auto=false warnings: 0
node scripts/verify-core.mjs / verify-yaml.mjs → 通过
```

## 待确认 3 delivery-gate 对 spawn 失败 fail-open

- 状态：按缺陷修复
- 提交：`6bf5fa7 fix(delivery-gate): 脚本存在但无法执行时不再当作通过（待确认3）`
- 改动：`lib/delivery-gate.js` 的 `runScript` 同步 `spawn` 异常分支：
  - `ENOENT` 且还有候选解释器 → 继续尝试下一个（原有逻辑）。
  - `ENOENT` 且无候选 → 仍按 `skipped`（环境缺工具链）。
  - 其他错误（`EACCES` / `EPERM` 等「存在但无法执行」）→ 改为 `ok:false` 并附 `spawn failed: ...`，交给交付门回灌模型。
  - `child.on('error')` 的非 `ENOENT` 分支原本就走 `finish(null)` → `ok:false`，保持一致；无 Git Bash、WSL 无发行版桩仍按 `skipped`。
- 推理：
  - **为什么按错误处理**：旧代码把同步 spawn 失败统一当成 `skipped`，而 `skipped` 在 `onTurnStopping` 里直接被记录为「本轮不拦」。当脚本存在但被 ACL/杀软/权限拒绝执行时，验收从未真正跑过，却被当成通过，属于 fail-open。
  - **改动为何安全**：`ENOENT` = 工具链缺失，跳过是合理的环境降级；`EACCES/EPERM` = 脚本存在但执行不了，应判失败并让模型/用户看到原因，而不是静默放行。其余错误原本在异步 `error` 事件里已是失败语义，本次只是让同步路径与之一致。
  - **残余风险**：Windows 某些受限环境（例如策略禁止执行工作区脚本）会从「静默通过」变成「拦一次并提示」，用户需要处理权限或关闭交付门；这是有意的行为变化。另：本容器为 Linux，无法实际制造 `EACCES` 触发该同步分支，验证以代码路径核对为主；`ENOENT` 跳过语义未变。
- 验证：`node scripts/verify-core.mjs` 通过；`sync-checksums --check` 一致。交付门的真实执行需要 DSH 宿主与 `verify.sh` 工作区，本环境不具备。

## 待确认 4 tool-concurrency 在 agent 销毁时残留并发标记

- 状态：按缺陷修复
- 提交：`f578a9a fix(tool-concurrency): agent 销毁时撤销自己的并发标记并按 scope 精确清理（待确认4）`
- 改动：权威源 `plugins/plan-mode-ui/lib/tool-concurrency.js`，`sync-lib` 同步到 `lib/tool-concurrency.js`。
  - `agent/disposed`：先对命中该 agent 的每条记录调用 `unmarkConcurrencySafe(tools, names, entry.scope)`，再删除记录；同时清理该 agent 通过 executable 钩子产生的 `lazy` 标记。
  - 键：有 `agent.id` 用 id；没有 id 时用 `WeakMap` + 单调计数器分配 `agent-N`，不再用 `list.indexOf(agent)`（列表顺序变化会误删别人的记录）或 `state.marked.size`（可能与已有键冲突）。
- 推理：
  - **为什么按缺陷处理**：agent 级 `def` 由宿主复用，销毁 agent 时只删账簿不撤 `isConcurrencySafe`，标记会残留为 `true`；后续即使该工具实际不再只读/不再允许并发，也会被宿主按并发调度。下标键还会在 agent 列表顺序变化时删错记录（删了 A，留下 B 的标记）。
  - **改动为何安全**：只撤销 `isOwnMarker` 认可的自家标记，不会删除宿主原生声明；按 `scope` 精确匹配，只处理被销毁 agent 自己的记录。没有 agent id 时用对象身份映射，不会误伤其他 agent。
  - **残余风险**：若宿主在 agent 销毁后继续复用同一个 def 给新 agent，且新 agent 在下一轮 sweep 前就发起只读调用，短暂窗口内该 def 没有并发标记（偏保守，不会误并发）；下一轮 sweep 会按需补标。
- 验证（`/tmp/tool-concurrency-demo.mjs`）：

```text
before: A.glob marked: true B.glob marked: true
after:  A.glob marked: false B.glob marked: true
PASS: 只撤销被销毁 agent 的标记
```

`sync-lib` 同步 15 个文件；`verify-core`、`sync-checksums --check` 通过。

## 待确认 5 verify 在浅克隆缺 tag 时跑完半程才失败

- 状态：按缺陷修复
- 提交：`9743216 chore(verify): 兼容闸门前置，浅克隆缺 tag 时快速失败（待确认5）`
- 改动：`package.json` 把 `check-preset-compat.mjs` 从链中部移到 `verify` 最前；同步更新 `.github/workflows/verify.yml`、`docs/PUBLISHING.md`、`docs/审计索引.md`、`scripts/verify-all.mjs` 的顺序描述。
- 推理：
  - **为什么按缺陷处理**：这不是功能错误，而是失败时机问题。`check-preset-compat` 在无 tag 时 `exit 2`（拒绝假绿），但它在链尾附近，浅克隆/无 tag 环境要先把同步、结构、YAML 等十几项跑完才失败，日志半程、耗时且容易让人误判为其它检查坏了。
  - **改动为何安全**：该脚本只读 git tag 与仓库文件，无副作用；前置后仍是 `exit 2`，不会把「无法判定」伪装成通过。完整克隆与 CI（完整 checkout）不受影响。
  - **残余风险**：浅克隆用户仍需 `git fetch --tags` 才能通过；这是脚本有意的硬门槛，不是本次能消除的。npm 发行包（无 `.git`）仍按原逻辑提示并 `exit 0`。
- 验证：`node scripts/check-preset-compat.mjs` → 「历史上出现过的 preset id 全部仍可解析」；`npm run verify` EXIT=0。

---

## 收尾验证（真实输出）

在 `9743216` 上依次执行：

```text
npm run build
  = cordis.patch.yml 已是最新（38768 字符 / 40292 字节）

npm run check
  ✓ cordis.patch.yml 与 presets/* 合成结果一致（38768 字符 / 40292 字节）

npm run verify
  EXIT=0（20 项串联全部通过；末尾 unit 自检：全部通过）

node plugins/flash-sh/test/run.mjs
  unit / adversarial / sandbox / sandbox-standby 全部通过
  host 自测：跳过（未设置 FLASH_SH_TEST_BIN 或文件不存在）
  read 回归 / 进程树收尾：跳过（未设置 FLASH_SH_TEST_BIN）
  real-dsh：跳过（未设置 DSH_REAL_NM）
  fl-bash 自测：全部通过
  EXIT=0
```

分项结果：
- `adversarial.mjs`：对抗 376/376，良性 33/33，通配 8/8
- `sandbox.mjs`：548 项全部通过
- `sandbox-standby.mjs`：32 项全部通过
- `unit.mjs`：全部通过（中文 locale 下）
- `sync-checksums --check`：41 个文件一致
- `sync-lib --check`：15 个文件一致
- `sync-fl-bash --check`：随包副本与 `plugins/flash-sh` 一致

## 环境限制（无法在本机通过的项）

1. **Windows 真机项**：`flash-sh.exe` 的 read 回归、进程树收尾、`sandbox-real.mjs`、`real-dsh.sh` 需要 Windows x64 + 真实二进制/宿主；本容器为 Linux，无法执行。`check-ps1.mjs` 只做静态检查，已通过。
2. **宿主依赖缺失**：未安装 `@deepseek-ai/*` 与 `zod`，`host.mjs` 自动跳过；`delivery-gate` 的运行时行为无法端到端跑，只做了代码路径核对与静态校验。
3. **locale**：容器为中文 locale，L1 已通过固定 `LC_ALL=C` 解决 unit 的 git 英文断言问题；最终 `npm run verify` 在中文 locale 下 EXIT=0。
4. **远端 Release 核对**：`verify-fl-bash-release` 以 `--offline` 运行（`verify` 链既有行为），未访问 GitHub。

## 未解决事项与后续建议

1. `research/issue-129/charts/clean29-four-batches.miora` 仍保留在仓库（图表源文件），以 `.gitattributes` 的 `*.miora -text` 声明为二进制。若要求仓库完全不含 `.miora`，需删除该文件并移除该属性。
2. M2 的 PID 复用是理论边缘情况：持有者崩溃后 PID 被复用会导致等锁超时；当前选择「宁可失败等待，不抢占」，未引入 PID 启动时间戳校验。
3. 待确认 1 的短 jobId（<4 字符）无法显式移交，会被最多 `maxRounds` 次拦截后放行；如果宿主实际生成短 id，可下调 `HANDOFF_MIN_ID_LEN` 或改用更精确的 id 边界规则。
4. 待确认 2 只提示不自动调参；小窗口模型需要用户按 warning 调整 `thresholdRatio` / `retainTokens`。
5. 待确认 3 的 `EACCES/EPERM` 分支无法在 Linux 容器实测，Windows 受限环境行为变化需要在真机回归时重点观察。
6. CI 中 fl-bash 独立步骤与 `verify` 内的四项测试重复（有意保留，防止 `&&` 链早退时漏跑）；若在意 CI 时长，可在 `verify` 改为「汇总失败但继续跑」后再删除独立步骤。
7. `npm run verify` 使用 `&&` 串联，任一前置检查失败都会掩盖后面的结果；这是既有设计，本次未改动。
