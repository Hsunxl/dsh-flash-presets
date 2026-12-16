# U4 · `drainGraceMs` 真机子进程复现

本目录把原先只放在仓库外临时目录的复现脚本与结果收进 fork，便于复核和回归。它是 **U4 排空语义**的真机证据，不是 issue #129 旧 P1 能力实验的一部分，也不使用任何模型 API。

## 本次复跑

- 日期：2026-12-16
- 仓库/提交：`D:/A_Whats_DSH/dsh-flash-presets`，`09731526aade266359c7522b7f8b9f0c9f0853f8`（测试脚本入库前的工作树基线；产品代码与脚本均取自该工作树）
- 运行环境：Windows 11，Node.js `v26.14.0`
- 命令（仓库根目录）：`node research/issue-129/verification/u4-drain/repro-u4-drain.mjs`
- 结果：exit code `0`，stdout 原文见 [`evidence-0973152.log`](evidence-0973152.log)，末行 `U4_REPRO_PASS foreground+background`。

## 五个用例（本次新鲜输出）

| 路径 | `drainGraceMs` | 根进程退出后/总耗时 | 根输出 | 后裔迟到尾部输出 | 状态标记 |
|---|---:|---:|---|---|---|
| background | 150 | root exit 后 `175 ms` 结束 | ROOT 已捕获 | 未捕获（子进程约 800 ms 才写） | `output pipes closed after process exit ... drainGraceMs=150` |
| background | 400 | root exit 后 `418 ms` 结束 | ROOT 已捕获 | 未捕获 | 同上，`drainGraceMs=400` |
| background | 0 | root exit 后 `904 ms` 结束（尾写事件滞后约 `890 ms`） | ROOT 已捕获 | TAIL 已捕获 | 无强制截断标记 |
| foreground | 150 | 总耗时 `392 ms` | FGROOT 已捕获 | 未捕获 | `error` 字段含截断标记与 `drainGraceMs=150` |
| foreground | 0 | 总耗时 `903 ms` | FGROOT 已捕获 | FGTAIL 已捕获 | 无截断标记 |

这些数值是本次运行观测，受调度影响不应写死为常量；断言约束的是语义：有限 grace 下根进程输出保留、晚到尾部不冒充完整、标记携带实际 grace，`0` 等管道真正关闭并收到尾部。原临时目录的上一轮结果（177/420/937 ms 等）是历史观测，不覆盖；当前可引用证据以本目录日志为准。

## 覆盖范围与边界

- 脚本导入当前仓库的 `lib/fl-bash.js`，调用真实的前台 `runFlashSh` 与后台 `toolDefinition(...).execute({run_in_background:true})` 路径；子进程是真实 Node 进程，根进程启动 detached 后裔继承 stdout/stderr 后先退出，复现“根进程已退出但管道仍被后裔持有”。
- **沙箱是桩**：`sandbox.confine` 仅返回测试 argv，`jobs` 是记录输出的 mock；因此本证据不证明真实 `dsh-sandbox-local`、真实 DSH desktop/host、待命池或所有 Windows 句柄场景。它针对的是 U4 在真实 Windows 进程/匿名管道层面的排空行为。
- 原脚本硬编码的临时工作树绝对路径与临时目录已去除：脚本从自身位置定位仓库根，fixture 建在 `os.tmpdir()` 下并在成功后清理。原始 `D:/E1/repro-u4-drain.mjs`、`.log` 未被本目录替换或删除；如需追溯更早一轮观测仍可查看，但本目录是入库可复核版本。
- 复现脚本目前是人工真机 gate，未接入 Linux/跨平台 `npm run verify`。改动 `lib/fl-bash.js` 的退出排空分支或升级宿主时应重跑，并同时跑仓库既有单测/宿主测试。
