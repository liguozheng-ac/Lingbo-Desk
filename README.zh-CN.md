<p align="center">
  <img src="docs/media/lingbo-hero.jpg" width="100%" alt="Lingbo — Your Voice. Your Agents. Your Desktop." />
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> &nbsp; · &nbsp;
  <a href="#快速开始">快速开始</a> &nbsp; · &nbsp;
  <a href="#技术架构">技术架构</a>
</p>

<p align="center">
  <a href="package.json"><img alt="Source 0.4.5" src="https://img.shields.io/badge/source-0.4.5-7353bf?style=flat" /></a>
  <img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-3969a9?style=flat" />
  <img alt="Voice in Chinese, Japanese and English" src="https://img.shields.io/badge/voice-ZH_%2F_JA_%2F_EN-8065b4?style=flat" />
  <a href="#作者与许可"><img alt="Original code under MIT" src="https://img.shields.io/badge/original_code-MIT-287868?style=flat" /></a>
</p>

**Lingbo 是一款能边聊边工作的 Windows 桌面语音助手。** Codex 和 DeepSeek Harness 在后台整理资料时，你可以继续提问、打断播报或查询进度。在工作台审阅写入申请，完成后直接打开报告。

<p align="center">
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/download/showcase-2026-12/Lingbo-Premiere.mp4"><img src="docs/media/film-cover.jpg" width="49%" alt="下载产品宣传片，1 分 50 秒" /></a>
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/download/showcase-2026-12/Lingbo-Workbench-ZH.mp4"><img src="docs/media/workbench-cover.jpg" width="49%" alt="下载实机演示，中文解说，4 分 03 秒" /></a>
</p>

<p align="center">
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/download/showcase-2026-12/Lingbo-Premiere.mp4">产品宣传片</a> ·
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/download/showcase-2026-12/Lingbo-Workbench-ZH.mp4">中文实机演示</a> ·
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/tag/showcase-2026-12">视频下载页</a>
</p>

## 一份可以核对的报告

> 对比这两份报价，保留原件，计入运费，列出待确认条款。再写两句日文摘要。

两家供应商使用不同币种。团队分别计算含运费的小计，把税费列为待确认项。没有汇率，报告就不判断哪家更便宜。无需安装 Lingbo，打开原始报价就能复核。

| 报价和交期 | 单价 × 数量 + 运费 | 小计 |
| --- | ---: | ---: |
| [中文](docs/examples/quotes/报价A.txt) · 7&nbsp;天 | 128 × 12 + 36 | **1,572&nbsp;元** |
| [日文](docs/examples/quotes/报价B.txt) · 4&nbsp;天 | 2,850 × 12 + 600 | **34,800&nbsp;日元** |

[查看实际生成的报告](docs/examples/comparison.md) · [打开示例目录](docs/examples/quotes) · [了解工作台如何跟踪任务](docs/agent-control-center.md)

**0.4.5 源码**　视频里的角色中心和团队 Word 导出已包含在源码中。明确指定同名的 `comparison.md` 与 `comparison.docx`，审阅并批准后，团队写入 Markdown，Lingbo 在本机生成并重新打开 Word 文件。只需 Word 时，请使用普通工作任务。[版本记录](CHANGELOG.md) · [交付核验](docs/team-office-p0-validation.md)

<details>
<summary>两部视频分别展示了什么</summary>

宣传片包含场景演绎与任务回放。实机演示使用 0.4.5 本地构建和虚构资料，记录了一次真实团队任务。工作台通过文字派单，合成语音问题经过实际语音接口，测试脚本核对申请后点击批准。部分等待过程经过剪辑。这次演示没有测量真人麦克风延迟或任务成功率。

| 时间 | 画面内容 |
| --- | --- |
| 01:24 | 在 Windows 进程采样中查看 Codex 与 DeepSeek Harness |
| 01:51 | 后台任务继续执行，用日语询问运费和交期 |
| 02:15 | 读取、写入产物各失败一次，随后用英语查询进度 |
| 02:29 | 审阅写入申请，批准后查看写入与回读成功记录 |
| 03:02 | 再次用英语询问进度，然后打开报告并核验文件 |

</details>

## 核心功能

- **边聊边工作**　支持中文、日语、英语。打断播报时，后台任务可以继续执行。Live2D 角色根据音量变化同步嘴型。
- **控制文档任务**　授权指定目录后发起工作。可在检查点暂停、修改要求或取消。中断后，先核对已经发生的操作，再决定是否恢复。
- **交给团队处理**　接入可选运行时后，Codex 负责协调，DeepSeek Harness 执行分配的工作。在同一工作台查看派发记录、审阅写入申请、获取已核验的文件。
- **指定智能体**　在[智能体中心](docs/agent-center.md)启用已连接的客户端，单独派发文字任务或由两名成员依次起草、复核。文件写入仍走独立的文件团队审批流程。
- **管理角色和任务**　在[角色中心](docs/product-0.4.5.md)预览和导入可信的 Live2D 模型，在任务中心查看进度、审批入口和交付文件。
- **配置个人助手**　可选 DeepSeek 云端接口或本机 Ollama 模型。支持导入和启停 Skills、管理技能版本，以及明确指定需要记住的内容。语音服务单独配置。

