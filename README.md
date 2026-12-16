<p align="center">
  <img src="docs/media/lingbo-hero.jpg" width="100%" alt="Lingbo — Your Voice. Your Agents. Your Desktop." />
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> &nbsp; · &nbsp;
  <a href="#quick-start">Quick start</a> &nbsp; · &nbsp;
  <a href="#architecture">Architecture</a>
</p>

<p align="center">
  <a href="package.json"><img alt="Source 0.4.5" src="https://img.shields.io/badge/source-0.4.5-7353bf?style=flat" /></a>
  <img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-3969a9?style=flat" />
  <img alt="Voice in Chinese, Japanese and English" src="https://img.shields.io/badge/voice-ZH_%2F_JA_%2F_EN-8065b4?style=flat" />
  <a href="#author-and-license"><img alt="Original code under MIT" src="https://img.shields.io/badge/original_code-MIT-287868?style=flat" /></a>
</p>

**Lingbo is a Windows voice assistant for working with AI agents.** Ask a question or interrupt a reply while Codex and DeepSeek Harness work in the background. Review file changes and open the finished report in one place.

<p align="center">
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/download/showcase-2026-12/Lingbo-Premiere.mp4"><img src="docs/media/film-cover.jpg" width="49%" alt="Download the Lingbo product film, 1 minute 50 seconds" /></a>
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/download/showcase-2026-12/Lingbo-Workbench-ZH.mp4"><img src="docs/media/workbench-cover.jpg" width="49%" alt="Download the narrated workbench demo in Mandarin, 4 minutes 3 seconds" /></a>
</p>

<p align="center">
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/download/showcase-2026-12/Lingbo-Premiere.mp4">Product film</a> ·
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/download/showcase-2026-12/Lingbo-Workbench-ZH.mp4">Narrated demo (ZH)</a> ·
  <a href="https://github.com/liguozheng-ac/Lingbo-Desk/releases/tag/showcase-2026-12">Downloads</a>
</p>

## A report you can check

> Compare these two quotes. Keep the originals intact, include freight and flag missing terms. Add a two-sentence summary in Japanese.

Lingbo added freight and flagged the missing tax terms. The suppliers quoted in different currencies, so the report leaves out a price ranking until an exchange rate is available.

| Quote and lead time | Unit price × quantity + freight | Subtotal |
| --- | ---: | ---: |
| [A · Chinese](docs/examples/quotes/报价A.txt) · 7&nbsp;days | 128 × 12 + 36 | **CNY 1,572** |
| [B · Japanese](docs/examples/quotes/报价B.txt) · 4&nbsp;days | 2,850 × 12 + 600 | **JPY 34,800** |

[Read the generated report](docs/examples/comparison.md) · [Inspect the inputs](docs/examples/quotes) · [See how the workbench tracks a task](docs/agent-control-center.md)

**Source 0.4.5** includes the character library and team Word export shown in the videos. Request both `comparison.md` and `comparison.docx` by name. After approval, the team writes the Markdown and Lingbo renders and reopens the Word file locally. Use a standard job for Word alone. [Changelog](CHANGELOG.md) · [Delivery checks](docs/team-office-p0-validation.md)

<details>
<summary>What the two videos demonstrate</summary>

The film combines staged scenes with task replays. The walkthrough follows a real run with fictional data on a local 0.4.5 build. The workbench received a typed request. Synthetic questions went through the speech interfaces and a test script reviewed and clicked the approval. Waits were edited. This run does not measure microphone latency or overall task success rates.

| Time | What to look for |
| --- | --- |
| 01:24 | Windows process data for Codex and DeepSeek Harness |
| 01:51 | A question in Japanese about freight and lead time while work continues |
| 02:15 | A failed read and write, then a spoken progress check in English |
| 02:29 | The proposed write, approval and successful write and read receipts |
| 03:02 | The same question after verification, followed by the report and file checks |

</details>

## What you can do

- **Talk while work runs.** Speak Chinese, Japanese or English. Interrupt playback without cancelling a background job. The Live2D companion follows the audio level for lip movement.
- **Control document work.** Authorize a folder, ask for a report, pause at a checkpoint, revise the request or cancel. After an interruption, review earlier changes before resuming.
- **Delegate to a team.** With the optional runtime, Codex coordinates and DeepSeek Harness handles assigned work. Follow the run, inspect a write request and retrieve verified files in one workbench.
- **Route text to an agent.** Enable a connected client in the [Agent Center](docs/agent-center.md) or pair two clients for sequential drafting and review. File writes use the separate team approval flow.
- **Manage characters and tasks.** Preview and import trusted Live2D models in the [character library](docs/product-0.4.5.md). Open the task hub to find progress, pending actions and outputs.
- **Choose your setup.** Route chat to DeepSeek or a local Ollama model. Import and version Skills, enable or disable them and save selected memories explicitly. Speech services are configured separately.

