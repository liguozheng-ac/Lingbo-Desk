# 日常安装版自动联测与关闭记录

日期：2026-12-06（Asia/Shanghai）。用户要求不再等待人工操作，直接完成并关闭。因此采用自动化后端与合成音频验证；不能记成真人语音完整验收。

## 预检和本机配置修复

日常 0.3.9 从既有程序启动，工作台与角色连接建立，模型、ASR、TTS 配置标志正常。首次团队健康检查失败：Harness ready，Codex unavailable。核对发现加密执行器配置仍指向已被移除的 WindowsApps 旧版本目录，而 Get-Command 返回的当前 Codex 程序存在。

备份原 core-executors.dpapi 后，仅更新 executors.codex.executable；保持原账户、代理、模型、Core 注册和任务数据。通过正常 `/teams/runtime` start 接口重新检查，两执行器均 ready。加密备份只留本机 Git 忽略目录。本轮是已部署环境的一次路径修复，没有实现后续版本更新的通用自动迁移。

角色窗口自动截图两次返回裁剪超出显示器。原生可访问性树仍能读取“打开麦克风”，说明当时麦克风未开启；没有据此断言角色视觉位置或口型正常，也没有继续尝试点击角色。

## 单个真实团队任务

- 任务 ID：team-9d49fc88-aaf9-4023-80ee-ae2346fe2013。
- 通过日常 Gateway 的角色工具对应入口 `/teams/chat-submit` 提交，绑定当前角色对话。不是经真人麦克风提交，也不是原生客户端自动 Tool Calling 的端到端验证。
- 输入为两份合成中日文报价，置于 artifacts 下具体平铺目录；目录准入为 read，写入另须精确单次审批。只声明新建“联测报告.md”。
- 一次测试驱动审批：核对会话内任务、精确目录及输出、实际新建工具内容、原件哈希和目标不存在后，记录意图并提交一次 `/teams/approve`，取得 acknowledged。不是用户亲自点击审批。
- 实际任务 completed、runtimeStopped=true；共享任务 completed，产品 verification.verified=true、inputsUnchanged=true。
- 产物通过正式下载接口，下载 SHA256 与核验回执一致；两份输入 SHA256 未变。具体字节数及 SHA256 见本地 automated-result.json。
- 人工抽读实际 Markdown：包含 A/B 来源及行号、CNY/JPY 并列表、税费未知、未跨币种直接比价、两句日文摘要；计算金额明确标注为推算且未含未知税费。该抽读不是专业业务准确率评测。

## 对话与合成音频检查

任务运行期间，通过同一日常 Gateway 发普通算术请求，真实模型返回 10。证明本轮后台执行没有阻塞该服务请求；不等同于对话窗口输入流畅度评测。

使用现有默认 TTS 合成三段短测试语句，再调用日常 ASR 转写。中文保留 6、4，日文保留“こんにちは”，英文保留 hello/voice；三段均通过预设关键内容检查。中文标点存在偏差，没有宣称逐字完全一致。另将这次真实中文 ASR 结果发送到 LLM，再合成其“10”回答，取得非空音频。

这些是合成语音的 TTS→ASR 及 ASR→LLM→TTS 服务验证，未经过麦克风、VAD、扬声器回声环境，不等于真人连续监听、自然打断或声学质量验收。单次短样本耗时只保存在证据中，不作为 P50/P95 或性能承诺。

## 原生通知、归档与退出

同一角色会话的原生遥测出现任务完成后的通知轮次、TTS 与 playback.started / playback.ended、输出 span 正常结束。机器播放事件不代替人耳听感，也不证明无叠音、无漏播或口型同步。

按任务记录 → Core conversation_id → Codex session_id 精确映射到 `01a2470a-e412-7322-b3c6-9e4907384268`，原标题 `Team leader coordination rules`。检查最新轮次仍为原共享任务完成通知，无普通后续工作。第一次归档被官方工具以 active writer 拒绝，未重复强行归档。

确认当前会话任务已停止、模型活动请求为 0、通知播放结束后，从安装版工作台发送正常退出快捷键 Ctrl+Q。Gateway closed ok=true，后台 worker.closed code=0；关闭后定向进程检查没有关联安装目录或本轮脚本的残留进程。随后再次归档该精确测试对话成功，并在官方归档列表中核实。没有删除对话或改写数据库。

## 尚未复验的边界

本轮自动检查已结束，程序与自有后台已关闭；不应写成“项目所有能力验收完毕”。以下没有新增通过证据：真人麦克风和自动发送、自然插话/AEC、Live2D 可见位置与口型、休眠唤醒、长时间运行及全新 Windows 环境。历史通过记录与本轮结果分开保留。

本机证据：`artifacts/daily-voice-final-2026-12-06/` 中的 baseline.json、path-repair.json、runtime-recheck.json、preflight-result.json、automated-intent.json、automated-check.mjs、automated-result.json、task-latest.json、synthetic-speech-chain.json、metrics-final.json、shutdown-logs.json、final-summary.json 及合成报告。该目录含私人运行配置备份，不公开上传。

本轮没有改产品源码或重新打安装包；只有本机失效路径修复及验收记录更新。未上传 GitHub。
