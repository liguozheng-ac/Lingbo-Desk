# Changelog / 版本更新

## 0.4.5 · Source update / 源码更新

This source update covers changes since 0.4.3, including the Agent Center introduced in 0.4.4. It contains no Windows installer, Cubism Core, local credentials or agent binaries.

- **Agent Center** · Route a text request to one enabled ACP client or a pair that drafts and reviews in sequence. The second client receives the original request and draft. The file team remains a separate workflow.
- **File delivery** · Request a matching Markdown and DOCX pair. Review one proposed write, then check the two files. Word generation runs locally after the Markdown write and read receipts are verified. An interruption can leave the Markdown file in place.
- **Desktop** · Import and preview trusted Live2D models, switch characters, review tasks and manage memory. Follow-up answers about quote fields use the current task and available evidence.

### 本版变更和验证范围

- [智能体中心](docs/agent-center.md)支持单人文字任务和双人顺序交接。Codex 与 DeepSeek Harness 有实机样例，其他预设的验证范围见接入说明。
- [文件团队](docs/team-office-p0-validation.md)支持同名 Markdown 与 Word 成对交付。审批、写入回执、文件核验各有独立状态。若后续交付中断，已写入的 Markdown 可能留在目录中。
- [角色与任务中心](docs/product-0.4.5.md)支持 Live2D 导入预览、任务汇总、工作与陪伴模式、记忆管理。第三方模型的口型效果取决于实际参数和绑定。
- 以上链接中的测试时间、版本和本机产物路径属于对应阶段的记录。公开仓库只提供源码与示例。实际使用请从 [Windows 配置](docs/setup.md)开始。

## 0.3.8 — 2026-11-19

- 窗口边界只在位置或尺寸改变时发送，页面重载时补发快照，减少静止窗口的重复 IPC；没有据此宣布历史卡顿或空白窗口已解决。
- 统一打包近期的连续语音、默认女声、本地账号模式和报告排版/数字约束修复；云服务凭据继续只保存在用户本机。
- 18 项窗口逻辑、32 项相关后端、11 项语音及账号模式测试通过；整包另经 11 项本地模拟模型受控检查，不代表真实模型业务成功率。
- Coalesced unchanged window-bounds updates and consolidated recent voice, local-mode and report fixes into one Windows build. Desktop responsiveness still requires human acceptance; see [verification scope](docs/release-0.3.8.md).

## Unreleased — 2026-11-17

- 重组中英文项目主页，补充品牌横幅、真实工作流程、产品设计与源码入口；加入约一分钟的静音任务剪辑及素材范围说明。仓库 Topics 与主页关键词覆盖 Agent、语音、桌面自动化和现有技术栈；不改变产品功能或安装版。
- 新增可选的聊天输入监测，默认关闭；仅记录受限计数、延迟及窗口生命周期事件，不记录输入正文。补齐启动器、打包清单与隐私过滤测试。
- 补充[聊天卡顿排查记录](docs/chat-input-investigation.md)和[后台文字联测记录](docs/headless-text-verification.md)：11 个真实模型固定检查，以及 69 项对话运行时、7 项打断逻辑模拟测试，分别标明验证边界。
- 本批是源码与验证记录更新，不是安装版升级。桌面卡顿和空白窗口原因仍未确定；模型完成说明与后台状态不一致的样本尚未修复。尚未实现新的共享 Skills 包。
- Added opt-in, metadata-only chat input diagnostics and scoped validation records. Desktop responsiveness remains unresolved; this update does not ship a new installer.

## 0.3.7 — 2026-11-16

- 为前台对话加入当前会话的有界工作任务索引，包含状态、版本、要求摘要及已上传资料清单；每次模型请求重新生成，排除其他会话的数据。
- 引导角色查询已有任务，不因摘要未包含正文而重复索要用户已上传的资料；保留暂停、版本和具体动作确认边界。
- 139 项后端测试及 3 个真实 DeepSeek 固定案例通过。自然任务查询和“修改但不执行”已进行真实模型验证，仍不等于真人语音端到端验收。
- Added fresh, bounded, session-scoped task context to foreground model requests. Natural task lookup and paused modification were checked with the real model; execution and approval gates remain in the backend.

