# 团队运行管理：实现与验证

日期：2026-11-29。范围：已配置兼容 Core 的 Windows 源码运行环境；不升级日常安装版、不接语音、不接 WorkBuddy。

后续更新：[正式部署与候选包验收](team-runtime-deployment.md)已完成：适配器离开探针目录，新增空目录注册与加密配置入口；候选包包含可选 Core 和冻结依赖，实际文件任务通过。本文 211 项为运行管理阶段记录，最新回归 220 项；仍未安装到日常环境。

## 本轮结果

已把此前隔离驱动负责的 Core 启动和清理职责接入产品 Gateway。可信本机配置开启 managed 模式后，启动聆泊服务会自动启动 Core、登录并刷新两类执行器健康状态，不需要再开终端单独启动 Core。程序校验失败、端口占用、执行器未就绪会显示失败原因。连接丢失或进程退出后不会自动重启或重发任务，用户可在工作台点击“检查并启动”。

这不等于完成一键安装：Core 二进制、兼容适配器、MCP、Codex 登录、Harness 配方及 Core 助手注册仍须提前部署。当前真实验收继续使用本机此前验证的兼容包装器；没有把这些路径或运行数据提交到产品源码。日常客户端尚未使用本轮配置。

## 调用与进程归属

```mermaid
flowchart TD
  G[聆泊 Gateway] --> F[createTeamFeature]
  F --> R[CoreRuntime]
  R --> J[Python 守护进程]
  J --> B[Windows Job Object]
  B --> C[Core 及其正常派生子进程]
  C --> X[Codex 与 Harness]
  R --> H[登录与执行器健康检查]
  R --> M[有界连接监测]
  R --> U[工作台运行状态]
  U -->|明确请求| R
  R -->|失效通知| T[任务中断并清除旧审批]
```

| 源码 | 关键职责 |
| --- | --- |
| `backend/executors/core-runtime.mjs` | `CoreRuntime.start/initialize/monitor/close`：程序哈希和目录检查、端口准入、启动、就绪检查、登录、健康检查、连接失效与关闭 |
| `runtime/windows-job-process.mjs` | `startWindowsJob`：私有管道启动守护、元数据协议、有界退出等待；不记录子进程正文 |
| `runtime/windows-job-host.py` | 挂起创建进程、纳入 Job 后恢复、监听父管道 EOF、根进程退出和主动停止；终止 Job 并查询 activeProcesses=0 |
| `backend/executors/team-feature.mjs` | v1 外部模式兼容、v2 托管模式选择；先关闭任务服务，finally 关闭运行时 |
| `backend/executors/aioncore-client.mjs` | 新增 `checkAgent`，仍采用正常认证和 CSRF；健康检查不提交模型任务 |
| `backend/executors/team-task-service.mjs` | `runtimeUnavailable`：保留中断记录和目录占用，失效旧审批；不重放要求 |
| `backend/server.mjs` | 状态中返回运行管理摘要；认证后的 `/teams/runtime` 仅接受明确的 start 操作，返回 202，实际结果由状态查询给出 |
| `backend/team-workspace.*` | 运行状态、两类执行器状态、“检查并启动”按钮；就绪时不重复启动 |
| `scripts/configure-team-runtime.mjs` | 一次性受信配置导入，仅从 stdin 接收，DPAPI 加密后替换；失败保留原配置 |

## 生命周期保证及边界

守护程序先创建不允许 breakaway 的 Windows Job，使用 CREATE_SUSPENDED 创建目标进程，成功加入 Job 后才恢复主线程。归属失败时结束仍挂起的进程，不允许未纳管的 Core 先运行。Job 句柄不向子进程继承，开启 KILL_ON_JOB_CLOSE。普通 CreateProcess 派生进程默认属于 Job；关闭最后句柄可终止 Job 中进程，依据 [Microsoft Job Objects 文档](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)。

主动关闭时先尽力停止现有任务 / Core 会话，再终止聆泊所属 Job；守护查询 activeProcesses=0 后发回停止回执。Gateway 异常退出使守护 stdin 收到 EOF，守护也会结束整个 Job。守护本身被结束时由内核关闭其句柄。Core 根进程提前退出时，守护仍清理 Job 内尚存的辅助进程，避免依赖已消失父 PID 的树查询。

清理按 Job 归属进行，不按“codex.exe”“Harness”等程序名称结束全机进程。双启动使用当前 Windows 会话内、基于数据目录的命名 mutex；端口占用直接拒绝，不附着或关闭已有服务。它不提供跨 Windows 登录会话的全局目录锁；Core 数据库自身约束和专用部署仍然必要。

Job 是生命周期管理，并非文件或网络安全沙箱。通过外部服务、WMI/COM 或既有应用间接产生的工作，不一定属于普通派生进程树。不能把本轮结果描述成覆盖任意逃逸方式。已经开始的磁盘写入不会因进程终止而自动回滚；任务仍需独立核验和人工核对。

普通任务完成时仍复用 Core，并不每个任务都结束整个 Job。前一阶段的台账 `runtimeStopped` 仍表示该任务的 Core 会话静止；它不等于执行器进程消亡。只有本轮运行时关闭得到 Job 的零活动进程回执，才属于进程清理证据。

## 启动、故障和恢复行为

