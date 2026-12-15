# P1 / P2 退役归档（2026-12-16）

> 本目录保存 **P1（`lib/pwsh-slim.js`：运行期改写 `pwsh` 工具描述）** 删除前的完整实现、接线快照与测试副本，
> 以及 **P2（dispatch 静默重定向）** 的设计与不上线理由。
> 删除不等于抹掉历史：模块全文、原文件哈希、git 提交链、失败实验原始数据都保留，可原地复现与恢复。

## 1. 决策摘要

| 项 | 结论 | 依据 |
|---|---|---|
| P1 `pwsh-slim`（描述路由改写） | **不上线，从当前代码删除** | D×C×M 八臂消融没有测出正确率收益；配对差异方向全负、多数 95% CI 跨 0（见 §2） |
| P2 dispatch 静默重定向 | **不上线**（本仓库从未落地） | 8 臂实验中技术可执行（13/13、31/31 成功），但改执行器而不告知模型；无正确率收益 |
| P3 / P4 / P5(+13) / P6 | 保留不动 | 与 P1/P2 无归属冲突，另有各自证词 |
| P7a | 上游既有，不由本分支引入 | 保持原样 |
| 失败实验 | **原样保留**，只新增索引 | 见 [`failed-experiments.md`](failed-experiments.md) |

完整决策表、保留项边界与审计口径见 [决策记录](../../../../docs/决策记录-2026-12-16-P1-P2退役与失败记录归档.md)。

## 2. 为什么退役

1. **无正确率收益**。D×C×M 八臂消融（clean27 27 题 × 3 遍 × 8 臂 + office O06/O08 结构校验，共 696 份作答）里，
   基线 `amp-000` 为 78/81（96.3%），其余干预臂 71–76/80–81（88.8–93.8%）；配对差异方向全部为负，
   除 `amp-001` 的配对 bootstrap 外 95% CI 均跨 0，而 `amp-001` 的 task-cluster CI 也跨 0（McNemar p=0.070）。
   证据整体很弱，不能证明任一干预有效；**也不能据此宣称有害**——正确率有天花板（基线 96.3%），样本只有 81 格/臂。
2. **唯一稳定的是路由行为，不是成绩**。D 把「POSIX 命令误投 pwsh」从 23/59（39.0%）压到 0/17（0.0%）；
   M 在真正出现 POSIX `pwsh` 的臂里 13/13 与 31/31 全部成功。但这是机械/行为性变化，
   没有转化为可测的正确率或成本收益。
3. **P2 的形态本身不可接受**。静默重定向改变模型看到的执行路径却不告知模型；
   实验报告明确给出的工程建议是「不要直接上线，改成模型可见的结构化错误或提示」。
4. **维护成本与宿主契约风险**。P1 依赖 `tools.get(name, scope)`、`selectBaseRoot`/`bindings`、
   `agents.list()`、`agent/created`、`tools/change`、每步重读定义描述等宿主内部行为；
   这些位置的失效模式多数是静默的（详见 [`../../../../docs/fork兼容性风险.md`](../../../../docs/fork兼容性风险.md)，该文行号仅为历史审计）。

## 3. 原始实现（删除前全文副本）

- 归档副本：[`lib/pwsh-slim.js`](lib/pwsh-slim.js)（201 行，与删除前 `lib/pwsh-slim.js` 逐字节一致，SHA-256 见 §6）。
- 设计：仅在 `win32` 且检测到 `fl_bash` 共存时，把 3 句路由声明前置到 `pwsh` 定义的 `description` 前；
  宿主原文（含删改路径核验、`[exit code: 1]` 强杀语义、`[sandbox: ...]` 禁绕过、ConstrainedLanguage / 命名管道 EPERM 边界）一字不改；
  用 `WeakRef` 跟踪被改写的定义，`dispose` 时还原。
