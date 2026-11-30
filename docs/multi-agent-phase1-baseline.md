# 多执行器接入：阶段①基线与验证

日期：2026-11-28。范围：Codex、DeepSeek Harness；不接入 WorkBuddy。本记录只证明接入条件和已有功能基线，不代表语音总控已经交付。

## 结论

两端都具备进入适配器开发的条件。Codex 已有同日真实模型、取消和拒绝审批证据；本阶段补齐 Harness 的真实模型回复、文件读取、执行中取消、取消后继续对话、拒绝写入及生成新文件验证。

Harness 使用独立 DSH_HOME、合成报价和新建输出；本机已有聆泊加密服务配置只读解密后通过子进程环境提供所需 DeepSeek 凭据，没有把明文凭据写入配置、命令参数或报告。检查前后原加密配置哈希一致。日常安装版未升级，真实用户文档未参与测试。

## 现有功能基线

| 检查 | 结果 | 证据范围 |
| --- | --- | --- |
| Node 自动化测试 | 161 通过，0 失败，0 跳过 | 仓库当前测试集；包括模拟模型、临时文件和本机子进程，不等于真实任务成功率 |
| 工具边界验证 | 通过 | 确定性模型、真实执行循环和拦截执行器；不访问云账号 |
| 工作恢复验证 | 4 种场景通过 | 上游断连、有回执时后端崩溃、无回执不确定动作、损坏任务状态；合成资料与模拟模型 |
| 诊断隐私验证 | 通过 | 独立 SQLite 与轮次 trace；没有新持久化诊断正文，原有历史保持 |
| 源码发布检查 | 通过 | 未检出发布规则定义的违规项；不是全部安全性质的证明 |

初次使用 PATH 中的 Python，161 项里 12 项失败，错误包括缺少 python-docx 及相关文档依赖。通过 VOICE_PYTHON 明确选择已安装聆泊配套 Python 后，同一测试集全部通过，没有为使测试通过修改产品代码或安装全局依赖。该差异说明开发环境需显式选择配套解释器，不能直接把第一次失败解释成产品功能退化。

复现命令（运行前将 VOICE_PYTHON 指向本机具备项目依赖的 Python）：

```powershell
node --test --test-concurrency=2 --test-reporter=tap backend/test/*.test.mjs
node scripts/verify-tool-boundaries.mjs
node scripts/verify-work-recovery.mjs
node scripts/verify-diagnostic-privacy.mjs
node scripts/check-source.mjs
```

## Harness 真实验证

运行时：已安装 Desktop/CLI 0.2.2-rc.5；ACP initialize 中自身 agentInfo.version 为 0.0.1，不能用这个字段推断桌面发行版本。客户端为官方 ACP TypeScript SDK 2.12.0。

模型：deepseek-official / deepseek-flash。使用现有密钥向官方模型列表查询返回 HTTP 200，广告模型包含 deepseek-flash 和 deepseek-v4-pro。本轮没有调用 v4-pro。

| 场景 | 实际观察 | 判定 |
| --- | --- | --- |
| 真实文本 | 返回指定标记，stopReason=end_turn | 通过 |
| 读取合成报价 | 有 read 工具事件和 completed 更新，返回 A=10 CNY、B=12 CNY | 通过 |
| 执行中取消 | 收到真实工具活动后发 session/cancel，原 prompt 返回 cancelled | 通过；不是普通空闲取消 |
| 取消后跟进 | 同一会话接受新 prompt 并返回指定新标记 | 通过；不等于撤销之前已执行动作 |
| 拒绝写入 | 收到 allow_once/reject_once，返回对应 reject_once optionId；工具 failed，目标不存在 | 通过 |
| 生成文件 | 在独立 workspace-write 测试中读取报价、生成 comparison.md 并再次读取；本地重开检查内容、来源和 SHA256 | 通过；单个 Markdown 样本，不代表 Office 或任意资料任务 |
| 退出与原件 | 测试进程正常退出；quotes.txt 内容保持，原加密配置哈希保持 | 通过 |

试验配方明确指定 provider/model，关闭推理并限制输出 token；关闭远端访问、附加 session-log/plugin-inventory 上传、遥测、插件管理、技能发现、项目指令发现、Shell 和 Web 工具；文件测试只保留所需文件工具。它不是完整默认 Harness 客户端能力的证明。

受控关闭 remote-access 后，依赖它的 typert-gateway 打印 pending 警告；ACP 的实际测试均正常结束。该警告来自本轮裁剪配方，不据此认定默认安装损坏。

## 对下一阶段实现的直接影响

1. Harness 许可请求中的 toolCall 可能只有 toolCallId。工具名称、文件路径、正文及提权理由来自更早的 tool_call 更新。适配器必须用会话及 toolCallId 关联，不能仅凭许可请求渲染空白确认卡；找不到可靠上下文时不放行。
2. 拒绝写入后，Harness 可用 end_turn 返回“已拒绝”的说明，而不是 cancelled。因此 end_turn 只表示该轮结束，不能当作任务交付成功。
3. Harness ACP 提供提交后的语义输出及工具事件，不承诺逐 token 推送。界面不能把等待正文理解为执行器失联。
4. 初始化能力随凭据、模型等条件变化：本阶段 image 声明与空凭据试验不同。应按当前声明记录能力；本轮没有验证图像输入。
5. 第一次测试覆盖 acp 配置时仅写 model，导致原 provider 丢失、所有 prompt 报未配置路由。补齐 provider 后通过。这是本轮测试配方错误，保留初次结果，不能标为上游执行缺陷。

## 证据与未覆盖范围

详细证据保存在 Git 忽略目录 artifacts/agent-hub-research-2026-11-28：

- phase1-baseline.tap：初次未选择配套 Python 的结果。
- phase1-baseline-configured.tap：修正解释器后的 161 项结果。
- phase1-preflight-result.json：配置存在性、模型目录和原加密文件不变检查。
- phase1-dsh-initial-patch-result.json：初次缺少 provider 的测试配方失败。
- phase1-dsh-readonly-result.json、phase1-dsh-write-result.json：真实模型和工具验证；对应专用会话与合成文件仍保留。
- phase1-tool-boundaries.log、phase1-work-recovery.log、phase1-diagnostic-privacy.log：原有能力回归结果。
- probes/phase1-dsh-real.mjs：验证脚本；phase1-dsh.patch.yml：不含凭据的测试配方。

本阶段没有测试总控产品中的语音派单、双执行器队列、审批界面、外部任务重启恢复、Windows 打包和真人打断。未做 UI 卡顿、CPU/内存、长期稳定性或任务成功率统计。elapsedMs 仅是个别样本记录，不作为性能指标。下一阶段为公共任务底座和 Codex 适配。
