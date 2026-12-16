# 第三方组件与素材

项目使用 Electron、Chromium、Node.js、Vue、Python 及各自依赖。
依赖组件的版权和许可文件随组件或依赖包保留。

后台外部执行器连接层使用 `@agentclientprotocol/sdk` 2.12.0（Apache-2.0），相关依赖版本与完整性记录在 `backend/pnpm-lock.yaml`。其版权和许可文件保留在所安装依赖包中；不适用项目原创代码的 MIT 重新授权。

团队连接还使用 `@agentclientprotocol/codex-acp` 2.12.1（Apache-2.0）及 `@modelcontextprotocol/sdk` 1.32.2（MIT），版权与许可保留在依赖包内。Codex 适配器要求显式指定已安装的 Codex；本项目通过锁文件覆盖排除其备用 `@openai/codex` 依赖，不复制登录数据或自动安装 Codex。

可选团队运行时包含 iOfficeAI/AionCore v0.2.2 官方 Windows x64 二进制，适用 Apache-2.0。固定发行来源和校验值见 `resources/team-core-release.json`，完整许可见 `resources/licenses/AionCore-LICENSE.txt`；打包时随组件保留。静态团队工具说明与 JSON schema 来自该版本的公开 capabilities 接口，并在 `backend/executors/core-adapter/team-tools.json` 标明来源。DeepSeek Harness 仍由使用者独立安装与配置，不随本包复制其应用或账号资料。

`desktop/packages/support-*` 是本地收录的支持模块，包含随包实现和类型声明。
相关主项目声明按用户提供的权利人授权处理；独立第三方许可未因此改变。
这不表示这些组件全部由本项目原创。

字体、图标和模型应按对应使用条款处理。Cubism Core、第三方角色模型和本机运行时没有纳入源码提交，用户需要自行取得并接受相关条款。

根目录的 [MIT 许可证](LICENSE) 适用于聆泊原创且由项目权利人有权授权的代码。引入的第三方代码及组件继续适用相应的许可证和版权声明。

`docs/media/lingbo-original-live2d.png` 为项目展示用预览图，复用需另行取得授权。

`desktop/packages/stage-ui/src/assets/live2d/models/lingbo-original-b.zip` 及同名预览目录为聆泊原创角色 B 的运行与展示素材，不包含 Cubism Core 或 SDK。它们不随代码的 MIT 许可证授权，外部复用需另行取得授权。

## Agent logos

The six brand SVGs in backend/agent-icons are from [Lobe Icons](https://github.com/lobehub/lobe-icons), @lobehub/icons-static-svg 1.107.0, copyright (c) 2023 LobeHub. See [MIT license](backend/agent-icons/LICENSE.txt). Brand names and marks belong to their respective owners. Their inclusion does not imply endorsement.
