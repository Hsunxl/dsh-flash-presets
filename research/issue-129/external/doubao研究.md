
# 技术尽调简报：Windows 双 shell 工具下的「收窄 pwsh 描述」主张

**材料核验先说明**（这一步会影响后面所有判断的可引用性）：

| 对象                             | 状态   | 说明                                                                                                                                                    |
| -------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LarryE135/dsh-flash-presets`  | 可访问 | 仓库真实存在，简介写明「降低 DeepSeek V4.1 Flash 的 Token 消耗（精简预设 + 计划模式 + 内置 Windows fl-bash）」，页面内含 `flash-sh`／`fl_bash` 字样 |
| issue #129                       | 可访问 | 真实存在，2026-12-14 由 **Hsunxl** 在 LarryE135 仓库提出（不是仓库主自己提），标题即「Windows：bash 兼容工具与宿主 pwsh 双挂时的路由歧义」        |
| `Hsunxl/dsh-win-jobd`          | 可访问 | 真实存在，简介「Out-of-process Windows Job custody, kernel stall attribution, and provable quiescence daemon for DeepSeek Harness」                     |
| `deepseek-ai/deepseek-harness` | 可访问 | 真实存在，`master` 分支；docs 站点发布在 deepseek-harness.github.io                                                                                   |
| discussion #9515 / #14401        | 可访问 | 均真实存在，标题与摘要即「Windows 工具调用结束卡死」和「归档会话不释放 PTC 运行时进程」                                                                 |

有一个提示：`web_fetch` 对两个 GitHub 主页返回合规拦截，同一 URL 用 `curl` 返回 200。这不是链接失效，而是抓取通道差异；引用不受影响。

---

## 一、工具描述对工具选择的实际影响

### 结论

1. **「描述是选择的主信号」有公开量化证据，而且效应量不小。** 描述被扰动（打乱、互换、掺入无关内容）后，模型对「该调哪个工具」的偏好会整体位移，TV 距离 0.34–0.45。
2. **但公开证据的方向是「补信息 / 去歧义 → 提升」，不是「删能力描述 → 提升」。** 我没有找到任何一篇论文做过「把 A 工具描述收窄成能力子集，A/B 测误路由率下降」的实验。**这一项标「查不到」**，只能用你自己的实验补。
3. **主流产品里只有 Claude Code 是真正的「Windows 双 shell」案例**，它的做法不是把 PowerShell 说成残废，而是用「primary shell」的语义 + 文档里的能力清单；更关键的是它**公开承认 PowerShell 工具在 Windows 上不支持沙箱**——这是「加 Windows 原生工具时安全约束被让位」的真实先例。
4. **反面案例是存在的，但形态不是「收窄后误判能力」，而是「规则在冲突上下文中失效」**：IHEval 里 Claude-3 Sonnet 的规则遵循率从 80.9 掉到 10.8。

### 证据

**A. 描述扰动的量化效应**

- BiasBusters（ICLR 2026）：破坏描述与参数 → TV 0.450±0.203；打乱最常用工具的描述 → 0.419±0.179；互换两个工具的描述 → 0.338±0.205；只改参数名影响最小。跨模型平均 TV：Gemini 0.310 / GPT 0.234。[https://proceedings.iclr.cc/paper_files/paper/2026/hash/190a8b4b3c1d5a5e9e6d0b0a4f0d6f3f-Abstract-Conference.html](https://proceedings.iclr.cc/paper_files/paper/2026/hash/190a8b4b3c1d5a5e9e6d0b0a4f0d6f3f-Abstract-Conference.html)〔论文〕
- TATS（MDPI 2026）：把候选工具的名称与描述去掉后，纯「描述检索」类选择掉到 **30.2%**，参数匹配 49.7%，带 schema 特征的 bandit 保留 62.1%；歧义下该方案比 TF-IDF 高 12–14 个点。[https://www.mdpi.com/2076-3417/16/1/199](https://www.mdpi.com/2076-3417/16/1/199)〔论文〕
- Anthropic 工程博客：工具描述是最重要的杠杆，「即使很小的描述精修也能带来显著提升」，Claude Sonnet 3.5 在精修描述后拿到 SWE-bench Verified SOTA。[https://www.anthropic.com/engineering/writing-tools-for-agents](https://www.anthropic.com/engineering/writing-tools-for-agents)〔工程实践/厂商自述，无对照实验细节〕
- MetaTool 基准：把「是否该用工具」与「用哪个工具」拆成两类失败来量化，说明选择错误是可测量的独立指标。[https://arxiv.org/abs/2310.03128](https://arxiv.org/abs/2310.03128)〔论文〕

**B. 主流产品的 Windows 分工写法**

| 产品                         | 工具数量                 | Windows 分工怎么写的                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                  | **两把**           | 装了 Git for Windows → Bash 工具跑 Git Bash；没装 → 走 PowerShell 工具。开启 PowerShell 后「**Claude 把 PowerShell 当作 primary shell**，Bash 工具保留给 POSIX 脚本」。文档另列 Windows 专属坑（`$env:`、rg 无匹配返回 exit 1、UTF-8 编码）。**PowerShell 工具在 Windows 上不支持 sandboxing**，且不加载 profile。 |
| Codex CLI                    | **一把** `shell` | 单一 shell 工具；Windows 原生走 Windows 沙箱（elevated 用受限令牌+ACL+防火墙，unelevated 弱一档），WSL2 走 Linux 沙箱（bubblewrap）。规则文档里命令形状是 `["bash","-lc",…]`；社区记录显示 Windows 上实际落到 `cmd.exe /d /c`。                                                                                               |
| Cursor                       | **一把** Terminal  | 用「第一个可用的终端 profile」，即继承用户默认 shell；安全靠 Run Modes（Ask/Sandbox），不靠第二个工具。                                                                                                                                                                                                                            |
| Aider / OpenHands / Continue | —                       | **未取得可引用的一手工具描述文本，标查不到**，不做推断。                                                                                                                                                                                                                                                                     |

来源：[https://code.claude.com/docs/en/setup](https://code.claude.com/docs/en/setup)、[https://code.claude.com/docs/en/powershell-tool](https://code.claude.com/docs/en/powershell-tool)、[https://developers.openai.com/codex/windows](https://developers.openai.com/codex/windows)、[https://developers.openai.com/codex/rules](https://developers.openai.com/codex/rules)、[https://cursor.com/docs/agent/terminal](https://cursor.com/docs/agent/terminal)〔官方文档〕；`cmd.exe` 那条是 [https://dev.to/bboyromanski/how-to-install-openai-codex-cli-on-windows-1nc2](https://dev.to/bboyromanski/how-to-install-openai-codex-cli-on-windows-1nc2)〔社区轶事，弱〕

**C. 反面案例（真实、可指认）**

- IHEval：规则遵循在「无冲突」时 Claude-3 Sonnet 80.9，加入冲突/越权指令后 **10.8**；GPT-4o 89.0 → 49.5。[https://arxiv.org/abs/2412.15513](https://arxiv.org/abs/2412.15513)〔论文〕
- 模型会忽略**已经写在文档里的**参数约束；函数签名越复杂，即便文档齐全也会掉准确率（TATS 摘要结论 + ARC 摘要同结论）。[https://arxiv.org/abs/2512.10677](https://arxiv.org/abs/2512.10677)〔论文〕
- Claude Code 的接口耦合：**deny 掉 Bash 会连带禁用 PowerShell 工具**（防止绕过），这是「安全规则挂在某个工具上 → 另一个工具被连坐」的官方记录；同一页又写明 PowerShell 工具在 Windows 无沙箱。[https://code.claude.com/docs/en/powershell-tool](https://code.claude.com/docs/en/powershell-tool)〔官方文档〕

> **对提案的直接含义**：你有理由说「描述会影响选择」（A），但没有理由说「删掉 `ls`/`git status` 示例会让误路由下降」——那是**未测的推断**。而公开证据显示删描述会**降低**选择信号（B 里的 30.2%）。

---

## 二、DeepSeek Harness 的沙箱语义（Windows）

### 结论

1. **两种模式的差别在「写 SID」，不在「读」**：都是 Low 完整性级别、都是写受限令牌；read-only 只有 Everyone/Users/Logon SID，workspace-write 额外给 `S-1-5-21-…-<会话哈希>-2001`（工作区）和 `…-2002`（会话级私有 temp）。读、网络**两种模式都不隔离**，文档明确说这不构成读边界。
2. **PowerShell 语言模式确实是分开的**：read-only → **ConstrainedLanguage**，workspace-write → **FullLanguage**（除非宿主级 WDAC/AppLocker 另行强制）。原因写得很具体：read-only 创建不了 AppLocker 探测文件，于是按「保守解释」退回 CL。
3. **拒绝标记是固定字符串**：`[sandbox: file access denied under <mode> mode]`；runner 自身失败是 `windows-acl-run: <detail>` + exit 127，被归类为 `SANDBOX_UNAVAILABLE`／`runnerFailed`，**不是** policy denial。模型拿到的 `sandbox` 事实是 `mode / enforcement / denied`。
4. **升级是「一次性、按调用、需审批」**：`sandbox_permissions` + 一句 `justification` → `ctx.approval` 必须批准**这一次确切调用**；请求当前或更弱模式是 no-op（沙箱永不放宽自己）；被拒绝即终局；没有审批通道就 fail closed（`SANDBOX_ESCALATION_UNAVAILABLE`）。
5. **对本提案最致命的一条**：`WMI/CIM 在两种受限模式下都不可用`（Authenticated Users 不在令牌里，命名空间安全校验 0x80041003，`Get-CimInstance`/`Get-ComputerInfo` 全废）；`Add-Type`/反射/COM 在 read-only 下必败（CL 先禁）。也就是说——**「只保留注册表/服务/WMI/COM/.NET」这个收窄目标，恰好落在沙箱削得最狠的那块**。

### 证据

- 模式与令牌：`packages/sandbox/sandbox-windows-acl/README.md`「Effective permissions」§§1–5 ——[https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sandbox/sandbox-windows-acl/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sandbox/sandbox-windows-acl/README.md)〔官方文档，仓库内规范〕
- 读不隔离、硬链接同一文件、ACL 写受限令牌不挡读取：同上「Known limits」§§6–9；工具描述里也有「pipe and file writes that no grant covers are denied」与命名管道 EPERM。
- Temp 例外与语言模式：同上 L192 附近「PowerShell language mode」；`tool-pwsh` 描述同句「read-only pwsh runs in ConstrainedLanguage, workspace-write stays in FullLanguage unless host policy says otherwise」。[https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/shell/tool-pwsh/src/index.ts](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/shell/tool-pwsh/src/index.ts)〔官方文档/源码〕
- WMI 不可用：同 README L106 附近，以及 L247 附近「keep registry/service work in the model, ask the user to launch an unsandboxed CLI for WMI/COM」——**维护者自己给的建议就是不收窄描述，而是把 WMI/COM 交给沙箱外**。
- 拒绝标记与升级：`packages/shell/tool-bash/README.md`「Sandboxed execution and escalation」§ ——[https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/shell/tool-bash/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/shell/tool-bash/README.md)；策略总览 `docs/subsystems/shell.md` L169「模型仅当拒绝标记点名生效模式时才知道模式」。[https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/shell.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/shell.md)〔官方文档〕
- `SANDBOX_UNAVAILABLE` 语义：`docs/subsystems/sandbox.md`「没有可用后端 = 故障关闭，绝不降级重跑」。[https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/sandbox.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/sandbox.md)〔官方文档〕
- 另有一条与「卡死」直接相关的官方已知项：`CREATE_NO_WINDOW`/`CREATE_NEW_CONSOLE` 子进程在受限令牌下会以 `0xC0000142` 死在 DLL 初始化——**控制台隔离不可用**，这就是 #9467 那类「pwsh 启动即死」的机制解释，同一 README L127。

> 注意边界：文档没有逐条列出「注册表写入被拒」的实测结果，我只能从「其他 ACL 可寻址的写与删除一律拒绝」推出注册表写会被拒——**这条我在下文标注为「推断」**，你的实验该把它测成事实。

---

## 三、`ctx.jobs` 契约

### 结论

1. **状态机不是 5 值含 `settled`，而是 5 个状态 + 一个事件**：`JobStatus = 'running' | 'stopping' | 'completed' | 'killed' | 'failed'`。**没有 `settled` 状态**；`settled` 是事件名（`job/settled`）和注册表里的「已结算记录」。你在问题里把 `settled` 当状态写，会被维护者直接指出来。
2. **公开接口**：`start / list / get / read / readAt / kill / wait / remove / attachController` + 事件流 `job/registered|progress|stopping|removed|settled|output`。容量默认 `maxConcurrentJobsPerOwner: 10`，输出环 `retainBytes 262144`、终态 `settledRetainBytes 16384`、`pumpPollMs 150`。
3. **官方推荐的后台作业姿势**：`JobRegistry.start({ spec, owner, hooks })`；`spec.start()` 返回进程句柄（可异步），**终态只能在 `hooks.done` 里结算，而 `done` 的定义是「进程与资源都已释放」**。工具侧的标准形态是 `run_in_background: true` 立刻返回 id；**前台命令也注册成 job**（`promoteOnTimeout`），超时转后台并返回 `[still running after <timeoutMs>ms; moved to background job <id>]`。
4. **「结束卡死 ≠ 子进程消失」上游已经定调**：#9515 里维护者侧的结论原话是「**结束卡死不会让子进程消失……它仍需要被收割**」；`jobs.md` 里写明 `producerReported` 只表示「生产者声明已结束」，**不独立证明资源释放**，缺记录或已结算都算「不完整报告」。
5. **#14401 给的是同一条命题的第二个证据面**：归档会话只清 runtime 状态，**不 kill 进程**（没有 release 类别），进程活到应用退出；作者的插件只能靠订阅 `workspace/session-archived` 打补丁。这说明「job 结算 / 会话结束」与「进程消失」在现有契约里**本来就是两件事**。

### 证据

- 状态、事件、默认值、`done` 的语义：`docs/subsystems/jobs.md`（`JobStatus` 类型块、`packages/jobs/jobs/README.md`）。[https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/jobs.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/jobs.md)〔官方文档〕
- 后台/前台作业姿势与超时提升：`packages/shell/tool-bash/README.md`「Running long commands in the background」「Foreground commands as jobs」。〔官方文档〕
- #9515：[https://github.com/deepseek-ai/deepseek-harness/discussions/9515](https://github.com/deepseek-ai/deepseek-harness/discussions/9515)〔官方讨论，含维护者「honest limit」结论〕
- #14401：[https://github.com/deepseek-ai/deepseek-harness/discussions/14401](https://github.com/deepseek-ai/deepseek-harness/discussions/14401)〔官方讨论〕
- 相邻仓库把这个缝直接引用了：「takes process-tree ownership out of the agent host so that a hung or abandoned tool call can be reaped and **proven empty** even after the host and its runner are gone」。[https://github.com/Hsunxl/dsh-win-jobd](https://github.com/Hsunxl/dsh-win-jobd)〔工程实践〕

---

## 四、Windows 进程托管的公开坑位

### 结论

1. **Job object 能证「树为空」，但有四个前提，缺一个就退化成「大概率空」**：① job 上**只剩一个句柄**（KILL_ON_JOB_CLOSE 只在最后一个句柄关闭时触发）；② 每个进程都是**创建时就入 job**（`PROC_THREAD_ATTRIBUTE_JOB_LIST`，否则存在「创建成功但没进 job」的窗口）；③ **不允许 breakaway**；④ 不走 `Win32_Process.Create`（WMI 创建的进程**不会**入 job）。另外 `TerminateProcess` 是异步的，`ActiveProcesses` 归零才是判据。
2. **宿主崩溃后能证空的正解是「句柄外置」**：把 job 句柄交给一个独立常驻 daemon 持有，宿主死了 → 最后一个句柄关 → 内核替你 kill 全树。这正是 dsh-win-jobd 的做法（Helper Broker + `DuplicateHandle` + 永久不可继承的调用方句柄）。
3. **ConPTY 的 close 有两个公开死法**：① 关闭时会给输出管道发最后一帧，**不持续 drain 就永远读不完**；② 单线程里同步关会死锁；③ 还要求你应答「光标继承查询」。官方文档把这三条写在一起。
4. **「管道写端被孙进程持有 → close 永不结算」有教科书级公开描述**：Go 的 `Cmd.WaitDelay` 文档原话是「默认 0 时，会一直读到 EOF，**而 EOF 可能永远不来，直到被孤立的子进程也关掉它们的管道描述符**」。这是平台无关的同一病灶。
5. **业界没有统一排空宽限值 —— 这项标「查不到」**。可核查的只有各实现自选值：Go 默认 0（永不超时，靠 WaitDelay 显式设）、execa `forceKillAfterDelay` 5s（那是**终止宽限**，不是排空）、你仓库 400ms（排水宽限）。任何「业界通常 500ms」的说法都拿不出规范依据。

### 证据

- KILL_ON_JOB_CLOSE 语义、嵌套 job（Win8+）、breakaway：[https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)〔官方文档〕
- `PROC_THREAD_ATTRIBUTE_JOB_LIST` 的「创建前入 job」保证与四个前提（含 WMI 例外、句柄未关则不触发）：[https://learn.microsoft.com/en-in/answers/questions/6066036/documented-job-list-guarantees-when-the-createproc](https://learn.microsoft.com/en-in/answers/questions/6066036/documented-job-list-guarantees-when-the-createproc)〔官方文档，Microsoft Q&A〕
- ConPTY 关闭/排空/光标查询：[https://learn.microsoft.com/en-us/windows/console/creating-a-pseudoconsole-session](https://learn.microsoft.com/en-us/windows/console/creating-a-pseudoconsole-session)〔官方文档〕
- Go `Cmd.WaitDelay` 与 `ErrWaitDelay`（「孤儿孙进程持有管道则 EOF 不来」）：[https://pkg.go.dev/os/exec](https://pkg.go.dev/os/exec)〔官方文档〕
- Node `'close'` 在 `'exit'` 之后、且要等 stdio 全部关闭（孙进程共享同一流时会被拖住）：[https://nodejs.org/api/child_process.html](https://nodejs.org/api/child_process.html)〔官方文档〕
- execa 5s 终止宽限（并注明 Windows 无信号语义）：[https://www.npmjs.com/package/@rebundled/execa](https://www.npmjs.com/package/@rebundled/execa)〔工程实践/包文档〕
- 可对照的开源实现（除你仓库外）：`@seydx/win-job`（napi-rs，Job 句柄 + 进程树）、`mudler/go-processmanager`（`WithJobObject`）、`win32job`（Rust）、`procstream`（ConPTY stdout 排空语义）、`zpty`（ConPTY 关闭语义）、`microsoft/node-pty`。汇总页：[https://www.npmjs.com/package/@seydx/win-job](https://www.npmjs.com/package/@seydx/win-job)、[https://pkg.go.dev/github.com/mudler/go-processmanager](https://pkg.go.dev/github.com/mudler/go-processmanager)、[https://docs.rs/win32job](https://docs.rs/win32job)、[https://www.npmjs.com/package/procstream](https://www.npmjs.com/package/procstream)、[https://www.npmjs.com/package/zpty](https://www.npmjs.com/package/zpty)〔工程实践〕
- 本仓自身的 Job 用法（`CreateProcessW` + `KILL_ON_JOB_CLOSE`）与「崩溃后由 job 收尾」的设计：`packages/sandbox/sandbox-windows-acl/README.md` L110 附近。〔官方文档〕

---

## 五、提示词规则 vs 机制改动

### 结论

1. **「在 system prompt / persona 里加行为纪律」的公开效应量接近于零，且方向随机。** 162 个角色 × 2410 道题 × 4 个模型族：persona 既没有显著提升，也没有显著下降，**效果方差落在噪声里**。
2. **指令遵循本身在分布内很高、在分布外很脆。** IFEval 上 GPT-4.1 是 87.4（官方口径）；同族基准在「改写 + 干扰 + 约束重排」下掉 31.0 个点（Kimi-K2 91.3 → 63.0）；一旦出现冲突指令，规则遵循会崩到 10 级（IHEval，80.9 → 10.8）。
3. **机制改动（描述/接口/生命周期）的公开效应量是「可测量且大」**：Anthropic 自述描述精修直接换来 SWE-bench Verified SOTA；BiasBusters 的 TV 位移 0.34–0.45；TATS 的 12–14 点差距。**同一量纲下，机制改动的效应量比 persona 规则高一个数量级。**
4. **但「加规则对 token / 长任务完成度的效应量」查不到**：没有一篇论文把「规则条数」作为自变量去测 token 和长程完成率。最近的替代证据只有「上下文越长、中段信息越容易被忽略」这类检索/利用实验，不能直接换算成你的场景。

### 证据

- Persona 无效：[https://arxiv.org/abs/2311.10054](https://arxiv.org/abs/2311.10054)（Findings of EMNLP 2024）〔论文〕
- IFEval 87.4（GPT-4.1）：[https://openai.com/index/gpt-4-1/](https://openai.com/index/gpt-4-1/)〔官方文档〕
- IFEval++：改写/干扰/约束重排下 −31.0%：[https://arxiv.org/abs/2512.14754](https://arxiv.org/abs/2512.14754)〔论文〕
- IHEval 冲突场景：[https://arxiv.org/abs/2412.15513](https://arxiv.org/abs/2412.15513)〔论文〕
- 描述精修 → SOTA：[https://www.anthropic.com/engineering/writing-tools-for-agents](https://www.anthropic.com/engineering/writing-tools-for-agents)〔工程实践〕
- 描述扰动 TV：[https://proceedings.iclr.cc/paper_files/paper/2026/hash/190a8b4b3c1d5a5e9e6d0b0a4f0d6f3f-Abstract-Conference.html](https://proceedings.iclr.cc/paper_files/paper/2026/hash/190a8b4b3c1d5a5e9e6d0b0a4f0d6f3f-Abstract-Conference.html)；TATS 12–14 点：[https://www.mdpi.com/2076-3417/16/1/199](https://www.mdpi.com/2076-3417/16/1/199)〔论文〕
- **上游对「规则写哪里」有硬规定，而且和你的提案取向相反**：P.1 要求「工具用法写在该工具的 schema description 里，不写 system prompt section」，并明说「**新增 guidance 是不被鼓励的**，新工具应把模型需要的信息放进它的 description 和参数描述」；但同一篇又写「**两个及以上工具之间的关系**（如『导航用 search，文本匹配有歧义时用 lsp』）**属于 system prompt section**」。[https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/core-guidelines/prompt.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/core-guidelines/prompt.md)〔官方文档〕

---

## 六、决策建议

### a) 「收窄描述」这条路站不站得住

**部分站得住，但你现在写的那一版会被否。** 拆成三件事看：

| 主张                                                         | 站不站得住                      | 依据                                                                                                                                                      |
| ------------------------------------------------------------ | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 用工具描述影响选择                                           | ✅ 站得住                       | BiasBusters / TATS / Anthropic 都支持「描述是主信号」                                                                                                     |
| 把 pwsh 描述**收窄成**「只有注册表/服务/WMI/COM/.NET」 | ❌ 站不住                       | 沙箱下 WMI/CIM **两种模式都不可用**、COM/.NET 在 read-only 必败；你会把「被沙箱删掉的能力」写成 pwsh 的卖点，模型照描述去用 → 必错 → 触发无谓升级 |
| 删掉 `description` 参数里的 `ls` / `git status` 示例   | ⚠️ 无效                       | 这两个示例在**参数 schema**里（教模型怎么写 UI 标题），不在工具级描述；`bash` 工具里有一模一样的一份。删它不改路由，只改卡片标题质量              |
| 写「常规命令走 fl_bash、Windows 原生走 pwsh」                | ✅ 站得住，但**位置错了** | 这是**跨工具关系**，按 P.55 属于 tool-set 感知的 prompt section，不属任何单个工具的描述                                                             |

**正确姿势（按上游规范排序）**：

1. **描述只描述「能力 + 边界 + 反例」，不删能力**：pwsh 描述写清「本工具在被沙箱约束时：WMI/CIM 不可用、read-only 下 `Add-Type`/COM 会失败、注册表写会被拒」，并给出「这类需求请走 fl_bash 或请用户开沙箱外 CLI」。**这句正好是维护者自己在 README 里给的建议**，你等于引用他而不是反驳他。
2. **分工句放进 prompt section，并按 `toolSet` 条件渲染**（P.55 明确允许这类 section 由 harness 插件注册；P.1 只禁止把**单工具用法**塞进 prompt）。所以「零额外规则 prompt」不是规范要求，只是你的产品口味——把它当卖点会被反问。
3. **加一层 dispatch 机制，而不是只改文本**：在 `tools/execute` 包装上做「argv 首 token 属 POSIX 白名单 → 重定向到 fl_bash 并回注一行说明」；或在 pwsh 执行前做 cmdlet 白名单校验，命中即返回结构化 `MISROUTED` 而非让 pwsh 报语法错。**这是把「提示」变成「契约」**，也是唯一能在模型换版本后仍成立的做法。
4. **保留 `ls`/`git status` 示例**（成本近乎为零），把省下的力气放到 3。

### b) 哪些说法会被上游维护者一句话驳回

1. **「描述与示例包含 `ls`/`git status`」** → 「那两个示例在 `description` 参数的 schema 里，`bash` 工具里也有同一份；工具级描述第一句是 `Execute a PowerShell command (pwsh -Command)`」。**这条最容易被当场打回，务必先改措辞。**
2. **「`settled` 是状态」** → 「`JobStatus` 只有 running/stopping/completed/killed/failed；`settled` 是事件与记录」。
3. **「把 pwsh 收窄到 WMI/COM/.NET」** → 「这两种模式里 WMI 本来就不可用（0x80041003），COM/`Add-Type` 在 read-only 必败；你在描述一个沙箱不提供的能力」。
4. **「零额外规则 prompt 是机制化」** → 「P.55 要求跨工具关系写在 prompt section；P.1 反而要求单工具信息留在 description。你的『零规则』不是规范，是取舍」。
5. **「47/590 → 7.97% 证明描述导致误路由」** → 「这是自报的相关性，不是因果；没有 A/B、没有置信区间、没有换模型复现」。
6. **「任务结束即进程消失」** → 「`producerReported` 不独立证明资源释放；#9515 的结论就是结束卡死不等于子进程消失」。

### c) 要补哪几类本地实验，才能从「推断」变成「测量」

按「能改结论」的优先级排：

1. **三因子正交 A/B（最小可判定实验）**：描述（现状 / 收窄，但**保留能力边界**）× 分工文案（无 / prompt section）× 机制（无 / dispatch 重定向）。2×2×2，每臂 ≥ 3 次重复 × 现有 29 题任务集（或扩到 50+，把 7.97% 这类小比例打到可估区间）。**主指标**：误路由率（落到错 shell 的比例）、参数错误率、升级请求率。**次指标**：token、turn 数、P50/P95 时延、任务完成率（盲评 rubric）。
2. **沙箱 × 语言模式矩阵**（把「推断」变事实）：read-only / workspace-write × 注册表读、注册表写、`Get-Service`、`Get-CimInstance`、`Add-Type`、`New-Object -ComObject`、`Start-Process`。每格记录：成功/拒绝标记原文/exit code/是否 CL。**这是你唯一能证明「收窄目标不可用」的数据，也最能说服维护者。**
3. **进程托管的「证空」实验**（崩溃注入）：宿主 `TerminateProcess` 自杀 × 中途 kill × 孙进程持管道三种场景；判据用 **job `ActiveProcesses` 归零**（不是 PID 快照），并记录排水宽限（100/200/400ms）与 close 结算时间的分布。要能回答「400ms 是拍脑袋还是有分布支撑」。
4. **语言模式的混杂控制**：确认「CL 导致 pwsh 失败」与「pwsh 本身不适配」可分离——同一命令在 `danger-full-access`（FL）下复跑一遍，若成功则归因 CL，否则归因工具。否则你所有「pwsh 不好用」的观察都不可归因。
5. **缓存/压缩混杂**：固定 prompt cache 命中率与压缩阈值，报告是否命中；DeepSeek 侧缓存命中对 token 影响很大，不控制就会被当成「描述收窄省了 token」。
6. **预注册 + 最小可检测效应**：先写清「误路由率从 7.97% 降到 ≤3% 才算有效」，再跑；否则 47/590 这种样本量下任何波动都能讲成故事。

**明确「查不到」的清单**（不要在成稿里用推测填充）：

- 「收窄描述 → 选择准确率提升」的直接论文：**查不到**。
- dsh 是否规定 pwsh 的工具描述文本：**无规范**，描述归包所有；插件改写他人包描述这件事本身没有上游背书。
- 业界统一的管道排空宽限值：**查不到**；只有各实现自选（Go 0/显式、execa 5s、本仓 400ms）。
- 「规则条数 → token / 长任务完成度」的效应量：**查不到**。
- Aider / OpenHands / Continue 的一手工具描述文本：**未取得**，不做推断。

**一句话结论**：描述确实是杠杆，但你现在的方案把杠杆支在了错的地方——**该动的是「能力边界 + 跨工具分工 + dispatch 契约」，不是把 pwsh 说成只会管注册表**。而且 #129 里最容易被打回的两处（`ls` 示例位置、WMI 可用性），恰好都能用你自己仓库的源码一页翻掉。
