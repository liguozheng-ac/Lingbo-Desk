# 角色对话与团队任务衔接

日期：2026-11-29。范围：Codex + DeepSeek Harness；WorkBuddy 不在本轮范围。

## 当前交付范围

实现了角色对话中的团队上下文查询、明确派单、进度查询、取消请求和空闲状态通知。没有增加第二套语音播放器；团队事件复用既有角色通知队列。文本与事件链已做自动验证，当前没有用麦克风验证这项新增能力，也没有更新日常安装版或上传 GitHub。

团队派单是可选入口：普通聊天继续原前台模型，普通文件/Office 任务继续原工作引擎。只有用户明确要求交给 Codex / Harness / 团队时才引导模型调用团队工具，避免同一任务重复提交两套引擎。模型指令不能保证所有自然语言都正确分流，应以实际提交回执为准。

首版只支持已授权、平铺资料目录内声明的新建 Markdown / TXT / CSV，不能覆盖原件、执行 Shell、承诺 Office 二进制交付。模型不能通过新工具扩大目录授权，也不能批准文件动作、重放未知请求、恢复任务或中途修改要求。

## 调用关系

1. desktop/bridges/renderer-bridge.mjs：注册原工作工具及新增三项团队工具；从真实对话轮次保存 turnId，以稳定请求编号提交本机 Gateway。
2. backend/team-schema.mjs：工具定义的单一来源；prepare-desktop.mjs 复制到桌面构建目录。
3. backend/server.mjs：鉴权及会话归属检查；路由到 /teams/chat-context、/teams/chat-submit、/teams/chat-control。
4. backend/team-chat.mjs：生成有界上下文及任务摘要、控制查询/取消；不返回审批正文、Core 身份或批准参数。
5. backend/executors/team-task-service.mjs：复用现有团队派单、审批、状态机和文件核验，没有另建一套执行循环。
6. backend/event-feed.mjs：新增 team.snapshot 按订阅会话过滤；其它历史事件的行为未改变。
7. desktop/bridges/team-notices.mjs：将任务状态映射为固定通知，不把任务原文或模型输出当成新的用户指令。
8. desktop/bridges/task-notices.mjs：等待当前发送、识别收尾和角色轮次空闲，再交给原聊天/播报链处理。

## 对话与安全边界

- lingbo_team_context：读取本会话任务及既有授权目录。普通聊天自动注入的上下文不包含目录路径，显式工具查询才返回目录索引。
- lingbo_submit_team_task：rootId + request + outputs；复用任务服务的请求去重、目录协调、版本及实际回执。
- lingbo_team_control：仅 progress / cancel。取消目标不明确时拒绝；停止播报不等于取消任务。
- 后台通知带 X-Lingbo-Notice，Gateway 禁用工具、确定性任务命令及记忆命令；桌面工具入口也拒绝通知轮次。每次请求清理上轮遗留的自有命令/通知头。
- 高风险动作继续在团队任务台展示实际目标和完整动作，再由人审批。聊天中的“好的”没有批准效力。
- 团队任务状态事件只含最小元数据；轮询结果不变时不重复发布。会话切换会重连事件流；断线重连从任务摘要补状态，而不是重发任务。
- 工作台默认关联当前角色对话，也可切到独立工作台会话。切换只改变查看/提交作用域，不转移已有任务，不重放动作；未确认提交期间禁止切换。
- completed 必须同时有 deliveryVerified 才能通知“文件已核验”；模型口头完成、任务板完成、提交回执均不能单独证明交付。
- 通知去重与队列是 best effort：不保证恰好一次成功播放。单用户 loopback bearer 的会话归属不是多用户安全隔离；这里没有新增 OS 沙箱。

## 自动验证

全套后端回归：228 通过、0 失败、0 跳过。结果保存在忽略目录 artifacts/team-voice-2026-11-29/regression.tap。这不是 228 次真实模型任务，也不代表任务成功率。

新增覆盖：

