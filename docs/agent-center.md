# Lingbo 智能体中心

工作台 → 智能体中心，或在同一个本机网关打开 `/agents`。页面上方是文件协作团队，下方是单独配置的文本智能体。界面没有内置虚构的在线状态。

## 如何演示

1. 无需账号即可查看适配器、进入接入说明、创建一个“产品评审组”，选 Claude Code 起草、Gemini CLI 复核。未接入时可保存，不能派单。
2. 在原客户端自行完成安装与登录。重新检测后，核对路径，再点“测试连接”。会启动该本机程序并新建一个 ACP 会话，可能留下会话记录。测试不发模型提示词。会话测试通过不代表模型或额度可用。
3. 明确启用文本派单。只有程序通过 ACP v1 的模型选择项列出可用模型时，页面才允许选择。否则使用原客户端默认值。重新测试会关闭启用和语音开关，需重新确认。
4. 两位成员都启用后，在指定派单中选小组，输入“把这条反馈拆成两个可验证的产品假设：用户每次说完都需要重新打开麦克风”。展开执行记录，查看成员步骤与最终答复。
5. 允许两位成员的语音开关后，可对角色说“让产品评审组分析这条反馈，用户每次都要重开麦克风”。另可说“查询智能体任务”或“取消智能体任务”。同一会话有多个待处理任务时，取消需到页面指明对象。语音由原桌面转写通道进入，独立网页预览没有角色或麦克风。

## 适配方式

| 预设 | 启动方式 | 本轮验证范围 |
| --- | --- | --- |
| Codex、DeepSeek Harness | 复用已部署的 core-executors.dpapi 与本机 agent-wrapper | 已实测 Harness 单人、Harness 起草与 Codex 复核 |
| Claude Code | claude-agent-acp.exe 或对应 npm 入口 | 已实现配置和协议接入，未登录实测 |
| Gemini CLI | gemini.exe --acp 或对应 npm 入口 | 使用模拟端跑过相同的前后端链路 |
| GitHub Copilot CLI | copilot.exe --acp --stdio | 启动预设，未实机验证 |
| Qoder CLI | qoder.exe --acp | 启动预设，未实机验证 |
| 自定义 | 如 research-acp.exe，以 stdio 提供 ACP v1，无附加参数 | 已测固定名称、配置和路径约束 |

见 [ACP 兼容列表](https://agentclientprotocol.com/get-started/agents)、[Claude 适配器](https://github.com/agentclientprotocol/claude-agent-acp)、[Gemini CLI ACP](https://geminicli.com/docs/cli/acp-mode/)。第三方版本、登录方式与权限策略可能变化。

非托管程序按工作区的 `.local/acp-bin`、进程 PATH 顺序检测。Windows 下不执行 .cmd、.bat 和 PowerShell 脚本。若安装在其他目录，可在本机 `.local/acp-paths.json` 写入显式路径。路径对应的文件名必须匹配预设。路径失效时不会换成其他程序。

```json
{
  "gemini": "D:/Apps/gemini.exe",
  "custom-research": "D:/Apps/research-acp.exe"
}
```

本机程序和其依赖必须可信。路径、文件大小及修改时间用于检测变化，不构成签名验证。自定义项只登记标识和名称，不接受网页或模型传入启动命令、参数、环境变量或密钥。

## 路由与复用

```mermaid
flowchart TD
  S[角色原始输入] --> R{明确点名}
  R -->|单个智能体或命名小组| A[AgentCenter]
  W[智能体中心] --> A
  R -->|原有团队文件请求| T[TeamTaskService]
  R -->|其他| O[原聊天与工作路由]
  A --> E[ExternalTaskService]
  E --> C[WorkspaceCoordinator]
  T --> C
  E --> G[ExecutorRegistry]
  G --> P[openChain]
  P --> B[首位 ACP 会话]
  B -->|进程关闭后，仅传初稿和原要求| D[可选的第二位 ACP 会话]
  T --> F[原文件协作与审批流程]
```

- `backend/server.mjs` 只对原始桌面输入做点名解析。后台工作、工具结果和通知不能变成新的点名指令。现有文件团队仍保留原口令。独立文本模式需说“让 Codex 单独分析……”或“让 Harness 单独分析……”。
- `backend/executors/agent-catalog.mjs` 集中维护程序发现与语音别名。`agent-center.mjs` 管理启停、连接、持久化和会话归属。`agent-chain.mjs` 串行传递初稿。单人与双人共用现有注册表、任务状态机、取消、重启隔离和 ACP 通信。
- 一个双人请求只创建一个外部任务。两名成员依次打开各自的会话。首位失败、中断、输出为空、输出超过 16000 字符或出现授权请求时，不启动复核者。中断不能重放。完成状态为 finished，表示返回了文本，不能据此断言内容正确。
- 文件团队和文本任务共享并发上限为 1 的协调器。文本任务可以排队，文件团队可能返回占用提示。普通聊天仍可进行。常规轮询只取执行记录等状态，不重新扫描 PATH。
- 没有删除原文件团队适配器、文件验收或内部 Office 路由。它们处理文件审批、执行回执与中断恢复，新文本任务不能等价替代。后续优先把旧团队提示词里的固定成员名移入可验证的团队配置，再考虑合并调度。

## 本地接口与数据边界

同源网页通过现有客户端使用网关令牌、会话标识，派单另需请求标识。同一会话相同请求编号不会重发。不要把网关凭据放入 URL、文档或录屏。

| 接口 | 职责 |
| --- | --- |
| GET /agents/status | 当前目录、分组、已检测状态、当前会话最近 20 个任务；加 ?updates 仅取状态 |
| POST /agents/config | 按 revision 检查并发更新，支持 add、remove、team、probe、configure |
| POST /agents/submit | 指定已启用的 target 与 1–4000 字符的 request |
| POST /agents/control | 用 taskId、version、action 取消或核对中断后解除隔离 |

设置、任务与运行目录分别位于工作区 .local 下的 agent-center.json、agent-tasks、agent-sessions。任务文字与结果保存在本地，内容可能交给第三方服务，双人任务会把初稿交给第二个服务。不要发送机密资料。只为新任务提供独立的起始目录，默认拒绝 ACP 权限请求，不提供文件和终端工具。第三方程序仍以当前用户权限运行，工作目录不是操作系统沙箱。

## 验证范围

真实执行记录见 [第一阶段实机验收](agent-center-phase1.md)。小组编辑、执行进度、Skills 和报价校验见 [第二阶段隔离验收](agent-center-phase2.md)。0.4.4 的安装升级和双人任务见 [第三阶段实机验收](agent-center-phase3.md)。

新增用例见 `backend/test/agent-center.test.mjs` 和 `backend/test/agent-center-gateway.test.mjs`。通过本机模拟 ACP 子进程、隔离网关和浏览器验证。没有实际向 Claude、Gemini、Copilot 或 Qoder 发送任务，也没有用真人语音给新入口派单。