[修复与验证范围](docs/work-chat-context-fix.md)

## 0.3.6 — 2026-11-16

### 简体中文

- 新增内置任务工作台，启动应用即可进入；托盘可重开工作台，重复启动复用同一实例。
- 工作台提供“显示角色与语音入口”和“退出聆泊”菜单，统一角色、任务界面与后端的生命周期。
- 接入中日文资料上传、只读编号快照、真实执行回执、具体动作确认、暂停改版恢复，以及产物预览和下载。
- 覆盖创建 Word 文档时展示拟写入正文，便于在确认前审阅。
- 本机 0.3.6 整包与历史配置兼容检查见 [验证记录](docs/release-0.3.6.md)。新版本真人语音任务联动仍待集中验收。

### English

- Added an embedded task workspace that opens with the app and can be reopened from the tray. Repeated launches reuse the same instance.
- Added native commands to show the character and quit the whole application, sharing one gateway and lifecycle.
- Added source uploads, read-only numbered snapshots, actual execution receipts, concrete approvals, pause/change/resume controls, and artifact preview/download.
- Word replacement approvals now include the proposed document content.
- See the [local package verification record](docs/release-0.3.6.md). Human voice/task acceptance on this version remains pending; no public installer or GitHub Release is included.

## 0.3.5 — 2026-11-12

### 简体中文

- 接入原创 Live2D 角色 B 的运行素材与预览，支持眨眼和基础语音嘴型，保留既有角色选择。
- 兼容历史语音附件引用，修复旧会话加载失败阻塞语音发送的问题。
- 本地版本默认关闭未配置的账号登录服务，防止重复唤起浏览器；补充请求去重及本机授权导航保护。
- 修复 Windows 拖动控件将异步系统探测误当布尔值的问题。
- 统一源码和打包版本，支持目录包及 NSIS；完成本机安装升级和正常退出重启验证。
- 真实 DeepSeek 的 4 个受控任务覆盖文件整理、DOCX 精确修改、暂停/修改/恢复、取消及独立浏览器读取，共 7 项检查通过。真人反馈确认连续对话、基础嘴型、打断、旧播报不重现及无需重开麦克风。

### English

- Added original Live2D Character B runtime assets and preview, with blinking and basic speech-driven mouth movement; existing character selection is preserved.
- Recognized historical audio attachment references to prevent session-loading failures from blocking voice submissions.
- Disabled unconfigured account login in the local build, deduplicated pending login requests, and guarded local authorization navigation to prevent browser-launch loops.
- Fixed the Windows drag control's asynchronous platform check.
- Aligned source and packaging versions, supported directory and NSIS builds, and verified a local upgrade and graceful restarts.
- Four controlled tasks with the real DeepSeek API covered file summaries, precise DOCX editing, pause/change/resume, cancellation, and independent browser reading, with seven checks passing. User feedback confirmed continuous conversation, basic lip sync, interruption, no stale playback recurrence, and no need to reopen the microphone.

### Scope / 验证边界

Source update only; no public installer or GitHub Release. The local package is unsigned and includes separately licensed local assets. The task cases are small samples, not general success-rate statistics. Fresh-machine installation, long-term stability, acoustic latency, and simultaneous voice/task experience remain outside this acceptance scope.

本次仅同步源码，不公开安装包或创建 GitHub Release。本机安装包未签名并含单独许可的本地素材；测试小样本不代表通用任务成功率。全新机器安装、长期稳定性、声学延迟及语音与任务同时进行时的体验仍需继续验证。

[Build and upgrade record / 安装升级记录](docs/release-0.3.5.md) · [Acceptance record / 验收记录](docs/acceptance-0.3.5.md)
