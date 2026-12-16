# Lingbo 智能体中心 · 第二阶段隔离验收

2026-12-14，Windows 源码工作区。未更新日常安装版或发布版本。使用本机网关、Chrome 和本地 ACP 协议测试程序，未调用云端模型、开启麦克风或创建真实 Agent 会话。

## 演示步骤与边界

1. 在工作台打开「智能体中心」，选择「创建小组」。指定初稿与复核成员，交换顺序，观察预览变化。没有安装适配器也能保存。开关只控制文本派单，不能把第三方进程当作系统沙箱。
2. 保存后可编辑小组。两位成员通过连接测试并启用后，点击「交给这组」。任务文字会交给两位成员，第一位的初稿也会发给复核者。这里只支持串行双人协作。原有文件团队继续使用单独的审批和回读流程。
3. 在「执行记录」查看成员进度。第二位等到第一位完整返回、进程关闭后才接手。取消、失败或权限请求会阻止正常交接。已返回仅表示完成文本回复，结论仍需人工复核。
4. 从导航打开 Skills，导入并审阅 SKILL.md，按需启停。仅管理 Lingbo 的聊天、工作和报告技能。外部客户端的 Skills 不会自动同步。

## 实现与取舍

- [共享导航](../backend/workbench-nav.mjs) 统一五个入口。独立技能页与设置页共用 [表单](../backend/skill-fields.html) 和 [操作逻辑](../backend/personal-dashboard.mjs)。GET /personal/skills 只返回版本与技能列表，不拉取记忆和模型配置。
- [调度中心](../backend/executors/agent-center.mjs) 在配置空闲且版本一致时按组 ID 编辑。历史任务保存当时的成员顺序与名称。旧记录未保存成员时只呈现原有日志。
- [串行执行](../backend/executors/agent-chain.mjs) 发送带成员序号的阶段事件。[任务服务](../backend/executors/task-service.mjs) 保存进度。[前端](../backend/agents.mjs) 从网关轮询状态，活跃时约 750 毫秒，空闲约 3 秒，隐藏或打开配置框时暂停。短阶段可能只留在展开的记录里。阶段未依赖模拟计时器。成员远端会话 ID 仅留在本机账本。
- 六个品牌图形来自 [Lobe Icons](https://github.com/lobehub/lobe-icons)，来源和许可记录在 [第三方清单](../THIRD-PARTY-NOTICES.md)。DeepSeek 标识用于 Harness。图形不表示厂商认证，也不代表本机已安装。

## 两项回归

- [指令判别](../backend/task-routing.mjs) 和 [网关](../backend/server.mjs) 对“叠改原件”等已知误转写、要求只新建却又修改原件等冲突先澄清，本轮不派单。正常的“别改原件”走原流程。只对可观察的文本线索生效，无法还原完全消失的否定词。
- [报价解析](../backend/quote-review.mjs) 复用单价、数量、运费、币种解析。在 [团队审批](../backend/executors/core-approvals.mjs) 和 [回读](../backend/executors/team-artifacts.mjs) 复核两份简单报价。仅对符合格式、两份各不超过 128 KiB、与清单哈希一致的文本资料生效，团队回读检查同样限于 128 KiB 以内的文本产物。普通 Office 流程使用已有报价核算上下文。若两份都明确写了运费币种，却称其未标注，则阻止该提案或不通过回读。旧演示报告已只读复现此冲突，原文为 36 CNY 和 600 JPY，未改原始资料。此规则不保证数字、税费、汇率或其他事实全面正确。

## 验收记录

| 检查 | 结果 |
| --- | --- |
| node --test --test-concurrency=3 backend/test/*.test.mjs | 274 项通过，0 项失败，0 项跳过 |
| 隔离 Chrome 操作 | 智能体中心在 1240、980、820、440 像素宽度下无整页横向溢出。验证六个图标、增删、组内交换、保存和重载 |
| 双成员本地 ACP 模拟 | 观察到第一位处理中、第一位已返回且第二位复核中、两位均返回。最终收到测试程序固定文本。没有验证 Claude 或 Gemini 的真实模型 |
| Skills | 导入、启用、禁用成功，设置和团队入口可访问 |
| 源码扫描、差异空白检查、独立预览启动自检 | 通过，测试服务已停止 |

重点用例见 [调度](../backend/test/agent-center.test.mjs)、[网关](../backend/test/agent-center-gateway.test.mjs)、[指令与报价](../backend/test/intent-quote-guard.test.mjs)。本次未测安装升级、真实三方账号及真人 ASR。
