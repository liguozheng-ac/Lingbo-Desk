# AionCore 接入聆泊：Windows 隔离实测

日期：2026-11-28。性质：可行性验证，不是产品接入或发布。

后续更新：独立适配层已经跑通真实协作与会话恢复，见[兼容适配验证记录](aioncore-compatibility-validation.md)。下文保留首次官方二进制直接接入时的原始结果。

## 结论

**AionCore 能独立作为本地 API 服务运行，也能驱动真实执行器完成文件读取、审批与写入；但本轮没有跑通 Codex + DeepSeek Harness 的自主委派闭环，不满足直接替换聆泊任务后端的条件。**

应继续保留聆泊现有语音、角色和任务后端。若选择复用 AionCore，下一步应先修补并复测两个具体兼容点：自定义 Agent 的 Team MCP 能力解析，以及 Harness 跨进程会话恢复。不要同时启动 UI 合并、数据库迁移或安装版替换。

这里的“不通过”针对本轮固定版本、适配方式和本机环境，不能推广为 AionUi 全部功能不可用，也没有据此证明 Paperclip 更适合。Paperclip 本轮未运行测试。

## 测试边界与版本

- 使用 AionUi 2.2.2 配套声明的 AionCore **v0.2.2** 官方 Windows x64 独立包；没有安装或点击 AionUi 桌面端。
- 发行源码：`47e66d0d151123e973b3fd1e77afcb5671b3f8c5`。
- 二进制下载：[官方发行包](https://github.com/iOfficeAI/AionCore/releases/download/v0.2.2/aioncore-v0.2.2-x86_64-pc-windows-msvc.zip)。ZIP 为 36,264,906 字节，SHA256 为 `d1ed8d1da869230c18701747d07e8f068db5b8c9442e65261304aeb4c27eacf6`，与 GitHub 资产摘要一致。解压后程序报告 `aioncore 0.2.2`。
- Codex：本机已有运行时，经 `@agentclientprotocol/codex-acp` 2.12.1 启动；测试选择 `gpt-6.1-sol`。
- DeepSeek Harness：已安装 Desktop/CLI 0.2.2-rc.5；ACP 配方选择 `deepseek-official / deepseek-flash`。它是 Harness 执行器，不能与直接调用 DeepSeek 聊天 API 混为一谈。
- Core 使用独立数据目录、随机测试管理员密码、随机加密密钥；只监听 `127.0.0.1`，身份模式为 `webui`，没有用 `--local` 关闭登录。
- 输入为本轮新建的两份合成报价。只批准新建测试目录内的 `comparison.md`，没有把真实文档交给测试执行器。
- 聆泊原有服务配置只调用 `ServiceConfig.load()` 读取所需凭据；没有调用保存接口。凭据通过 Harness 子进程环境传递，没有写进命令参数、报告或提交到 Git。
- 本轮只新增隔离探针和本报告；没有修改产品源码、日常安装版、原配置或 Git 历史，没有推送 GitHub。此前工作区已有的未提交改动保留。

## 实际结果

| 验证项 | 结果 | 实际证据与限制 |
| --- | --- | --- |
| Windows 独立后端启动 | 通过 | 官方二进制启动；不用 Electron 前端，也不用本机 Rust 编译环境 |
| 登录、鉴权与 CSRF | 通过 | 未登录访问团队接口返回 401；登录后返回 200；写请求使用正常 CSRF cookie/header |
| Codex ACP 连接 | 通过 | initialize、session/new、模型/模式目录、真实文本回应；不等于文件工具和团队协作均通过 |
| Harness ACP 连接 | 通过 | 真实模型调用和文件工具事件 |
| 自定义执行器与团队建模 | 通过 | 创建两个自定义 Agent、绑定 Assistant、创建一个 leader + 一个 teammate；是配置事实，不是协作成功 |
| Harness 读合成报价 | 通过 | `read` 工具 completed，返回工作区内真实文本 |
| 审批后生成 Markdown | 通过 | 按 call_id 找到早先 write 工具上下文，核对精确目标后仅选 allow-once；文件实际存在并重开检查 SHA256 |
| 拒绝写入 | 通过 | 选 reject-once 后工具失败，`denied-probe.txt` 未出现 |
| 取消 | 通过，有范围限制 | 运行中的 Team run 可取消至 idle；Harness 等待审批时取消后确认清空，`cancelled-probe.txt` 未出现；不代表能撤销已落盘操作 |
| 重启保留数据 | 通过 | 团队与消息仍可读取，已交付文件哈希保持；未批准的 `restart-pending.txt` 没有写入 |
| Harness 原会话重启后继续 | **未通过** | 请求报 `USER_AGENT_INVALID_PARAMS / unknown session`；显式 runtime/restart 又返回 409；新建会话可返回 `FRESH_CONTEXT_OK` |
| Codex → Harness 自主委派及回传 | **未通过** | Team MCP 列表为空，没有真实委派记录、团队任务板条目或队友结果回传闭环 |
| 双 Agent 最终报告交付 | **未完成** | `comparison.md` 来自单 Harness 对照检查，不能作为多 Agent 成功产物 |
| 语音、角色、聆泊工作台联动 | 未测试 | 本轮未接入日常产品 |
| 长期稳定性、性能和任务成功率 | 暂无可靠数据 | 少数探针样本不构成稳定性或成功率统计 |

特别说明：单 Harness 写文件检查的提示中已经给出预期小计，因此该检查证明文件操作与审批链路，不是模型独立计算能力评测。

## 已还原的调用关系

```text
测试驱动（独立 Node 进程）
  → AionCore HTTP API（独立 Rust 进程、独立 SQLite 数据）
    → 自定义 Agent 注册项
      → Assistant 绑定
        → Team 成员的 Conversation
          → ACP 启动包装器（只传输协议并裁剪子进程环境）
            ├─ codex-acp → 已安装 Codex 运行时
            └─ 已安装 DeepSeek Harness ACP → DeepSeek 模型

审批：ACP request_permission → Core confirmations → HTTP confirm
      → ACP 所选 optionId → 实际文件工具
```

测试脚本轮询 API 获取状态，没有开发聆泊适配层、语音路由或新的任务总控。用户直接发给 Reviewer 的诊断请求明确标注为独立诊断，不计作 leader 自主委派。

## 阻塞一：自定义 Agent 的 Team MCP 工具没有注入

代码和运行记录可以相互印证：

1. 自定义 Agent 注册成功后默认 `supports_team=false`。通过公开的 `advanced.behavior_policy.supports_team=true` 配置显式启用，并重新运行健康检查；没有修改数据库或伪造 ACP 能力。
2. 只读查询本次测试数据库，两个自定义 Agent 的真实握手快照均有 `mcp_capabilities.http=true`。因此不能简单解释为执行器未声明 MCP。
3. Team 返回两者的 `backend="acp"`；自定义元数据行的 backend 为 null。
4. `TeamAgentProvisioner::resolve_team_tool_transport()` 调用 `capability_port.resolve(user_id, &agent.backend, None)`，没有传所选自定义 Agent 的 ID。
5. `TeamCapabilityResolver::resolve()` 在没有 ID 时按 backend 找绑定；无法定位该自定义元数据时返回 `cli_fallback=true`。实际 ACP `session/new` / `session/load` 中 `mcpServers=[]`，与这条回退路径一致。
6. 主 Agent 报告没有 Team MCP；重做健康检查并新建第二个团队后仍复现。没有队友委派消息或 task board 条目。

源码证据：[provisioning.rs，能力解析](https://github.com/iOfficeAI/AionCore/blob/47e66d0d151123e973b3fd1e77afcb5671b3f8c5/crates/aionui-team/src/provisioning.rs#L604)、[team_capability_resolver.rs，ID 与 backend 解析](https://github.com/iOfficeAI/AionCore/blob/47e66d0d151123e973b3fd1e77afcb5671b3f8c5/crates/aionui-app/src/router/team_capability_resolver.rs#L83)。另外对照了 main 的固定提交 `503a87199eb978790ca77675b39c84b241535bf3`，此处调用仍是传 None；没有编译或测试 main。

**判断：**自定义 Agent 身份在 Team 工具传输选择链中丢失，是本轮最有证据的兼容问题。修补时应沿 Assistant → agent_id → Team 成员运行时传递明确身份，并复测 MCP 实际调用；不能仅硬设一个 team_capable 标志就宣称支持。

本轮还观察到 Codex 尝试 CLI 环境检查后迟迟未返回，随后停止；没有取得足以独立定位该 CLI 停滞根因的底层回执。不能把这部分也全部归因于 MCP 身份问题。Harness 的本轮裁剪配方禁用了 Shell，因此 CLI 回退也不是它的可用替代路径。

## 阻塞二：Harness 重启后保留旧 sessionId，却没有恢复会话

运行顺序：

1. 在同一 Harness 会话中完成读取、批准写入、拒绝写入、取消。
2. 发起另一个新建文件动作，停在 waiting_confirmation，不批准。
3. 终止并重新启动 Core，保持同一隔离数据目录和同一加密密钥。
4. 数据记录保留、审批等待消失、未批准文件不存在。
5. 对原会话发一个“不使用工具，只回复标记”的新请求，仍报 `unknown session`。
6. 协议元数据记录显示：重启后 initialize 完成，随后对旧 sessionId 发 set_mode 和 prompt；没有先建立新的 session，也没有执行 Harness 声明的 resume 扩展。
7. 显式 runtime/restart 返回 409；同配置新建 Conversation 后真实模型正常返回标记。

对应源码：`AcpAgentManager` 的恢复分支读取 `load_session` 能力；在既无特殊恢复分支、又不支持 session/load 时，legacy 分支直接用持久化 ID 填充状态后继续 prompt。Harness 声明 `sessionCapabilities.resume`，未声明 loadSession；本轮这条组合未得到有效恢复处理。[agent_session_flow.rs，legacy 恢复路径](https://github.com/iOfficeAI/AionCore/blob/47e66d0d151123e973b3fd1e77afcb5671b3f8c5/crates/aionui-ai-agent/src/manager/acp/agent_session_flow.rs#L226)

**判断：**数据库记录保留与执行器会话恢复是两件事。下一轮需要分别验证 resume 扩展、旧 ID 失效识别和显式新建上下文，不应静默清空会话冒充恢复，更不能自动重放状态不明的写操作。

本轮重启驱动使用 Node `child.kill('SIGINT')` 后重启进程；不能据此宣称覆盖了 Windows 正常退出保存、断电、进程崩溃和审批后写入中断的完整故障矩阵。

## 其它集成发现

### Windows 命令与运行时部署

将 `C:\Program Files\...\node.exe` 作为自定义 command 时，保存检查把命令拆成 `C:\Program`，外层引号也没有解决。`services/custom.rs::first_token()` 使用 split_whitespace，与观察一致。[源码](https://github.com/iOfficeAI/AionCore/blob/47e66d0d151123e973b3fd1e77afcb5671b3f8c5/crates/aionui-ai-agent/src/services/custom.rs#L259)

改为 `node` 会触发托管 Node 运行时解析，而独立 ZIP 没有该运行时。本轮在测试目录复制本机 Node 为无空格绝对路径的 `probe-node.exe` 后通过，没有安装全局依赖。这只是探针部署办法，正式集成仍须定义 Node/执行器的打包与升级来源。

### CSRF 与审批上下文

首轮写请求因测试驱动遗漏 Cookie/CSRF header 返回 403。修正为正常的双提交 cookie/header 后通过；这属于探针客户端错误，不是 Core 鉴权故障，测试未关闭 CSRF。

Harness 许可请求只携带 toolCallId 时，Core confirmations 返回的 title/action/description 可为空；真实目标、正文和提权理由在早先 `acp_tool_call` 消息中。本轮按 call_id 关联并核对精确目标后才确认。正式审批界面也必须补上关联信息，关联失败时不能提供盲目批准按钮。`PermissionRouter::confirm()` 将所选 optionId 转回 ACP，不能用“确认接口返回成功”代替实际文件存在性核验。[源码](https://github.com/iOfficeAI/AionCore/blob/47e66d0d151123e973b3fd1e77afcb5671b3f8c5/crates/aionui-ai-agent/src/manager/acp/permission_router.rs#L124)

## 安全和证据局限

- 独立数据目录、裁剪环境、read-only 模式和精确审批减少了本轮影响范围，但不是完整操作系统沙箱。Core 仍以当前 Windows 用户权限运行。
- 没有验证恶意任务、提示注入、越权读取、令牌窃取、共享文件冲突、多个执行器并行写同一目标的安全性质。
- 没有放开 yolo/full-access 来绕过阻塞。团队初始记录曾出现默认 yolo seed，执行器未接受该值；第二个团队显式设置 read-only。正式接入须统一能力映射并核对实际模式，不能只信数据库 seed。
- 单次文件的 SHA256 证明该文件内容在两次检查间一致，不证明文档语义、所有文件安全或端到端任务成功率。
- 本轮没有修改或运行产品测试集，因此不把此前 181 项自动化通过数计入 AionCore 验证成绩。

## 原始证据位置

本地 Git 忽略目录：`artifacts/aioncore-evaluation-2026-11-28/`。

| 文件 | 用途 |
| --- | --- |
| `driver.mjs`、`client.mjs`、`rpc.mjs` | 独立后端启动、鉴权、CSRF、API 控制；随机测试秘密只在驱动内存中 |
| `agent-wrapper.mjs` | ACP 启动适配、环境裁剪、只记录协议元数据 |
| `setup-agents-result.json`、`team-first-result.json`、`team-result.json` | 自定义 Agent、Assistant 和两次团队配置 |
| `wire-metadata.jsonl` | initialize 能力、MCP 列表、调用方法、工具状态；不记录完整协议载荷或认证参数 |
| `snapshot-*.json`、`cancel-1.json` | 团队状态、消息、任务板及取消证据 |
| `solo-dsh-approved-write.json` | 真实文件工具、生成内容与 SHA256 |
| `solo-dsh-denial-before.json`、`solo-dsh-denial-after.json` | 精确拒绝与文件不存在检查 |
| `solo-dsh-cancel-before.json`、`solo-dsh-cancel-after.json` | 等待审批时取消及结果 |
| `restart-before.json`、`restart-after.json`、`restart-followup.json` | 重启前后记录及原会话恢复失败 |
| `fresh-context-after-restart.json` | 新建上下文可继续使用同一执行器 |
| `source-evidence.md` | 固定版本的关键源码摘录与行号 |
| `driver-events.jsonl`、`driver-final.json` | 驱动生命周期与脱敏运行事件 |
| `owned-processes-before-stop.json`、`owned-processes-after-stop.json` | 测试进程清理核对；停止后所核对进程无存活项 |

最终交付的测试文件：`workspace/comparison.md`。没有生成或批准 `denied-probe.txt`、`cancelled-probe.txt`、`restart-pending.txt`。测试进程已停止；探针目录保留以便复核。

## 建议的下一阶段及验收门槛

建议先做一个独立的 AionCore 兼容修补验证阶段，继续不迁移聆泊：

1. 修正自定义 Agent 的身份/能力传递，确认 Codex 与 Harness 实际拿到 Team MCP，并分别成功调用一次只读团队工具。
2. 完成 leader 真委派 → Harness 真读文件 → 团队消息回传 → leader 审批后落盘；须有消息、工具和产物三方证据。
3. 正确支持 Harness 重启后的会话恢复；不支持恢复时显式说明并由用户选择新上下文，阻止未知写动作自动重放。
4. 重跑拒绝、取消、重启和文件不重复生成检查，并补共享工作区冲突测试。

以上通过后，才适合讨论让聆泊通过 HTTP/WebSocket 适配 AionCore，映射语音派单、进度、审批和完成通知。语音播报队列与用户插话仍应由聆泊管理，不能让多个执行器直接竞争 TTS。

如果修补涉及持续维护上游大范围 fork，再与当前聆泊已建立的 ACP 任务底座比较维护成本。本轮尚无依据承诺 AionCore 路线必然省工，也不建议继续无限增加开源候选代替验证这两个具体问题。