- 导出面：`PWSH_ROUTING_NOTE`、`slimmedDescription`、`slimPwshDef`、`restorePwshDef`、`installPwshSlim`。
- 开关（历史）：`config.pwshSlim.enabled=false` 或环境变量 `DSH_FLASH_PRESETS_PWSH_SLIM=0`。
  该开关**从未进入** `BUNDLE_DEFAULTS` / `cordis.patch.yml`，所以退役不需要改预设行，也不会留下失效配置项。

## 4. 原始接线（删除前快照）

[`p1-wiring.patch`](p1-wiring.patch) 是 `lib/core.js`、`lib/bundle.js`、`package-checksums.json` 三处 P1 接线的**反向 diff**：
把它 `git apply` 到当前（P1 已删除）的工作树，即可恢复 P1 代码与校验和条目。

| 文件 | 删除前的接线 |
|---|---|
| `lib/core.js` | 第 5 行 `import { installPwshSlim } from "./pwsh-slim.js";`；第 90–96 行 `try { const ps = cfg.pwshSlim ... installPwshSlim(ctx, ps); } catch (...) { console.warn(TAG + " pwsh-slim 未生效（已忽略）…") }` |
| `lib/bundle.js` | 第 134 行 `const pwshSlimCfg = eff.pwshSlim === false ? { enabled: false } : (isObj(eff.pwshSlim) ? eff.pwshSlim : {});`；第 139 行 `mount('core', coreM, true, (m) => m.default, { toolConcurrency: toolConcurrencyCfg, pwshSlim: pwshSlimCfg });` |
| `package-checksums.json` | `"lib/pwsh-slim.js": "fde401f8…f4e719"`（由 `node scripts/sync-checksums.mjs` 生成） |
| `research/issue-129/test_three_features.mjs` | 第 11 行 import + 第 28–84 行 3 个 P1 测试（已归档到 [`test/pwsh-slim.test.mjs`](test/pwsh-slim.test.mjs)） |

P3/P4/P5/P6 与上游 P7a 的代码未改动一行。

## 5. 模块来源（git）

`git log --oneline -- lib/pwsh-slim.js`（删除前）：

| 提交 | 内容 |
|---|---|
| `eb67922` | `feat(fl-bash): run_in_background + pwsh-slim + bg-job-guard (issue #129 impl)`——首次落地 |
| `7ca99cc` | `fix(pwsh-slim): 改为增量路由声明，保留宿主安全契约并按沙箱实况校正能力边界` |
| `4ee2102` | `fix(pwsh-slim): 宿主更新描述后不再用旧快照覆盖（M3）` |
| `9d0247a` | `fix(pwsh-slim): 用 WeakRef 跟踪已改写定义，避免长跑进程泄漏（L6）` |
| 本分支 | `retire/issue-129-p1-p2`：删除 `lib/pwsh-slim.js` 与三处接线、归档本目录（issue #129） |

删除不改变上述历史提交：任何旧 tag / commit 仍可检出完整实现。

## 6. 原文件 SHA-256（退役前，HEAD `918f4b4`）

| 路径 | SHA-256 |
|---|---|
| `lib/pwsh-slim.js` | `fde401f88d94f844c7b727e7f48eb4761fc8d142f828c8bf3892ecf9d6f4e719` |
| `lib/core.js` | `b63b9449a72e6ad82427fd9f52701e36d90fc4124e6e6fe8a72342b64022eb47` |
| `lib/bundle.js` | `64eebbaa09617891410f482a574091c19e50a3a7cdd3e9a1ff0bd3e85c151688` |
| `package-checksums.json` | `062cce7053df9f056906f30a352d82fbc539ff9528643a6b3f68c7ab173fa611` |
| `research/issue-129/test_three_features.mjs` | `80a636a9a7167f941cfd8ecd4e08e6796d7d40e6e294cdcfd137fa02fc92b5b9` |