1. 校验配置、程序 SHA256、绝对目录、真实目录路径和专用标记；端口必须空闲。SHA256 来源需由部署者核实，不能把任意本机程序的自算哈希当成发布者认证。
2. 在 Job 中启动 Core，仅绑定 IPv4 loopback，使用 webui 身份认证。通过有时限的 `/api/auth/status` 等待就绪，再正常登录。
3. 根据固定配方读取两个助手的 agent_id、执行健康检查，再读取助手目录；两者启用、可参加团队且在线才显示就绪。不会替用户完成交互式登录，也不调用模型任务来伪装健康检查。
4. 约每 5 秒进行有界认证只读查询，发现连接失效则禁用派单并通知任务服务。它不是持续端到端模型可用性评测；助手目录状态也不能保证未来每个模型请求成功。
5. 异常后不自动刷新登录、不自动启动第二个 Core、不重发任务或审批决定。明确点击“检查并启动”只恢复运行服务；旧任务保持中断，按既有流程核对，不自动恢复执行。
6. 停止回执不完整时阻止当前管理器再次启动，显示需核对。任务恢复记录继续保留，不能用“没有新子进程”替代旧任务核对。

手动启动接口快速返回 accepted，让前端继续轮询实际启动进度；避免等待健康检查超过页面原有的 10 秒请求限制。启动请求合并到同一个进行中的 Promise，不重复派生 Core。

## 配置及首次部署

现有 `.local/core-connection.dpapi` 的 version=1 维持外部 Core 连接语义：聆泊不启动或终止外部服务。version=2 才启用本轮管理逻辑。

v2 需要原有的 origin、username、password 和固定 recipe，另有 runtime：

| 字段 | 说明 |
| --- | --- |
| executable、sha256、version | 受信 Core 绝对路径、固定 SHA256 和部署版本；UI 版本是配置值，尚未独立解析二进制版本输出 |
| port | 1024～65535 的空闲本机端口；origin 必须与该 loopback 端口一致 |
| dataDirectory、workDirectory | 预先准备的专用目录，当前拒绝目录链接 |
| encryptionSecret | 该 Core 数据目录使用的稳定加密秘密，必须妥善保留；不能任意更换后宣称原加密供应商数据可恢复 |

数据目录需存在 `lingbo-managed-runtime.json`，内容为 `{"kind":"lingbo-managed-core","version":1}`。标记是部署约定，不能替代权限隔离或用户对专用目录的实际确认。

准备好真实兼容 Core 配置后，由受信本机工具把 JSON 通过 stdin 交给 `node scripts/configure-team-runtime.mjs <聆泊服务数据目录>`。该脚本不建立账户、不改 Core 密码、不安装执行器，也不生成虚假的健康配置。验证后在目标 `.local` 中原子替换 DPAPI 文件；错误时保留原文件。不要把真实 JSON、密码或 encryptionSecret 提交到 Git，或作为命令行参数 / 临时明文文件传递。

本轮没有图形配置向导。正式分发还要装配 Python 守护、Core、适配器和 MCP，并验证版本、许可、首次配置和升级兼容性；不能把本机配置验证等同于已发布的即装即用版本。

## 验证结果

全套自动回归：**211 通过，0 失败，0 跳过**。此前 200 项加本轮 11 项：Windows Job 真实进程测试 4 项、运行管理受控测试 5 项、任务失效保护 1 项、实际 DPAPI 配置导入 1 项。

| 证据类别 | 已验证 |
| --- | --- |
| Windows 真实进程 | 正常停止清理 detached 子进程、根进程提前退出清理子进程、守护死亡后句柄清理、相同 mutex 阻止第二个根进程运行 |
| 受控运行管理 | 合并启动、程序哈希改变不启动、端口占用不接管、成员不可用停止自有运行时、显式重试、连接失效不新建任务 |
| 任务服务夹具 | 运行时失效后清除待审动作、保留未知目录和台账、既有请求只发送一次 |
| Windows 安全存储 | stdin 凭据加密往返、输出不含测试密码、无效替换保持原加密文件 |
| 真实 Core / 执行器健康 | 官方 Core v0.2.2 随 Gateway 自动启动；现有 Codex 和 Harness 健康检查就绪；结束自有 Core 后识别故障，明确请求后以新 PID 重启；Gateway 正常退出码 0，Core 不再监听 |
| 浏览器 | `/teams` 实际显示 managed 运行状态及两个“已就绪”，就绪时“检查并启动”按钮禁用 |
| 真实 Gateway 异常退出 | 强制结束本轮隔离 Gateway；按停止前捕获的 PID 与创建时间核对，自有 6 个进程无残留 |

真实运行检查未派发新模型任务，任务列表为空，没有操作真实用户文件。**真实在途模型任务的强杀 / 重启恢复，本轮未做新的端到端样本**；旧任务不重放主要由既有台账代码和受控测试证明。健康检查成功也不能代替模型任务成功率或长期稳定性。

中途两项进程测试最初在临时目录清理时出现 Windows EPERM；进程行为断言已通过，失败在测试清理。将本轮测试目录删除改为有界重试后通过。不是将产品进程清理错误直接忽略。

证据目录：`artifacts/core-lifecycle-2026-11-29/`（Git 忽略）。`regression.tap` 为全套测试；`result.json` 为自动启动、崩溃识别、显式恢复及正常关闭；`abrupt-before.json` / `abrupt-result.json` 为真实进程归属和异常退出清理。配置、Core 数据库与凭据均不发布。

源码发布检查通过；无 Git 提交、GitHub 推送或日常安装版更新。

## 后续

本轮运行管理能力已可在配置好的源码环境使用。下一步先把兼容运行时配方、首次部署和打包装配整理成可复现交付，再接现有语音派单 / 查询 / 取消与统一完成通知，最后做安装版和在途任务故障验收。旧入口继续保留。
