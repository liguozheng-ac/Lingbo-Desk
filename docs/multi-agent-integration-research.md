# 聆泊多 Agent 语音总控的源码调研与最小接入验证

日期：2026-11-28。目的：判断聆泊如何复用现有 Codex、DeepSeek Harness、WorkBuddy 执行能力，以及是否值得采用 AionUi、AionCore 或 Vibe Kanban 的调度后端。

## 结论与建议范围

建议保留聆泊现有语音、Live2D、任务工作台和通知调度，新增执行器适配层。首版以稳定 ACP v1 接入 Codex 和 Harness 的共同能力；保留 Codex 原生 App Server 和 Harness SDK 作为高级能力的可选适配器。WorkBuddy 使用单独的正式 Open API 适配，不假定它等价于本地 stdio ACP。

本机已经验证 Codex 原生与 ACP 两条路径的真实模型回复、输出事件和中途取消；另验证了 ACP 真实审批请求的拒绝闭环。Harness 已通过官方 ACP SDK 的连接、建会话、关闭和恢复测试，但隔离环境缺少模型凭据，实际模型回复及执行中取消尚未通过。WorkBuddy 已查到反向调用接口，但未取得第三方应用授权，未做真实调用。

这是一项增量工程，不需要重写语音链路。现成协议和适配器能省去通信细节，不能省去聆泊自身的任务归属、状态恢复、权限展示、交付核对和打包工作。

**与初筛相比，结论有四项修正：**

- WorkBuddy 不再是“仅发现 Connector”：已找到本地助理消息接口、云端任务及 ACP 通道；剩余门槛是应用注册、OAuth 和实际能力验证。
- AionUi 的当前后端在独立开源仓库 AionCore 中，不是可以从 Electron 前端直接抽出的几个 TypeScript 文件。
- ACP 能统一基本交互，但 Harness 的 ACP 明确不包含所有提问、计划、终端和历史回放能力；不能承诺完整复制桌面客户端体验。
- Vibe Kanban 有实际执行器和 MCP，但审阅版本的 MCP `get_execution` 返回 `final_message: None`。只接这个工具不能直接获得最终结果播报。

本轮只新增调研记录和 Git 忽略目录中的验证代码、依赖及源码缓存，没有修改产品源码、日常服务配置、安装程序或真实用户文档，也没有提交 Git 或发布安装器。复用 Codex 登录的测试可能生成其自身日志、缓存及专用测试会话，不宣称用户配置目录的所有字节保持不变。

## 证据口径和固定版本

- **源码证明**：固定提交中的实际函数及调用关系。
- **本机证明**：真实 Windows 进程或真实模型请求取得的结果。
- **文档证明**：厂商定义的接口与前提，不等于本机通过。
- **工程判断**：基于上述证据提出的取舍和工期估算。

上游源码审阅版本如下；它们不等于所有发布包的构建提交。

