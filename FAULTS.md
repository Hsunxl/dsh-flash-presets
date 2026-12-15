# 故障台账（dsh-flash-presets）

> 范围：当前 `main`（`d38c68b`，已并入 `fix/high-risk-config-priority`）。
> 规则：只记录可复现的故障或明确的验证缺口；没有真机证据的项标 `UNVERIFIED`，不标“已修复”。

| ID | 类型 | 现象 | 复现 | 根因 | 修复 | 回归 | 真机状态 |
|---|---|---|---|---|---|---|---|
| F-001 | 测试假失败 | `host.mjs` 在 DSH 0.3.0-rc.2 报 1 项失败：`定义带对象型输出 schema` | `FLASH_SH_TEST_BIN=…/flash-sh.exe DSH_HOST_NM=<rc.2 的 @deepseek-ai/dsh/node_modules> node plugins/flash-sh/test/host.mjs` | 测试断言只认 `def.output.type === "object"`；rc.2 暴露的是 `def.output.schema = { oneOf: [...] }`（M1 的 OUTPUT_SCHEMA 包装） | 已修：断言改为递归收集 `oneOf`/`anyOf` 里的对象分支，并在分支声明了 `properties` 时要求含 `exitCode` | `host.mjs` 全部用例通过（rc.2 真实宿主包，2026-12-16） | PASS |
| F-002 | 行为验证缺口 | `L5` 修改了 `flash-lean-ptc-v3-balance` 的规则 1 文本，模型行为未做 A/B | 对比 `presets/flash-lean-ptc-v3-balance.patch.yml` 第 1 条；未跑模型对照 | 这是提示词行为变更，不是纯代码修复；静态校验不能证明行为 | 已合并文本；若要做行为结论需单独 A/B | `npm run verify` 只覆盖文本/规则数，不覆盖模型行为 | UNVERIFIED |
| F-003 | 真机验证缺口 | `real-dsh.sh` 未执行 | `DSH_REAL_NM=… FLASH_SH_TEST_BIN=… bash plugins/flash-sh/test/real-dsh.sh` | 脚本按 POSIX 宿主编写：`#!/bin/sh` 包装 dsh、`mktemp` 的 `/tmp/…` 原生 dsh 会按当前盘解析；且第 1 步断言“非 Windows x64 应被拒绝”，在 win32 宿主上前提不成立。**追加（2026-12-16）**：解包步骤把带盘符的绝对路径交给 `tar`，GNU tar 把 `C:` 当远端主机 → 环境相关失败 | 已修：①加 `IS_WIN` 分支（node `os.tmpdir` 原生路径、复用 PATH 里的 dsh、第 1 步改为断言接受）②解包前先拷进同目录，`tar` 只收相对名 `_src.tgz`，参数里不再出现盘符 | `real-dsh.sh` 14/14 通过（dsh 0.3.0-rc.2，node v26.14.0，pnpm 11.28.5）；原生工作目录重跑仍 14/14 | PASS |
| F-004 | 真机验证缺口 | `sandbox-real.mjs` 未执行 | `FLASH_SH_TEST_BIN=… DSH_HOST_NM=<rc.2 的 node_modules> SANDBOX_REQUIRE=1 node plugins/flash-sh/test/sandbox-real.mjs` | 需要真实 `dsh-sandbox-local` + Windows ACL runner；此前未补跑 | 无需修代码，补跑即可 | `sandbox-real.mjs` 53 项全部通过（真实 confide：工作区外写被拒、审批升级、待命池、超时/取消、argv 原样、启动延迟） | PASS |

## 已验证（不是故障，留作基线）

- `npm run verify`：`d38c68b` + 本轮改动上 **EXIT=0**。
- `read-regress`：**102/102 通过**（Windows，vendor `flash-sh.exe`）。
- `job-tree`：**全部通过**（含 find/xargs 孙进程与父进程强杀）。
- `standby-output`：**2/2 通过**。
- `host.mjs`：**全部通过**（含 F-001 修好的 oneOf 断言）。
- `real-dsh.sh`：**14/14 通过**（真实 DSH 安装：tgz add、dump-config、dump-config-schema、探针启动、`ctx.tools.execute` 执行 probe-42）。
- `sandbox-real.mjs`：**53/53 通过**；启动延迟：沙箱待命中位 27 ms / p90 29 ms，直启沙箱 362 ms / p90 382 ms，不沙箱直启 78 ms（15 次采样）。
- `delivery-gate` spawn 失败分类：**27 项通过**（ENOENT→跳过验收，EACCES/EPERM/ENOEXEC→失败）。
- `tool-concurrency`：**17/17 通过**，且已随本轮改动接入 `npm run verify`（此前不在任何闸门里）。

## 待补的一次性证据

- F-002：`balance` 规则 1 的措辞改动没有行为对照；若要在下一版对外说“这条规则有效”，必须先跑 A/B，否则保持 `UNVERIFIED`。