## 快速开始

准备 **Windows x64**、Node.js 24、pnpm 11，以及带 Windows Python 启动器的 Python 3.12。先启动本机服务和网页工作台。

```powershell
git clone https://github.com/liguozheng-ac/Lingbo-Desk.git
cd Lingbo-Desk
pnpm --dir backend install --frozen-lockfile
pnpm --dir engine install --frozen-lockfile
pnpm --dir speech install --frozen-lockfile
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:VOICE_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
pnpm start
```

打开[本机工作台](http://127.0.0.1:3850)。启动服务无需密钥。执行模型任务前，选择已运行的 Ollama 模型或配置自己的 DeepSeek 密钥。语音识别和合成需要各自的服务配置。调用云端服务可能产生费用。

**试做第一份报告**　将[两份示例报价](docs/examples/quotes)复制到一个新文件夹，只授权这个目录。用上面的指令，指定新建 `comparison.md`。审阅操作后，将结果与[参考报告](docs/examples/comparison.md)对照。

<details>
<summary>构建桌面角色</summary>

保持本机服务运行，在仓库根目录另开一个 PowerShell 窗口。自行阅读 [Live2D SDK 条款](https://www.live2d.com/en/sdk/download/web/)并获取 Cubism Core，将下方路径改为实际位置。

```powershell
pnpm --dir desktop install --frozen-lockfile
pnpm --dir desktop run build:modules
$env:LIVE2D_CORE_PATH = "C:\your-sdk\Core\live2dcubismcore.min.js"
pnpm run prepare:desktop
pnpm run build:desktop
pnpm run dev:desktop
```

桌面端需要独立构建。原生依赖、角色素材和连接配置详见 [Windows 环境与启动](docs/setup.md)。

</details>

<details>
<summary>接入可选的 Agent 团队</summary>

团队需要 AionCore，并要求分别安装和登录 Codex 与 DeepSeek Harness。参阅[运行时部署](docs/team-runtime-deployment.md)与[运行时管理](docs/core-runtime-management.md)。使用只存放本次输入文件的独立目录，声明尚未被占用的输出文件名，在团队面板审阅写入申请。

文字派单单独使用 ACP。Claude Code、Gemini CLI、GitHub Copilot CLI 和 Qoder CLI 提供接入预设，本次没有验证这四个客户端的真实账号。双人复核会将需求和初稿传给第二个服务，请先确认资料可以共享。

</details>

## 技术架构

![Lingbo 桌面端、本机网关、模型与语音服务、工作进程和可选团队](docs/media/runtime.zh-CN.svg)

桌面端负责收音、播放和打断。本机网关分发请求并维护任务状态。普通任务由独立工作进程执行工具调用循环，文件团队通过 AionCore 与 Agent Client Protocol（ACP）适配器协作。

| 调用路径 | 源码入口 |
| --- | --- |
| 从语音到任务 | [语音桥接](desktop/bridges/renderer-voice.mjs) → [网关](backend/server.mjs) → [任务路由](backend/task-routing.mjs) |
| 普通任务 | [任务服务](backend/work-service.mjs) → [工作进程](backend/work-worker.mjs) → [工具执行](backend/work-tools.mjs) → [完成检查](backend/work-finalize.mjs) |
| 团队任务 | [团队服务](backend/executors/team-task-service.mjs) · [运行时客户端](backend/executors/aioncore-client.mjs) · [审批](backend/executors/core-approvals.mjs) · [文件核验](backend/executors/team-artifacts.mjs) |
| 文字派单 | [适配器目录](backend/executors/agent-catalog.mjs) · [智能体中心](backend/executors/agent-center.mjs) · [顺序交接](backend/executors/agent-chain.mjs) |
| 个人配置 | [模型路由](backend/model-router.mjs) · [技能](backend/personal-skills.mjs) · [记忆](backend/personal-store.mjs) |

**“已核验”代表什么**　团队交付时，Lingbo 会检查原件哈希、产物是否非空，以及写入和读取记录。文件里的业务判断仍需要用户复核。工作进程和技能脚本可以使用当前 Windows 用户的权限，请限制授权目录并只运行可信脚本。

[后端设计](docs/backend-architecture.md) · [语音测试](docs/voice-desktop-verification.md) · [恢复测试](docs/long-documents-and-recovery.md) · [桌面端已知问题](docs/chat-input-investigation.md) · [更新记录](CHANGELOG.md)

## 后续计划

优先验证电脑唤醒后的语音打断、改善 Windows 聊天窗口响应速度，并简化全新电脑上的团队配置。各项工程记录对应特定版本和测试环境。

## 作者与许可

[Guozheng Li](https://github.com/liguozheng-ac) 负责产品设计、交互流程和验收设计，Codex 辅助实现与验证。项目集成了已有的执行引擎和桌面组件。

[MIT](LICENSE) 适用于项目有权授权的原创代码。第三方组件保留各自许可。角色模型、美术素材、视频及 SDK 另有使用条款，详见[第三方声明](THIRD-PARTY-NOTICES.md)。
