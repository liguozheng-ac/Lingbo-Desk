# 团队测试会话管理

2026-12-06。目标：减少测试对话在 Codex 侧边栏堆积，保留执行上下文隔离与可恢复历史。

## 实际机制与边界

`TeamTaskService.start` 为每个独立任务创建团队，保存 teamId、members 和 conversation_id；后续轮次由 Core 在该团队内继续，不应为轮询、查询、审批、进度或补读回重新 create 任务。`CompatTransport` 转发指定 sessionId 的 prompt/load；失败不自动创建替代会话。新增测试覆盖 Codex 连续轮次和失败 load 没有触发额外 session/new。此为模拟协议验证，不是重新调用真实模型。

不同独立任务仍建立新团队，不能承诺所有测试永远只有一条底层会话。盲目跨任务复用会把历史消息、工具回执和先前目录上下文引入新任务，也会破坏独立任务的核验边界。本轮不修改这项产品隔离策略。

## 测试收尾流程

`scripts/team-test-session-plan.mjs` 接受显式 workspace、artifacts 下的具体 run 目录和精确 taskId。仅只读读取产品任务台账与 Core SQLite 的 acp_session 表，生成不含消息或凭据的候选清单：任务终态、runtimeStopped=true、无 uncertain/待审批、工作目录属于指定测试 run、唯一 lead 对应唯一 idle 的 Codex UUID。普通目录、活动/未核对任务、重复或缺失绑定不进入候选。不得依据标题归档。

测试执行者随后用 Codex 官方 read_thread 查看候选的最新状态，核对 ID、local host、cwd，确认后续没有转为普通工作，再调用 set_thread_archived。归档结果保存到本轮 artifacts。`reviewArchiveCandidate` 提供最新元数据核对函数；它不能证明会话内容仍是测试，需要执行者核对最新轮次。

新工具是测试规划及收尾流程的一部分：没有在安装版中增加常驻清理器，也没有全局扫描后无条件自动归档。未来本项目测试由执行者按仓库 AGENTS 自动完成这一收尾步骤。尚未接入该流程的外部测试程序不会自行获得归档能力。

## 本轮真实结果

读取当前 Codex 活跃历史列表，只发现一条对应 2026-12-01 已完成合成任务的残留对话。通过产品 taskId → Core conversation_id → acp_session.session_id 精确核对，并检查最新一轮为原合成任务的已完成通知，随后归档成功：

- 任务：team-125af02b-bd5f-4186-bcda-ce5cda8f4cf2。
- 对话：01a23000-6e30-7623-93e5-0e40914647dc，原标题 `Team governance and coordination rules`。
- 官方归档接口返回 archived=true。记录可恢复，没有删除对话或修改 Core/Codex 数据库。

未按旧截图猜测处理其它对话；当前开发聊天及其它普通聊天保留。没有为此创建新模型会话、启动 GUI/麦克风或再次执行文件任务。此结果不代表首次派单、语音链路或长期稳定性的新验收。

本地证据保存在忽略目录 `artifacts/test-session-management-2026-12-06/`；仅记录会话及任务编号、检查和操作结果，不存完整对话正文。

## 自动检查与限制

新增候选规划器的五项测试及一项 Codex 多轮/恢复边界测试。使用正式安装版的 Python 依赖、串行运行全套后端检查：241 通过、0 失败、0 跳过，约 42.5 秒；源码发布检查和 diff 空白检查通过。不是 241 个真实模型任务，也不是业务成功率。

保留两次早期失败：默认宿主 Python 缺少 python-docx 等文档依赖；切到安装版 Python 后，并行全套为 240 通过、1 失败，失败为既有长 DOCX 测试中的 Windows 临时文件 rename EPERM。单独重跑该文件 6 项通过，之后串行全套通过。并发争用是合理推断，未查明具体锁持有者，不能据此宣称问题已修复；未改 Office 产品代码。各次日志分别为 artifacts/test-session-regression-2026-12-06.log、test-session-regression-packaged-python-2026-12-06.log、test-session-long-documents-recheck-2026-12-06.log、test-session-regression-serial-2026-12-06.log。

本轮不需要升级日常安装版：变化限于测试规划工具、测试和仓库内测试工作约定。没有在产品中改变独立任务的上下文、审批或隔离方式。后续归档由测试执行者调用官方工具完成；候选脚本本身不发起归档，也没有修改系统级 Codex 配置。