| 仓库 | 审阅提交 |
| --- | --- |
| ACP TypeScript SDK | [6b84c6da9430](https://github.com/agentclientprotocol/typescript-sdk/tree/6b84c6da9430a1e4aba9c87c0b45f8b43a6aea9a) |
| codex-acp | [68096e5a80fb](https://github.com/agentclientprotocol/codex-acp/tree/68096e5a80fb5705a86332edd0039d0afd68168c) |
| DeepSeek Harness | [4b399c39a6d1](https://github.com/deepseek-ai/deepseek-harness/tree/4b399c39a6d1479cd84ca591b4d7c88e24d38a96) |
| AionUi | [e108b6b56b1a](https://github.com/iOfficeAI/AionUi/tree/e108b6b56b1a6eb99a00904878d0582f657b2908) |
| AionCore | [503a87199eb9](https://github.com/iOfficeAI/AionCore/tree/503a87199eb978790ca77675b39c84b241535bf3) |
| Vibe Kanban | [f1e02193d537](https://github.com/BloopAI/vibe-kanban/tree/f1e02193d5373244454c73c25e0c72bf2f799ac6) |

本轮缓存 52 份与本题有关的源码、架构文件和许可证。实际追踪的是执行、会话、权限及结果链，未通读全部 UI、所有测试或第三方依赖，未编译或运行 AionCore/Vibe Kanban 整个后端。文件缓存数量不是质量或成熟度评分。

本机运行版本：Codex CLI `0.171.0-alpha.13.2`、Harness Desktop/CLI `0.2.2-rc.5`、Node `24.22.3`。在隔离测试目录安装了官方 npm 发布包 `@agentclientprotocol/sdk@2.12.0` 和 `@agentclientprotocol/codex-acp@2.12.1`，锁文件保留依赖版本与完整性信息，安装时禁用生命周期脚本及可选依赖。

Codex 适配器明确指定本机 `CODEX_PATH`；没有将 npm 自带的 Codex 二进制当作本次测试运行时。正式分发必须重新决定运行时来源，不能直接复制本轮省略可选依赖的测试目录。

## 开源项目的实际可复用部分

### ACP TypeScript SDK：直接使用通信基础

当前 `package.json` 默认导出稳定 ACP v1，v2 使用实验入口。首版使用 v1，并检查每个 Agent 在 `initialize` 中声明的能力，而不是从包版本推断所有功能都可用。

实际客户端示例通过 `ndJsonStream()` 连接子进程标准输入输出，注册 `session/request_permission` 回调，初始化后创建会话，发送 prompt 并消费更新。

可直接复用：协议类型、序列化、连接和请求处理。仍需自己实现：进程监管、超时、权限决定的用户界面、任务数据库、错误分类及结果核对。示例里的模拟文件读写函数不能当作真实文件实现。

源码：[package.json](https://github.com/agentclientprotocol/typescript-sdk/blob/6b84c6da9430a1e4aba9c87c0b45f8b43a6aea9a/package.json)、[src/examples/client.ts](https://github.com/agentclientprotocol/typescript-sdk/blob/6b84c6da9430a1e4aba9c87c0b45f8b43a6aea9a/src/examples/client.ts)。

### codex-acp：首选复用已发布适配器

主要调用关系：

1. `CodexJsonRpcConnection.startCodexConnection()` 启动 Codex App Server，建立 JSON-RPC 通信，持续排空 stdout/stderr。
2. `CodexAcpServer.initialize()` 初始化原生服务，并投影 ACP 能力。
3. `CodexAcpServer` 的会话及 prompt 方法经 `CodexAcpClient` 驱动原生线程和轮次。
4. `CodexEventHandler` 等组件把原生消息、工具及完成状态转成客户端更新。
5. `CodexApprovalHandler` 将原生命令、文件变更和权限请求转为 ACP 许可选项，再把实际选中的 optionId 映射回原生决定；未知选项、异常及取消不会自动放行。
6. `CodexAcpServer.cancel()` 先终止未决交互和排队输入，再发原生 `turn/interrupt`，等待完成事件收束。

这比自己维护 Codex 的全部协议映射更适合首版。应依赖锁定版本的包，避免复制一整个持续变化的适配器源码。

执行中追加输入等能力含扩展协商，不能作为“所有 ACP Agent 都支持”的方法。首版先提供共同的提交、跟进、事件、取消和审批；Codex 特有能力用能力标记开放。

源码：[CodexJsonRpcConnection.ts](https://github.com/agentclientprotocol/codex-acp/blob/68096e5a80fb5705a86332edd0039d0afd68168c/src/CodexJsonRpcConnection.ts)、[CodexAcpServer.ts](https://github.com/agentclientprotocol/codex-acp/blob/68096e5a80fb5705a86332edd0039d0afd68168c/src/CodexAcpServer.ts)、[permissions/CodexApprovalHandler.ts](https://github.com/agentclientprotocol/codex-acp/blob/68096e5a80fb5705a86332edd0039d0afd68168c/src/permissions/CodexApprovalHandler.ts)。

### Harness ACP 与原生 SDK：根据交互需求选择

ACP 的 `src/index.ts` 注册会话创建、列表、恢复、关闭、prompt、取消及配置选择。每个会话的 `AcpSession` 管理输入归属、更新顺序和取消收束。其 `approval/request` 监听器只接受一次允许、拒绝或取消；未知选择不放行。

一个 ACP 会话同一时间只处理一个 prompt。完成需等待对应活动和输出收束，不能收到一句最终文字就立即认定任务结束。

ACP 的主动用户问答、完整历史回放、会话 fork、终端等能力有限，和原生 SDK 不等价。原生 SDK 服务能发送更丰富的事件及用户问题；嵌入时需设置回答器。转发审批还需在初始化中明确开启 `approvalRequests`，不能假定接上 stdio 就已经接管审批。

建议首版走 ACP 的共同功能；如果产品要求执行器主动发起澄清问答，应另验证原生 SDK，再决定该执行器是否改走 SDK。不要同时维护两条默认执行路径。

源码：[ACP index.ts](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/acp/acp/src/index.ts)、[ACP session.ts](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/acp/acp/src/session.ts)、[SDK server 合约](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/sdk/server/README.md)。

### AionUi 与 AionCore：完整参考，整套引入成本较高

AionUi 审阅版本分为 React Renderer、Electron Main、独立 Rust aioncore 三个运行时。前端 `useAcpMessage` 依赖其 IPC/HTTP 桥、消息存储和运行状态，不能把这个 hook 直接当作 Node ACP 客户端使用。

实际后端在公开的 AionCore 仓库，采用 Axum、Tokio、SQLite：

- `manager/acp/agent_session_flow.rs` 保存 Agent 会话映射并实现打开、恢复和重建。
- `manager/acp/permission_router.rs::start/confirm/cancel_all` 把许可请求保存为未决交互，等待用户选择，停止时取消等待。
- `protocol/acp.rs` 和 `aionui-session/backend/acp_conn.rs` 承接连接与会话能力。
- `agent_close.rs` 把进程退出及经过过滤的错误转换成可展示状态，避免直接把原始 stderr 发到界面。

值得借鉴的是会话聚合、审批生命周期、能力声明、错误过滤和前端状态设计。整套作为 sidecar 后端则需引入 Rust 二进制、独立数据库、HTTP/实时连接、鉴权和版本绑定，并重做聆泊现有任务状态的对接。

有两种行为不能直接照搬：来源会话失效后自动新建会话，不能在有不确定文件动作时顺带自动重放任务；团队工具的特定自动审批规则，也不能直接变成聆泊所有外部工具的默认许可。

源码：[AionUi 架构](https://github.com/iOfficeAI/AionUi/blob/e108b6b56b1a6eb99a00904878d0582f657b2908/docs/architecture/overview.md)、[AionCore 架构](https://github.com/iOfficeAI/AionCore/blob/503a87199eb978790ca77675b39c84b241535bf3/ARCHITECTURE.md)、[permission_router.rs](https://github.com/iOfficeAI/AionCore/blob/503a87199eb978790ca77675b39c84b241535bf3/crates/aionui-ai-agent/src/manager/acp/permission_router.rs)、[agent_session_flow.rs](https://github.com/iOfficeAI/AionCore/blob/503a87199eb978790ca77675b39c84b241535bf3/crates/aionui-ai-agent/src/manager/acp/agent_session_flow.rs)。

### Vibe Kanban：任务与隔离参考，MCP 不是完整替换后端

源码中的 Codex executor 有实际进程监管、原生 App Server 请求和审批服务。`launch_codex_agent()` 在已有 session 参数分支调用的是 `thread_fork`，不能不加区分地称为“继续原会话”。审阅版本默认 Codex 命令固定了版本；直接采用它会引入另一套运行时版本管理。

ACP 权限实现会把审批变成等待用户或取消的状态，并有明确的错误回退；会话日志有自身的格式和持久化规则。这些设计适合借鉴，但 Rust executor 不能直接 import 到聆泊 Node 服务中。

其 MCP `run_session_prompt()` 会通过自身 REST 接口提交 follow-up，返回 execution id；`get_execution()` 根据进程状态报告是否结束，但源码中的 `final_message` 固定为 `None`。因此选择“MCP 接整套 Vibe Kanban”后，仍需解决日志/最终输出读取、审批回传、取消及产物核对。

源码：[Codex executor](https://github.com/BloopAI/vibe-kanban/blob/f1e02193d5373244454c73c25e0c72bf2f799ac6/crates/executors/src/executors/codex.rs)、[Codex 审批客户端](https://github.com/BloopAI/vibe-kanban/blob/f1e02193d5373244454c73c25e0c72bf2f799ac6/crates/executors/src/executors/codex/client.rs)、[ACP permissions.rs](https://github.com/BloopAI/vibe-kanban/blob/f1e02193d5373244454c73c25e0c72bf2f799ac6/crates/executors/src/executors/acp/permissions.rs)、[MCP sessions.rs](https://github.com/BloopAI/vibe-kanban/blob/f1e02193d5373244454c73c25e0c72bf2f799ac6/crates/mcp/src/task_server/tools/sessions.rs)。

## WorkBuddy 的实际接入边界

官方 [Open API](https://open.workbuddy.cn/docs/openapi) 区分两条路线：

- **PC 本地助理**：查询在线状态，发送消息并轮询历史；有权限交互回复结构。
- **云端任务**：创建或查询任务后取得独立连接信息，通过 SSE 接收更新、POST 发送 JSON-RPC，另有产物接口及私有扩展。

它要求注册第三方应用并完成 OAuth。不能把开发者 secret 写入公开源码或通用桌面安装包；公开客户端的授权与令牌交换部署方案需要进一步确认。云端执行也不等于能访问用户电脑上的同一个文件夹。

本地消息接口的并发定向、取消和具体审批展示需要真实应用授权后验证。不能因 CodeBuddy CLI 有 headless 模式，就把它当成已经控制了 WorkBuddy 桌面助理。

本轮没有注册应用、申请权限、读取 WorkBuddy 登录凭据或发消息。WorkBuddy 保留为有官方路径但尚未实测的适配器，而不是已经验证的第三执行器。

## 路线比较与最终取舍

| 路线 | 可直接复用 | 主要代价 | 结论 |
| --- | --- | --- | --- |
| ACP 客户端 + Codex adapter + DSH ACP | 已发布通信包和两端协议实现 | 能力差异、任务持久化及审批 UI 仍由聆泊负责 | 首版优先 |
| Codex 原生 App Server + DSH 原生 SDK | 各自完整的接口能力 | 两套事件、认证、问题与审批协议 | 保留高级适配能力，按需求启用 |
| 聆泊 + AionCore sidecar | 完整会话、Agent 与实时服务 | Rust 运行时、数据库、鉴权、状态和版本重复 | 本轮不优先引入整套；借鉴源码设计 |
| 聆泊 + Vibe Kanban MCP/REST | 任务工作区、现成 executor | 编程工作区语义、输出接口及两套调度状态 | 代码工程管理优先时可再评估 |
| 模拟鼠标操作三个桌面窗口 | 可操作现有界面 | 焦点、布局、输入法、弹窗、状态识别和取消不稳定 | 不作为常规任务接口 |

这是当前聆泊已有 Node 后端、语音和工作台条件下的选择，不是所有产品都应采用的通用排名。没有对上述项目做性能跑分，也不使用 Star 数证明成熟度。

## Windows 最小验证结果

| 验证 | 实际结果 | 能证明什么 |
| --- | --- | --- |
| Codex 原生初始化及账号状态 | 通过，复用现有登录；仅记录认证类型 | 本机程序与协议可连接，不代表所有桌面功能都可调 |
| Codex 原生真实模型 | 指定文本正确返回，状态 completed | 真实模型与事件链路可用 |
| Codex 原生输出中途打断 | 收到输出后发 interrupt，最终 interrupted | 本样本取消链路成立 |
| codex-acp 隔离空配置 | 握手通过，新会话因缺少认证拒绝 | 区分进程可连接与模型已认证 |
| codex-acp 复用现有认证 | 指定文本正确返回，end_turn | 发布包与本机 Codex 组合可执行最小任务 |
| codex-acp 输出中途取消 | 实际输出开始后取消，返回 cancelled，关闭正常 | ACP 取消映射在本样本成立 |
| 官方 ACP SDK → codex-acp 审批 | 收到真实许可请求，选 reject_once；返回 cancelled，测试文件未生成 | 用户拒绝路径实际闭环 |
| 官方 ACP SDK → 本机 DSH | 握手、建会话、关闭及恢复通过，正常退出 | 客户端与本机 DSH 的基本协议兼容 |
| DSH 模型 prompt | 因隔离环境缺少模型密钥返回错误 | 不是执行通过，也没有伪报完成 |
| DSH 会话列表 | 未列出本轮新建测试会话，恢复其 ID 仍成功 | 需继续查枚举语义；聆泊不能依赖列表作为唯一任务索引 |
| WorkBuddy | 未调用 | 只有正式接口文档证据 |

真实模型测试仅使用合成文字及测试目录。原生 Codex 会话使用 ephemeral 设置；ACP 复用登录时创建了专用测试会话，测试会话记录可能保存在 Codex 自身存储中，没有接管或修改已有聊天。没有复制账号凭据到测试目录。

第一次原生模型调用在等待完成事件时超时；带本机已有代理的重试得到真实回复与取消终态。这不能推导所有安装必须配置同样代理，但说明正式产品需要网络错误分类和超时控制。

第一次空配置适配器因测试指定的 CODEX_HOME 目录不存在启动失败；创建该隔离目录后握手成功。该失败是验证脚本准备不足，不是适配器兼容性缺陷。

本轮没有做真人麦克风、口型、两种执行器与语音并发、正常文件修改审批、应用重启后任务恢复或安装器验收。上述协议样本也不是通用任务成功率。许可拒绝测试只证明一次请求没有写入测试文件，不证明所有工具都已被聆泊原有 WorkPolicy 包住。

完整证据保存在忽略目录 `artifacts/agent-hub-research-2026-11-28/`：`evidence.json` 汇总源码哈希和结果；`transport-results.json`、`codex-native-model-result.json`、`codex-acp-model-result.json`、`codex-acp-permission-result.json`、`dsh-sdk-client-result.json` 保留独立结果；`probes/` 保留验证脚本和依赖锁文件。源码审阅固定版本和 npm 运行版本分别记录，不宣称两者完全同一构建。

## 聆泊自身仍需实现的部分

现有 [WorkService](../backend/work-service.mjs) 是自有工作执行器的管理器：检查 `work_*` 工具票据、固定输出验收和真实动作回执。外部 Agent 自行执行工具，不会自动经过这个 broker。因此不能只把 CLI 包在 `launch()` 中，就把它的完成文字伪装成原有 `work_finish` 成功。

建议作为下一阶段的具体实现范围：

1. **执行器注册与能力声明**：区分内置工作、Codex、DSH 和 WorkBuddy；显式记录可取消、可恢复、可问答、可执行中追加输入等能力。
2. **独立的外部任务记录**：保存聆泊任务 id、执行器、外部 session/thread id、工作目录、要求版本、发送阶段及最终证据。使用当前会话归属，保留多任务指代确认。
3. **进程与连接监管**：使用官方 SDK 和已有进程管理思路，处理 Windows 启动、stdout 纯净、超时、取消收束和退出。取消确认前不发下一条写任务。
4. **审批适配**：关联任务、会话、具体请求和有效选项，展示外部工具的目标及风险。过期或取消后不接受晚到的确认；不能把随口“好的”作为所有外部动作许可。
5. **结果与事件标准化**：保留 completed、failed、cancelled、waiting_approval、needs_input、interrupted 的区别。外部模型的 end_turn 不自动等于用户交付完成；需要核对用户要求的实际产物或变更。
6. **断线防重复执行**：区分未发送、已发送但响应未知、已确认完成。不在断线时自动重发可能已经执行的 prompt；重连后查询已有会话和证据，无法确认时要求核对。
7. **写入并发与权限边界**：首版同一工作目录只允许一个写任务；总并发计数包含所有执行器。外部 Agent 使用其自己的沙箱与审批，不能声称继承了聆泊所有原文件备份、SHA256 和回滚保证。
8. **语音与界面衔接**：复用现有通知队列及跨轮次音频顺序；提供当前执行器、任务和工作目录的明确显示。进度更新以界面为主，只在空闲时简短播报，不朗读原始推理流或每条日志。
9. **打包与认证**：明确使用用户已安装的运行时还是随包分发，锁定兼容组合；安全复用授权，处理缺少运行时、网络、额度和凭据的问题。WorkBuddy 的 OAuth 单独处理。

首版允许用户明确指定 Agent，不自动让多个 Agent 同时修改同一项目。保留原有内置文件任务以支持已有能力，避免把全部稳定功能迁移给新适配器。

## 重新估算工程量

以下为工程判断，假设一名熟悉现有项目的开发者使用 AI 辅助、Windows 单机原型、两端认证可用。不是基于实测编码速度，也不包含厂商应用审核等待。

| 工作包 | 开发日粗估 |
| --- | ---: |
| 执行器注册、配置、启动诊断 | 1–2 |
| ACP 连接和进程监管 | 2–3 |
| 外部任务状态、归属与持久化 | 2–4 |
| 审批、取消、异常与恢复 | 3–5 |
| 交付证据和工作目录写入协调 | 1–3 |
| 工作台和语音通知衔接 | 2–3 |
| Windows 打包与回归验证 | 3–5 |
| **完整工作包合计** | **14–25** |

展示版可缩小到约 **10–15 个开发日累计投入**：明确指定 Codex/DSH、单目录、有限并发、进度、取消、具体审批和最终结果；不含全部异常恢复和广泛环境支持。此前 7–12 日的初估偏乐观，尚未计足能力差异、审批与打包。

WorkBuddy 不纳入上述合计。应先取得第三方应用资格和所需授权，完成本地助理消息、审批及取消能力验证，再单独估算；若选择云端路线，还需补文件传输、产物获取、远端环境和令牌交换设计。

若要求 Harness 的原生问答、计划/终端呈现、已有桌面会话接管、三执行器自动选择或跨 Agent 接力，应重新拆分范围，不能继续沿用这个展示版估算。

## 进入实施前的判定

可以进入 Codex 首版适配的方案确认：现成 ACP 路线已有真实模型与拒绝审批证据。双执行器首版还需补 Harness 的模型认证及真实任务、取消、审批测试。WorkBuddy 是后续有条件接入项。

最小可交付验收为：语音明确指定执行器，正确绑定任务；执行期间能继续对话；查询进度有真实事件；取消取得终态；拒绝审批不发生对应修改；完成后展示实际结果；重启和断线不重复执行未知动作。涉及尚未实现的部分应逐项验收，不能用本报告中的协议测试替代最终产品测试。

## 复用许可

本轮核对的 SDK、codex-acp、AionUi、Vibe Kanban 根许可证为 Apache-2.0；Harness 为 MIT。直接依赖或复用源码时保留对应版权和许可文件，并按相关要求标注修改和处理 NOTICE。

AionCore 根 LICENSE 为 Apache-2.0，而审阅的 Cargo workspace metadata 写为 MIT。整套分发或抽取 crate 前应核对所选模块的适用说明，不能仅凭一个 package 字段统一改为聆泊 MIT。以上不是对全部依赖及素材完成许可审计的声明。