- team-chat.test.mjs：上下文边界、会话归属、取消歧义、拒绝审批/重放、固定通知的真实性、旧轮次收尾不清除新轮次、明确中日文控制命令。
- team-chat-gateway.test.mjs：真实本机 Gateway + 受控 Core / 模拟前台模型；新建文本限制、重复提交、事件作用域、通知不能触发工具/记忆、跨会话拒绝、人审后写入与回读、取消边界。
- event-feed.test.mjs / team-tasks.test.mjs：团队事件订阅隔离、事件合并、最小负载。

桌面构建成功，日志 artifacts/team-voice-2026-11-29/desktop-build.log。源码发布检查无违规，git diff --check 通过（工作区有既存 CRLF 提示）。当前源码桥接改动已编译，但此前 0.3.8 安装候选尚未重新打包为本轮版本。

## 页面验证

独立测试 Gateway 的 /teams 页面默认显示“已关联当前角色对话”并能看到实际角色提交的任务；切到独立工作台显示“暂无任务”，再关联角色后恢复显示原任务。没有转移任务或二次提交。临时浏览器页已关闭。

## 真实模型验证

使用隔离数据目录、新 Core 注册、已安装 Codex 和 Harness。DeepSeek 凭据只从既有本机配置读取并用 DPAPI 保存到隔离配置；不复制日常任务历史。输入均为合成测试报价，不访问真实用户文档或外部账户任务。没有配置 ASR/TTS，没有录音或播放。

第一轮：真实前台模型选择上下文查询和团队提交工具；后台工作期间继续回答“六加四”为 10；进度查询来自任务服务；停止播报命令被接受。Reviewer 已实际创建并读回 voice-team.md，但后续出现预期外审批，测试按严格白名单中止。任务最终为 interrupted，不能记录为完整通过；首次失败未保存审批原因，缺少精确归因证据，不据此修改审批策略或宣称已修复。

第二轮：最终为 finished，而非 completed。实际 voice-team.md 为 4554 字节，写入与读回回执存在、输入 SHA256 未变，verification.verified=true；任务板仍为 in_progress。真实执行记录显示 Reviewer 在读回后以普通文本表示将发送证据，没有实际完成相应 team_send_message；Coordinator 收到多次 idle_notification 后记录阻塞。不能将文件层核验通过等同于完整团队闭环通过。

本轮进一步补强 TeamTaskService.prompt 的委派要求：明确 Reviewer 必须在读回后调用 team_send_message 向 lead slot_id 发送简短真实回执，再结束轮次；普通文本承诺不构成回传，不要求复制整份文档；文件已经生成时不得再写，只请求缺失的通信回执。第三轮使用全新隔离配置验证此调整，完整通过：真实前台模型派单 → 后台继续聊天（回答 10）→ 文件单次审批 → Reviewer 实际写入与读回 → team_send_message 回传 → 任务板完成 → completed + deliveryVerified 事件 → 前台完成通知。通知轮次未调用工具。产物 5566 字节，输入 SHA256 未变，Gateway 正常退出码 0。结果：artifacts/team-voice-2026-11-29/real-text-result-3.json。保留前两轮失败记录；这只是一次最终通过，不代表普遍成功率或稳定性保证。

全套回归复跑中曾误用缺少 python-docx 等依赖的系统 Python，导致 12 项 Office/提取测试失败；保留 regression-wrong-python.tap。指定独立候选自带的 Python 后，228 项全部通过。未为此修改系统 Python 或安装依赖。

## 尚未验收

1. 新团队工具经真人 ASR 输入、TTS 播报、插话与等待审批的完整链路。
2. 新通知在真实音频设备上的实际播出、取消播报及后续连续对话。
3. 长时间后台驻留、多次会话切换和休眠恢复中的通知可靠性。
4. 本轮改动的独立安装候选重新打包和安装升级。
5. 通用任意任务成功率、时间/Token 成本统计；目前暂无可靠数据。

这些项目不以已有文本测试或历史普通语音验收替代。