归档文件自身的校验和见 [`SHA256SUMS`](SHA256SUMS)（`sha256sum -c SHA256SUMS`，在 Linux/macOS 或 Git Bash 下执行）。

## 7. 恢复步骤

### A. 只想读代码 / 复现行为（推荐）

```bash
# 归档副本自测：3 个 P1 测试，从归档 lib 导入，不依赖仓库当前代码
node research/issue-129/archive/2026-12-16-p1-p2-retirement/test/pwsh-slim.test.mjs
```

### B. 从 git 历史取回整模块（不改当前分支）

```bash
git show eb67922:lib/pwsh-slim.js > /tmp/pwsh-slim.js   # 或任一后继提交 7ca99cc / 4ee2102 / 9d0247a
git diff eb67922 9d0247a -- lib/pwsh-slim.js            # 四个提交之间的演进
```

### C. 把 P1 装回代码（确认要重新启用时）

```bash
# 1) 放回模块（与归档副本等价）
cp research/issue-129/archive/2026-12-16-p1-p2-retirement/lib/pwsh-slim.js lib/pwsh-slim.js
# 2) 恢复 core/bundle/checksums 三处接线（反向 diff）
git apply research/issue-129/archive/2026-12-16-p1-p2-retirement/p1-wiring.patch
# 3) 重算包内校验和（不要手改 JSON）
node scripts/sync-checksums.mjs
# 4) 验证
node research/issue-129/archive/2026-12-16-p1-p2-retirement/test/pwsh-slim.test.mjs
node scripts/verify-core.mjs
node scripts/sync-checksums.mjs --check
```

注意：恢复后 P1 会重新进入「Windows + fl-bash 共存」的生效路径；若要再次评估收益，请按
[实验目录](../../experiments/pwsh-slim-ablation/README.md) 的三因子设计与配对检验重跑，不要直接引用历史正确率差异。

### D. 只想复现实验，不装回生产代码

用 [`../../experiments/pwsh-slim-ablation/plugin/`](../../experiments/pwsh-slim-ablation/plugin/) 的 8 臂插件与
该目录 README 的 `bench.py setup` / `run-clean29-exp1.sh` 命令；数据与统计见 `summary.json`。

## 8. 证据与进一步阅读

| 内容 | 位置 |
|---|---|
| D×C×M 八臂消融（任务书称「实验 4」，归档内标题「实验 1」） | [`../../experiments/pwsh-slim-ablation/README.md`](../../experiments/pwsh-slim-ablation/README.md) |
| 同上的机器可读统计 | [`../../experiments/pwsh-slim-ablation/summary.json`](../../experiments/pwsh-slim-ablation/summary.json) / `summary.md` |
| 缓存/压缩混杂控制（归档内标题「实验 4」） | [`../../experiments/cache-compaction/README.md`](../../experiments/cache-compaction/README.md) |
| 行为收益验收包（误路由 23/59→0/17、`run_in_background` 1→0） | [`../../verification/README.md`](../../verification/README.md) |
| 研究全程与 §3.3 口径修正、§7 补做实验 | [`../../README.md`](../../README.md) |
| 研究与实验归档总览 | [`../../../../docs/研究与实验归档.md`](../../../../docs/研究与实验归档.md) |
| 决策记录（含决策表、失败记录位置、审计口径） | [`../../../../docs/决策记录-2026-12-16-P1-P2退役与失败记录归档.md`](../../../../docs/决策记录-2026-12-16-P1-P2退役与失败记录归档.md) |

## 9. 未验证项

- 本文档是**归档与索引**，不含新实测：没有重跑 8 臂、没有新模型调用。数值全部引自上述归档文件。
- 「58 页审计」原文不随本公开分支发布；其 §7.3 的动态验证项为 **UNVERIFIED**（详见决策记录 §7）。
- P1 删除后，本仓库不再有覆盖 `pwsh` 描述改写的集成测试（3 项随归档保存并可在归档目录单独运行）。
