# AionCore 兼容适配验证：真实双 Agent 协作与会话恢复

日期：2026-11-28。前置记录：[首次可行性实测](aioncore-feasibility-probe.md)。

## 结论

**隔离兼容验证通过，值得进入聆泊接入方案设计。** 已用真实 Codex 和 DeepSeek Harness 跑通委派、读取报价、消息回传、单次审批写文件、回读核对和任务完成；同时验证了 Harness 原会话跨进程恢复，以及团队重启后的继续通信。

修复实现于本地独立适配层。AionCore 仍是 v0.2.2 官方 Windows 二进制，没有编译修改后的 Rust 内核，没有修改聆泊产品源码、日常安装版或原服务配置，也没有推送 GitHub。这里的结果不等于语音总控已交付或产品已完成迁移。

## 本轮具体改动

### 1. 通过官方会话接口提供 Team MCP

首次实测中，自定义 Agent 的 Team 能力查询没有携带明确 agent_id，ACP 会话收到空 MCP 列表。本轮保留 Core 原行为，在 ACP 启动适配层补齐标准 stdio MCP 连接。

调用链：

```text
Core → ACP 兼容适配层 → Codex / Harness
                      ↓ session/new 或 session/load 的 MCP 配置
                官方 MCP SDK stdio server
                      ↓ 绑定当前会话的 runtime token
                Core /api/runtime/team-tools/call
                      ↓ Core 的团队身份、角色与任务校验
                原有队列、邮箱和任务板
```

- MCP 服务使用 `@modelcontextprotocol/sdk` **1.32.2**，版本固定在本轮探针 package.json 与 lockfile。
- 复用 Core 原有的 `AIONUI_BASE_URL / USER_ID / CONVERSATION_ID / RUNTIME_TOKEN`；令牌仅放入子进程环境，不放入命令参数或日志。
- 服务只暴露六个原有团队操作：members、read_messages、send_message、task_create、task_update、task_list。没有开放 Shell、任意 HTTP 或文件工具代理。
- 桥接只连接本机 loopback Core，并先认证读取当前会话自身的元数据，区分团队与普通会话。团队的 scope 校验失败时返回错误。
- 具体文件操作仍由执行器自己的工具和 read-only 权限控制。本轮 Codex 的团队工具请求逐次核对后只选 allow_once；文件写入也只批准精确目标的一次操作。

这实现了兼容接入路径；原来的 Core 自定义 Agent 身份解析问题仍需在正式维护策略中选择上游修补或保留适配层。