## Quick start

You need **Windows x64**, Node.js 24, pnpm 11 and Python 3.12 with the Windows Python launcher. Start with the local service and web workbench.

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

Open [the workbench](http://127.0.0.1:3850). You can start it without credentials. Choose a running Ollama model or configure your own DeepSeek key before asking a model to do work. Speech recognition and synthesis require their own provider settings. Cloud calls may incur charges.

**First task.** Copy [the two sample files](docs/examples/quotes) into a fresh folder and grant access only to that folder. Ask for a new `comparison.md` using the prompt above. Review the proposed action and compare the result with the [reference report](docs/examples/comparison.md).

<details>
<summary>Build the desktop companion</summary>

With the service running, open a second PowerShell window at the repository root. Obtain Cubism Core under the [Live2D SDK terms](https://www.live2d.com/en/sdk/download/web/) and substitute its actual path.

```powershell
pnpm --dir desktop install --frozen-lockfile
pnpm --dir desktop run build:modules
$env:LIVE2D_CORE_PATH = "C:\your-sdk\Core\live2dcubismcore.min.js"
pnpm run prepare:desktop
pnpm run build:desktop
pnpm run dev:desktop
```

The desktop build is separate from the local service. See [Windows setup](docs/setup.md) for native dependencies, model assets and connection settings.

</details>

<details>
<summary>Connect the optional agent team</summary>

The team requires AionCore and separately installed, authenticated Codex and DeepSeek Harness executors. Follow [runtime deployment](docs/team-runtime-deployment.md) and [runtime management](docs/core-runtime-management.md). Use a dedicated folder with only the input files. Declare new output names and examine the pending write in the team panel.

Text delegation uses ACP separately. Presets for Claude Code, Gemini CLI, GitHub Copilot CLI and Qoder CLI have no live account verification in this release. A two-agent review sends the request and draft to the second provider. Check what you can share first.

</details>

## Architecture

![Lingbo desktop, local Node.js gateway, providers, worker and optional agent team](docs/media/runtime.svg)

The desktop manages listening, playback and interruption. The gateway routes requests and owns task state. A separate worker runs the tool loop for individual jobs. File teams use AionCore and adapters for the Agent Client Protocol (ACP).

| Follow the code | Start here |
| --- | --- |
| From speech to a task | [Voice bridge](desktop/bridges/renderer-voice.mjs) → [Gateway](backend/server.mjs) → [Routing](backend/task-routing.mjs) |
| Individual jobs | [Service](backend/work-service.mjs) → [Worker](backend/work-worker.mjs) → [Tools](backend/work-tools.mjs) → [Completion checks](backend/work-finalize.mjs) |
| Team jobs | [Team service](backend/executors/team-task-service.mjs) · [Runtime client](backend/executors/aioncore-client.mjs) · [Approvals](backend/executors/core-approvals.mjs) · [File checks](backend/executors/team-artifacts.mjs) |
| Text delegation | [Adapter catalog](backend/executors/agent-catalog.mjs) · [Agent Center](backend/executors/agent-center.mjs) · [Sequential handoff](backend/executors/agent-chain.mjs) |
| Personal settings | [Model routing](backend/model-router.mjs) · [Skills](backend/personal-skills.mjs) · [Memory](backend/personal-store.mjs) |

**What “verified” means.** For team deliveries, Lingbo checks the original file hashes, nonempty outputs and recorded writes and reads. The user still needs to check the reasoning. Workers and Skill scripts can run with your Windows permissions. Use trusted scripts and limit folder access.

[Backend design](docs/backend-architecture.md) · [Voice tests](docs/voice-desktop-verification.md) · [Recovery tests](docs/long-documents-and-recovery.md) · [Known desktop issues](docs/chat-input-investigation.md) · [Changelog](CHANGELOG.md)

## Roadmap

Priorities include testing interruption after sleep and wake, improving Windows chat responsiveness, and making team setup easier to reproduce on a clean machine. The linked engineering notes are mostly in Chinese and record results for specific builds.

## Author and license

[Guozheng Li](https://github.com/liguozheng-ac) designed the product, workflows and acceptance tests, with Codex assisting implementation and validation. Lingbo integrates existing execution and desktop components.

[MIT](LICENSE) applies to the original code the project can license. Third-party components retain their own terms. Character models, artwork, videos and SDKs are separate from the code license. See [third-party notices](THIRD-PARTY-NOTICES.md).
