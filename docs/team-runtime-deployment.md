# 团队运行时：部署、打包与独立验收

日期：2026-11-29。范围：Codex + DeepSeek Harness，Windows x64。日常安装版未更新，未接语音派单，未接 WorkBuddy。

## 本轮完成的内容

此前 Core 中注册的执行器引用隔离探针脚本，不能用于可复现的产品部署。本轮把兼容转换、作用域 Team MCP、执行器启动和 Harness 配方整理到正式源码，补上空目录部署、后端依赖装配、可选 Core 打包和候选包验证。

现在可以从一份干净的 Core 数据目录部署，不再复制旧探针数据库或团队历史。首次部署由受信本机命令完成；还没有图形安装向导，也没有把 Codex / Harness 本体及其登录数据一起分发。

## 正式模块与调用链

```mermaid
flowchart TD
  P[打包脚本] --> B[锁定的后端依赖]
  P --> R[已校验 Core 与许可]
  P --> S[正式适配器与进程守护]
  D[本机首次部署入口] --> E[加密执行器路径配置]
  D --> C[全新 Core 账户及数据目录]
  D --> A[注册两个 Agent 和 Assistant]
  D --> H[健康检查并加密保存连接配置]
  G[聆泊 Gateway] --> M[现有 CoreRuntime 管理器]
  M --> C
  C --> W[正式 ACP 包装器]
  W --> X[已安装 Codex]
  W --> Y[已安装 Harness]
  W --> T[限定六项工具的 Team MCP]
```

| 源码 | 职责 |
| --- | --- |
| `backend/executors/core-adapter/agent-wrapper.mjs` | 从私有 DPAPI 文件读取明确的执行器路径，裁剪子进程环境，连接真实 ACP；不引用 artifacts 或探针脚本 |
| `core-adapter/compat-transport.mjs` | 保留工具许可往返；将 Harness 的 session/load 转成实际支持的 session/resume；失败不偷偷创建新上下文 |
| `core-adapter/runtime-team.mjs` | 只允许带端口的 loopback Core；使用自身会话作用域身份；拒绝重定向，有界响应，不自动重试动作 |
| `core-adapter/team-mcp.mjs`、`team-tools.json` | 标准 MCP stdio 服务；只暴露六个团队通信与任务板工具；schema 标明固定版本来源 |
| `core-adapter/dsh-team.patch.yml` | 固定 ACP / DeepSeek 模型配方，关闭本轮未使用的 Shell、Web、插件发现、遥测及内部子 Agent 调度 |
| `backend/deploy-team-runtime.mjs` | 受信本机 JSON stdin 入口，不打印凭据和上游原始错误 |
| `backend/executors/core-deployment.mjs` | 一次性创建专用数据目录、随机本地管理员秘密、注册执行器、健康检查、加密保存配置并清理部署进程 |
| `scripts/team-runtime-payload.mjs` | 核对 Core 程序固定 SHA256，复制程序、完整许可和来源清单；拒绝覆盖已有输出 |
| `scripts/package-payload.mjs` | 新增 backend 冻结锁文件安装、发布文件哈希和可选 Core 载荷 |
| `scripts/verify-package.mjs` | 包内真实协议模块导入、版本、锁文件、Core 哈希、源码哈希、Python 和私有文件检查 |

## 依赖和版本