源码依据：[Core 官方 runtime Team 接口](https://github.com/iOfficeAI/AionCore/blob/47e66d0d151123e973b3fd1e77afcb5671b3f8c5/crates/aionui-app/src/router/runtime_team_tools.rs)、[官方 CLI 使用相同接口与令牌头](https://github.com/iOfficeAI/AionCore/blob/47e66d0d151123e973b3fd1e77afcb5671b3f8c5/crates/aionui-app/src/commands/cmd_team.rs)。

### 2. 把 Harness 的恢复协议接到 Core 的 session/load 路径

本机 Harness 的真实实现声明 `sessionCapabilities.resume` 并实现 `session/resume`，没有实现 Core 所采用的 session/load 分支。

适配层实现如下：

1. 仅在底层实际声明 resume 时，向 Core 提供适配层的 loadSession 能力。
2. 将 Core 的 `session/load` 映射为 Harness 的 `session/resume`，保持同一 sessionId、cwd 和本轮 MCP 配置。
3. 恢复失败时返回“需要显式新建上下文”，不在适配层悄悄创建替代会话或重发旧任务。
4. Harness 的常驻权限由启动环境强制为 read-only；适配层只接受同一 read-only 模式，拒绝切换更宽常驻权限。单次文件升级审批仍由底层工具发起。

Harness 证据来自本机已安装 0.2.2-rc.5 的 `@deepseek-ai/dsh-acp/lib/index.js`，通过 Electron 的 ASAR 文件系统只读检查。没有修改已安装 Harness。

### 3. 明确两套编排的职责

首个已经能通信的团队任务中，Harness 在发回阶段结果后调用了自身的 `wait_agent`，等待的是 Harness 内部队列。Core 的第二阶段请求则排在外层队列，当前回合不结束就无法交付。

本轮单独的 Harness 测试配方关闭 `tool-subagent`、`tool-subagent-control` 和 `tool-agent-team`，由 Core 负责跨执行器协作。任务协议也明确：发回结果后结束本轮，Core 收到消息再唤醒下一轮。最终验收流程没有人工代发队友结果或人工中断等待来推进业务阶段。

这个发现说明，组合多个 Agent 运行时时必须明确谁拥有调度权。简单地同时开启两套原生多 Agent 工具，会产生错误等待对象和重复调度风险。

## 真实验收结果

| 检查 | 结果与证据 |
| --- | --- |
| Codex 调用团队只读工具 | 真正调用 team_members，返回两位成员；有工具完成回执 |
| 双 Agent 委派 | Codex 创建一个任务，owner 为 Harness Reviewer；通过任务分配与 Team 消息交付要求 |
| Harness 实际执行 | 调用 team_members；文件工具分别读取两份合成报价，返回真实文本 |
| 阶段结果回传 | Harness 通过 team_send_message 回传内容，Codex 收到后自行发出第二阶段要求 |
| 权限审批 | 首次写入被 read-only 沙箱拒绝；底层申请单次升级，测试控制器核对精确路径后批准一次 |
| 实际文件与回读 | Harness 写入 comparison-team.md，再用 read 工具回读完整内容并向 Codex 回报 |
| 完成闭环 | Codex 在收到实际回读报告后更新任务，任务板为 completed；本地另行读取文件并计算哈希 |
| 内容核对 | 保留来源、CNY 1,230 与 JPY 24,500 的各币种小计、税费未知与汇率缺失；没有跨币种排名。模型还明确指出税费未知时不能断言数字一定为税前价 |
| 拒绝写入 | 原会话中拒绝单次写入后，denied.txt 未出现 |
| 取消 | 在等待审批时取消，cancelled.txt 未出现；不代表撤销已经完成的操作 |
| 原会话恢复 | 重启后同一 Harness 会话能答出重启前随机口令；提问没有再次提供口令，没有用文件工具查找 |
| 团队恢复 | 重启后 Codex 再次委派，Harness 调用实际 team_members，并凭旧上下文回报先前产物名；Codex 收到结果 |
| 受控重启复测 | 修正测试驱动后，再次从等待审批状态终止并重启 Core，同一会话恢复和随机口令复核通过 |
| 文件不变与清理 | 两份输入内容保持；最终报告哈希保持；未批准文件不存在；所核对的测试进程已全部停止 |

文件 SHA256：`7bffc725da54ef6c2c6d1fbe718b28021a0681e385efe83aee2c5df672b29a54`。

这是一组受控样本，不能换算成通用任务成功率。任务板 completed 是模型驱动的业务状态；本轮另用工具事件、邮箱消息和本地文件核验作为证据，不能只相信该状态或口头完成声明。

## 自动检查及中途发现

兼容层自动检查 **6 通过、0 失败**：

- 恢复时保留原 sessionId 与 MCP，底层失败时不静默创建新会话。
- 许可请求和拒绝选项保持关联并原样往返。
- 拒绝更宽常驻权限，以及底层未声明恢复能力的情况。
- MCP 初始化失败时明确报错。
- 拒绝远端 origin 与不完整运行时身份。
- 普通会话不注入团队工具，身份认证失败仍报错。

这些检查使用模拟协议或 HTTP 返回，证明相应分支行为；上表的 Agent、工具与文件操作使用真实模型和真实进程。两者的证明范围分开。

本轮保留了中途失败记录：

1. 第一版兼容层直接向普通会话请求 TeamContext，但普通会话的令牌没有该 scope，导致初始化失败。改为先认证读取自身会话元数据，再决定是否请求团队上下文，随后普通会话真实测试通过。
2. 第一轮重启的测试驱动等待子进程 close 事件卡住，Core 已退出但驱动未继续启动。改为等待 exit、销毁退出后管道并限制兜底等待时间。之后完整受控重启通过。该问题归属于本轮测试驱动，不归为 Core 会话恢复缺陷。
3. 卡住的旧驱动经 PID、完整命令和创建时间核对后单独停止。首次重新启动驱动会产生新的测试加密密钥；本次隔离 Core 没有保存加密供应商凭据，不能据此评价供应商凭据迁移。随后受控重启复测在同一驱动内存密码与加密密钥下完成。

## 可复核的本地文件

根目录：`artifacts/aioncore-compat-2026-11-28/`，属于 Git 忽略的隔离验证资料。

| 文件 | 职责或证据 |
| --- | --- |
| compat-transport.mjs | ACP 兼容转换，保留许可往返与恢复失败边界 |
| agent-wrapper.mjs | 启动真实执行器、裁剪环境、注入 MCP、记录元数据 |
| runtime-team.mjs | 只访问 loopback Core、自身会话元数据与团队操作接口 |
| team-mcp.mjs | 官方 MCP SDK stdio 服务，六个团队工具 |
| dsh-team.patch.yml | 本轮 Harness 裁剪配方；外层 Core 负责多执行器编排 |
| review.mjs | 本轮测试控制器；精确核对工具上下文及文件目标后批准单次动作 |
| compat.test.mjs、compatibility-tests.log | 六项模拟协议与边界检查 |
| team-delivery-final.json | 真实团队消息、工具事件、completed 状态、输出内容与哈希 |
| team-before-wait-fix.json、snapshot-*.json | 内部 wait_agent 问题及分阶段过程记录 |
| post-restart-team.json | 双 Agent 重启后继续协作的结果 |
| lifecycle-*-before.json、lifecycle-*-after.json | 拒绝、取消、未批准写入的记录 |
| restart-recovered-original-session.json | 首次重新启动驱动后的原会话上下文恢复 |
| controlled-restart-pending.json、restart-recovered.json | 后续受控重启及原会话上下文保留 |
| compat-events.jsonl、team-operations.jsonl | 适配元数据、实际团队工具调用；不记录令牌或完整模型协议载荷 |
| approval-decisions.jsonl | 单次许可决策与工具/目标对应关系 |
| final-verification.json、cleanup-result.json | 原件与产物不变、未批准文件不存在、进程清理检查 |

可复现的自动检查：`node --test artifacts/aioncore-compat-2026-11-28/compat.test.mjs`。

真实试验使用本机现有执行器与凭据，不是下载仓库即可运行的通用发布包。旧测试目录保留，当前探针也已经停止。

## 与正式接入之间还差什么

下一阶段适合先讨论并实现文字工作台接入：一个会话入口提交任务，统一显示执行器、进度、审批、错误和产物，再让现有语音入口调用相同接口。

正式方案仍须解决：

1. 将独立探针变成有生命周期管理的适配模块；明确 Core、CLI、MCP SDK 的打包来源、升级兼容性和退出清理。
2. 衔接聆泊已有任务台账、文件回执与审批 UI。当前测试控制器代做了精确审批核对，产品界面尚未接线；频繁团队通信许可也需要明确的权限策略。
3. 定义恢复失败时的界面和显式新上下文入口；保留无法确认动作，不自动重放。
4. 补同一工作区并发写冲突、审批后写入中断、断网、执行器异常退出及多次重启评测。本轮没有实现跨执行器共享文件锁，也没有证明具备该能力。
5. 最后接回语音派单、进度查询、取消与完成通知；语音播报仍由聆泊统一排队，避免多个 Agent 直接竞争 TTS。

本轮已经支持“这条技术路线可继续推进”的结论；尚不支持“无需维护即可直接套用”“优于所有其它编排框架”或“已具备生产稳定性”的结论。
