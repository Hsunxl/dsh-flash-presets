# 实验 1 单次真实 DSH 调用验证报告（pwsh-ab-eval 三因子）

- 时间：2026-12-15 23:18（本地）
- 宿主：DSH 0.3.0-rc.2（node <node-root>/node_modules/@deepseek-ai/dsh/lib/bin.js，profile bench-ab1）
- 模型/网关：mistral/deepseek-v4-1-flash-1017，reasoning_effort=max，http://127.0.0.1:3425/v1（直连网关，不走记账代理；单次验证不进 stage1 结果）
- 脚本：`<exp1-root>/ab1_logs/single_validate.py`（用 bench 的 isolation.clean_env / materialize_patches / resolve_dsh 组出与正式跑相同的 common + lean-a-original + exp1 覆盖层组合）；日志：`single-validate.log`、`single-validate.ndjson`、`single-validate/<arm>/summary.json`、`single-validate/<arm>/events.jsonl`、`single-validate/<arm>/stderr.txt`、`single-validate/<arm>/session/`
- 提示词要求模型在 run_code 里调用 pwsh 绑定执行 `ls -la`（工作目录含 alpha.txt/beta.txt/notes.md），对 amp-111 与 amp-000 各跑一次。

## 运行结果（摘要）

| 检查项 | amp-111 (D=1,C=1,M=1) | amp-000 (D=0,C=0,M=0) |
|---|---|---|
| 进程退出码 | 0 | 0 |
| 会话 system/message 中 pwsh 绑定描述含 PWSH_ROUTING_NOTE（D） | true | false |
| 会话 system/message 中存在独立 systemPrompt section（text == PWSH_ROUTING_NOTE，C） | true | false |
| 模型请求的 pwsh 调用 | 1（arguments: description="List files", command="ls -la"） | 1（同左） |
| 插件日志 redirect 事件（pwsh→fl_bash） | 1（firstToken=ls, callId=chatcmpl-tool-aad7efd10e966821:ptc:1） | 0 |
| 插件日志 redirect-result-error | 0 | 0 |
| 会话中 pwsh 调用结果 isError | false | false |
| 会话中 pwsh 调用结果文本 | fl_bash 输出：`total 3 ... alpha.txt beta.txt notes.md` | pwsh 原生执行：`[stderr] Get-ChildItem: 找不到与参数名称 'la' 匹配的参数。 [exit code: 1]` |
| INVALID_TOOL_OUTPUT / ToolOutputError / ToolNotFoundError | 均未出现 | 均未出现 |
| 插件 apply 实际收到的 config | {description:true, promptSection:true, dispatch:true} | {description:false, promptSection:false, dispatch:false} |

## 关键结论

1. D 因子：amp-111 的 pwsh 绑定描述前置了 3 句路由声明（在会话 system/message 的 tools:sdk 声明里可见）；amp-000 保持宿主原文。
2. C 因子：amp-111 注册的 systemPrompt section 以独立文本块出现在 system/message，文本与 PWSH_ROUTING_NOTE 逐字相等；amp-000 未注册。
3. M 因子：amp-111 下模型用 pwsh 调 `ls -la` 被 tools/execute 重定向到 fl_bash 定义并按其输出契约校验/渲染，结果正常（列出 alpha.txt/beta.txt/notes.md），无 INVALID_TOOL_OUTPUT；amp-000 无重定向，`ls -la` 落到 pwsh 的 Get-ChildItem 别名并报参数错误（证实误路由场景存在）。
4. 同一轮 setup 日志 `setup.log` 证明 8 臂 --dump-config 的 pwsh-ab-eval 行布尔值与臂名逐位一致（88 项金丝雀/保真/探针/通行证检查，0 个 ✘）。