- Core v0.2.2，源码提交 `47e66d0d151123e973b3fd1e77afcb5671b3f8c5`。程序 SHA256 `67eb02774bab3855b759ec9756c2e540cd17b64b850407fa4b8bad07fd8a0892`。发行来源和 ZIP 校验保留在 `resources/team-core-release.json`；来自[官方发行版本](https://github.com/iOfficeAI/AionCore/releases/tag/v0.2.2)。
- `@agentclientprotocol/codex-acp` 2.12.1、ACP SDK 2.12.0、MCP SDK 1.32.2；固定版本与完整性在 `backend/pnpm-lock.yaml`，许可随依赖保留。Codex ACP 的实际职责是启动 Codex App Server 并转换协议，见[维护仓库](https://github.com/agentclientprotocol/codex-acp)。
- `backend/pnpm-workspace.yaml` 明确排除适配器的备用 `@openai/codex` 依赖；包装器始终要求已安装 Codex 的准确路径，没有捆绑 CLI 回退。不需要额外下载一份与桌面登录环境不同的 Codex。
- Harness 使用本机已验证的 Desktop/CLI 0.2.2-rc.5，借助其 Electron Node 入口启动 ACP。其 app.asar 内部 CLI 布局是兼容约束；这不是承诺任意未来 Harness 版本都支持该路径。
- 本轮包内 Node 为 v24.22.1，Python 依赖继续使用既有 Windows 3.12 wheel 锁。后端新依赖从冻结锁文件重新装配；已有 engine / speech / Python 使用先前的缓存并进行相应清单核验，不声称做了所有依赖的全新联网构建。

## 首次部署方式

前提是已安装并登录可用的 Codex，已安装兼容 Harness，且聆泊自己的本机服务配置已经安全保存 DeepSeek 凭据。本轮不会替用户开通第三方账户、下载模型、导入其它账户的登录数据或重置已有 Core 的密码。

使用候选包的 `resources/node-runtime/node.exe` 运行 `resources/service/backend/deploy-team-runtime.mjs`，通过 stdin 提供以下结构：

```json
{
  "resources": "<本包 resources 绝对路径>",
  "workspace": "<聆泊专用服务数据目录绝对路径>",
  "codex": {
    "executable": "<已安装 Codex 可执行文件绝对路径>"
  },
  "harness": {
    "executable": "<已安装 DeepSeek Harness 可执行文件绝对路径>"
  },
  "leaderModel": "gpt-6.1-sol",
  "workerModel": "[\"deepseek-official\",\"deepseek-flash\"]"
}
```

只有网络环境需要时才增加 `codex.proxy`；当前只接受本机 loopback HTTP 代理，不从宿主环境任意继承代理。上面的 JSON 不需要 API Key。所选 workspace 的 `.local/services.dpapi` 须由聆泊服务配置入口事先准备；不能把别人的 DPAPI 文件当成可移植凭据。

部署会在 `.local` 下生成：

| 文件或目录 | 用途 |
| --- | --- |
| `managed-core/` | 全新、专用的 Core 数据库和运行标记 |
| `core-work/` | Core 默认工作目录；任务仍使用用户单独授权的具体目录 |
| `core-executors.dpapi` | 执行器路径、可选本机代理；不含 Core 管理员密码 |
| `core-connection.dpapi` | 随机 Core 管理员凭据、稳定加密秘密、配方及 managed 运行参数 |
| `core-agents/harness/` | 独立 Harness 会话目录，不借用日常 Harness 历史 |
| `core-deployment.json` | 有界部署阶段记录，不含秘密 |

管理员密码通过子进程私有 stdin 完成初始化，Core 加密秘密仅经显式环境提供；不写入命令行或明文临时配置。部署结束时终止本次所属 Job。正常重开 Gateway 后，由此前实现的 CoreRuntime 自动启动并检查两个执行器。

该入口只处理首次部署。发现已有连接配置、执行器配置、Core 数据目录或部署记录就拒绝自动替换。注册请求结果未知会保留中断记录并停止；不会因重新点一下而重复建账户、注册 Agent 或重发任务。当前没有对部分部署失败的一键修复或旧 Core 迁移；应先核对记录，再决定恢复或使用新的专用目录。

## 打包方式

继续使用现有 Windows 打包入口 `scripts/package-desktop.mjs`，提供原有 Node / Python / Electron / 输出目录等明确输入。需要随包提供 Core 时，额外设置 `LINGBO_CORE_RUNTIME` 为固定官方版本解压后的 `aioncore.exe` 绝对路径；校验不匹配会停止，未设置则不捆绑 Core。

后端依赖按 `--frozen-lockfile --prod --ignore-scripts --node-linker=hoisted --no-optional` 装配。包内包含 Core、正式适配器、标准协议依赖、Python 守护和许可证；不包含 Codex / Harness 本体、服务密钥、Core 数据库、工作权限或任务历史。

包里的注册信息使用实际资源路径；便携目录移动、执行器安装路径变化或关键版本更新后，不能假定旧注册路径仍有效。重定位已有部署和自动升级迁移仍需单独实现，本轮仅验证了在最终候选路径进行首次部署。

## 验收结果

| 项目 | 结果与证明范围 |
| --- | --- |
| 全套自动回归 | **220 通过、0 失败、0 跳过**；此前 211 项加正式转换层 6 项、MCP stdio / 作用域 1 项、Core 载荷 1 项、注册请求不重发 1 项 |
| 空目录部署 | 新建 Core 数据库、随机本地账户、两个自定义 Agent / Assistant；未复制旧探针数据库 |
| 真实团队任务 | 使用正式包装器和新 MCP 完成 Codex 委派、Harness 读取两份合成报价、单次新建审批、写入及完整读回；任务板与独立文件检查通过 |
| 原件与交付 | 两份输入哈希未变；`report.md` 2,422 bytes，SHA256 `95724943e6c8b9f6128a37f25fcaabcee2e4f2608f08db31db64ce0ff7c0255d`；保留来源、税费未知、币种不折算等说明 |
| 最终候选冷启动 | 使用最终 win-unpacked 里的 Node、Python、Core、后端和新配置，从另一个空目录再次部署；两执行器就绪，退出码 0。该检查未再派发第二个模型文件任务 |
| 包内检查 | 19,854 个文件、1,646,788,106 bytes；源码与依赖清单、原生模块及 Python 锁核验通过；无符号链接、禁止的私有配置或已知凭据格式命中 |
| NSIS 候选 | 构建成功，安装器 443,280,475 bytes；未执行安装器、未覆盖日常客户端 |
| 安装器内容 | 内嵌应用归档解压 / CRC 检查返回 Everything is Ok；提取 Core、守护、包装器、后端锁文件与候选逐一比较，哈希一致 |
| 清理 | 部署和 Gateway 结束后无本轮 Core 进程，正常关闭返回 0；进程组的异常清理机制沿用上一阶段的真实验证 |

这些结果不构成任意业务任务成功率、完整安全审计或长期稳定性指标。220 项多数为自动化 / 受控协议检查，只有上述一个文件任务使用真实模型。此报告也不等于完整安装 UI、升级回退、全新 Windows 机器、角色语音或代码签名验收。

本轮实际组装使用已有桌面 0.3.8 构建产物，因为没有修改 Vue / Electron 角色代码；新增工作台 HTML 和后端均来自当前源码。候选沿用 0.3.8 版本号，仅保存在隔离目录，没有发布同版本升级。

### 中途问题

1. 最初安装适配器时触发其备用 Codex 平台包下载，且中断安装留下不一致的本地依赖元数据。补上“只使用显式已安装 Codex”的依赖覆盖，保留中断记录和旧依赖目录后，在干净目录按冻结锁重装通过。没有靠删除锁文件放弃依赖固定。
2. 新包验证脚本最初误用了旧式 `ClientSideConnection` 导出名。已改为实际 SDK 2.12.0 的 `client` / `ndJsonStream`，在包内真实执行导入后通过。这是验证脚本错误，不是本轮真实 Agent 链路失败。
3. electron-builder 完成后会清理临时 `.nsis.7z`。归档验证改为直接读取最终安装器内嵌的应用归档。工具同时报告“归档结束后还有数据”的 SFX 包装尾部提示；没有将它描述为零警告，也没有运行安装器来绕过该提示。

证据在 Git 忽略目录 `artifacts/team-deployment-2026-11-29/`：`regression.tap`、`smoke-result.json`、`candidate-cold.json`、`package/package-verification.json`、`archive-verification.log`、`installer-extraction-verification.json`、`build-package.log`。私有配置与会话目录不上传。

## 下一阶段

可以开始接现有语音入口的团队派单、查询、取消及统一完成通知。实际覆盖写入仍走具体动作审批。图形首次配置、已有部署重定位、安装升级回退和在途任务异常恢复的真实模型测试继续保留为后续验收项，不能因候选包已生成就视为全部完成。
