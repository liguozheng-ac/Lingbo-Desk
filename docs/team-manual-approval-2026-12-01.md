# 安装版人工审批验收：2026-12-01

结论：原人工审批任务的点击、服务确认、文件写入和读回通过，但被测试时限截断，未正常收尾。随后完成正常接口解除占用，并用一个新的、自动审批的真实合成任务补验完整收尾。两个任务分别记录，不能混称原人工任务完整成功。

## 范围与过程

使用正式安装版 0.3.9 的 Gateway 与受管 Core，独立工作台会话，仅两份合成报价及唯一新建 Markdown 产物。未开启角色 GUI、麦克风或操作真实业务文档。没有代用户点击批准，也没有通过脚本调用审批 API。

第一项任务 team-c36d1cea-05fc-42e6-a158-c5a7cd1da528 的两分钟审批过期，未写入文件，保留原失败记录。用户明确要求“重新让我点一下”后，核对旧任务已结束、预期产物不存在且两份输入哈希不变，仅提交一个新请求；未重放过期审批。

新任务：team-3716c17e-12d0-4cbc-af4c-00f5b05e869b。用户点击“确认这一项新建文件”后回复“好了”。页面显示服务已收到，参考编号 a61dbd52-6940-44da-888d-301bd8973f4c。

## 已取得的证据

- 诊断日志中同一参考编号有 received 与 acknowledged，后者为 HTTP 200；任务决策中对应 Harness 文件调用为 acknowledged / allow-once。
- 任务持久记录中存在同一路径的 write 与 read 工具回执。
- 实际文件“人工确认验收.md”存在、非空，521 字节，五行合成报价对比及来源。
- 输出 SHA256：b29cbd3e1b813c89e87df892765497897e40fe5057f4f7616622b3c06d17fdc0。
- 服务结束后以源码 `backend/executors/team-artifacts.mjs::verifyTeamArtifacts` 对保存的真实记录做只读检查，verified=true、inputsUnchanged=true。该结果另存证据，不写回产品任务记录。

这是一次真实执行器、真实人工点击及实际文件验收，不是模拟模型测试；单个样例不能推导一般任务成功率，也未重新验证语音链路。

## 未通过的收尾与原因

测试控制脚本从最初启动累计运行 1200 秒后请求关闭 Gateway，恰逢用户批准后的最终任务板收尾。页面最后仍显示任务执行中；持久记录最终为 interrupted、runtimeStopped=false，任务板仍为 in_progress，未生成正常完成状态。Gateway 退出码为 1，gateway.closed 的 ok=false。

因此不能把执行器口头“将共享任务标记完成”当作已完成，不能把离线产物核验结果替换为产品任务 completed。测试时限管理是本轮测试驱动的缺陷；尚无证据据此断定审批功能或文件写入失败。

关停后定向检查未发现命令行关联本轮安装目录或测试脚本的 Node/Python/聆泊/Codex 进程；这不代替 Core 任务板核对。保留中断与目录占用记录，不手改台账、不自动重放文件动作。后续需要核对外部团队状态，通过正常控制接口解除占用，并在不会截断在途任务的测试生命周期下验证最终收尾。

## 本地证据

忽略目录 `artifacts/manual-approval-2026-12-01/`：原提交、原任务快照、service.mjs 与 service-status.json；子目录 `manual-retry/`：新提交意图与响应、审批阶段快照、final-task.json、manual-acceptance-result.json。合成产物位于其“待确认资料”目录。真实安装数据及诊断日志仅本机保留，不公开上传。

本轮只补充验收记录，没有修改产品源码、审批时限、用户配置或原任务状态。

## 后续恢复与正常收尾补验（同日）

以上是首次验收时的状态，以下是用户要求继续后的新增操作及结果，不覆盖原失败证据。

### 原任务恢复

重新启动正式安装版 Gateway/Core 后，只查询原 Core 团队状态，未执行 ensureTeam、发送新消息或重放文件写入。查询结果为 active_run=null、slot_work=[]，原共享任务仍为 in_progress。

核对没有活动执行后，通过 `/teams/control` 的 `confirm_stopped`（当前版本、reviewed=true）解除占用，HTTP 200。原产品任务变为 finished、runtimeStopped=true，并注明“已按人工核对解除占用，未重放旧任务”。没有修改 Core 共享任务为 completed，没有手改 JSON 台账；原任务仍不是完整成功。

### 测试控制脚本调整

保留原 service.mjs，另建 recovery/service.mjs。新版每轮观察整个测试会话的任务列表，不再只观察第一项提交；只要有非终态任务或 runtimeStopped 不为 true，就保持后台运行并刷新空闲时钟。20 分钟现在是空闲上限，不是服务启动后的绝对时限；显式停止标志同样要等待所有任务结束。就绪后失去状态观察会保留服务供核对，不在 finally 自动停止未知任务。

这是本轮本地验收控制器的修正，不是修改安装版产品的任务或审批逻辑，也不是产品新增的通用测试工具。实际任务运行时观察到 blockedShutdown=true，正常结束后为 false；本轮没有额外等待完整 20 分钟验证空闲超时分支。

### 新任务的完整闭环

- 新任务：team-125af02b-bd5f-4186-bcda-ce5cda8f4cf2；唯一输出“收尾验收.md”。继续使用同一已授权合成资料目录，不扩展授权目录。
- 本次审批由测试驱动调用一次服务 API 完成；与之前用户亲自点击的验收明确分开。写入前严格检查单项新建、精确文件路径、内容范围及目标不存在，未允许覆盖原件。
- 审批参考编号 a5d54163-b0bd-46d5-a075-4922ab8b0c8e，取得确认回执。
- 正式产品状态 completed、runtimeStopped=true；共享任务进度为 completed；产品 verification.verified=true、inputsUnchanged=true。
- 输出 466 字节，SHA256：8181434aa6d9a293e03a245b5ba7a0509054cd97caf1c58aec3a84e2ded99b79。
- 通过正式 `/teams/artifact/…` 下载返回 HTTP 200，下载内容 SHA256 与核验回执一致。两份报价及前轮人工验收文件均保持哈希不变。
- 确认会话内全部任务为终态且 runtimeStopped=true 后设置停止标志。Gateway 正常退出码 0，测试控制器记录 stopped=true；定向检查未发现关联安装目录或本轮测试路径的 Node/Python/聆泊/Codex 进程。

该结果证明这一个真实合成任务的执行、审批、读回、任务板、产物核验、下载及关闭闭环，不证明任意复杂任务的成功率、长期稳定性或新的语音验收。报告内容仍须人工审阅，尤其输入没有明确币种，不能将“元”的原文标价差解读成已确认币种与税费口径后的采购结论。

新增本地证据位于 `artifacts/manual-approval-2026-12-01/recovery/`：external-state-before.json、before-recovery.json、recovery-result.json、service.mjs、closure-check.mjs、closure-intent.json、closure-submission.json、closure-approval-intent.json、closure-approval-receipt.json、closure-status.json、closure-result.json、artifact-api-result.json、service-status.json。未上传私有任务数据；本轮未改产品源码，也未重新打包。
