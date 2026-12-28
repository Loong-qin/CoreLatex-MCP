# CoreLatex MCP

[CoreLatex Desktop](https://github.com/Loong-qin/CoreLatex-Desktop) 的本机 MCP 插件，供支持 stdio 的智能体在 Windows 10/11 x64 上使用。智能体可以排查编译错误、补齐经核实的 TeX 宏包、修改草稿并反复试编译。完成后，智能体将草稿提交到桌面版的「合并更改」，由你审核并应用。

**配置一次，之后按当前项目工作。** 请使用编辑器顶栏「MCP 插件」中带有「自动跟随」的 Windows 桌面构建。已发布的桌面版 1.4.5 不包含此功能，单独更新插件不能让旧桌面版识别当前项目。

## 让智能体自动安装最新版

把下面整段发给能在 Windows 本机执行命令、修改自己 MCP 设置的智能体。首次安装和以后更新都用同一段话。无需手动下载、编辑配置或提供项目密钥。

```text
请在本机为我正在使用的智能体自动安装或升级 CoreLatex MCP，使用当前 Windows 用户的全局配置。
只从 https://github.com/Loong-qin/CoreLatex-MCP 获取 main 的最新提交。用 git clone --depth 1 --branch main 克隆到新建的临时目录，或从同一官方仓库按提交 SHA 下载并解压。核对来源和安装脚本。
识别当前客户端并只安装到该客户端。Codex 用 codex，Cursor 用 cursor，Claude Desktop 用 claude-desktop。在仓库根目录运行 .\install.ps1 -Client 对应名称。例如在 Codex 中执行 .\install.ps1 -Client codex。使用桌面版自带的 Node.js 或已安装的 Node.js 24+。
请实际执行安装，保留现有 MCP、单项目连接和其他偏好，不要读取或输出项目令牌，不要代我开启项目权限。不要更改系统执行策略，也不要关闭正在使用的应用。
确认安装器返回版本号及工具数，能热重载就重新加载 MCP。汇报版本、提交号和是否需要重新启动客户端。若当前客户端不受支持或权限不足，准确报告阻碍，不要写入其他客户端。
```

安装器会注册 `corelatex_active`，启动已安装的插件，验证 MCP 握手和工具列表。验证不访问稿件。客户端自身的写入许可和重新加载要求仍然适用。自动安装面向 Codex、Cursor 和 Claude Desktop。其他支持 stdio 的客户端可使用下面的手动配置方式。

## 第一次连接

1. 在桌面版打开论文，进入「MCP 插件 → 自动跟随」。选择「只读」或「修复」，点击「开启自动跟随」。自动安装的客户端无需复制配置。授权在重启后保留。
2. 保持桌面版运行，在编辑器选中项目，然后对智能体说“用 CoreLatex 修复当前论文的编译错误，保留数据和排版风格，检查第一页并提交审核。”
3. 到原项目的「合并更改」检查差异和草稿 PDF。作者应用后才会写入原稿。「修复」允许自动安装经核实缺失的宏包并复编。宏包由同一年份的 TeX Live 项目共享，放弃草稿不会卸载宏包。

### 如何确定项目

| 使用场景 | 目标项目 |
| --- | --- |
| 没有点名项目 | 使用开始任务时桌面版正在编辑的项目。切到智能体窗口不会改变选择。 |
| 明确点名 | 在已打开的标签中按完整名称匹配。找不到或遇到重名时停止，选中目标标签后可直接说“当前项目”。 |
| 已开始任务，从 A 切到 B | 原任务的读写、试编译和提案仍属于 A。完成或放弃后发起的新任务才跟随 B。 |
| 位于首页、尚未打开项目或已退出桌面版 | 先进入编辑器。插件不会猜测上次使用的项目。 |
| 只允许操作一篇论文 | 选「仅此项目」，单独生成配置。无论当前标签如何切换，这份配置只连接该项目。 |

### 权限和手动配置

「自动跟随」允许同一 Windows 账户下能读取本机授权文件的客户端访问打开的项目。若需要严格限定范围，请关闭自动跟随，改用「仅此项目」。两类授权分开管理，撤销其中一项不会撤销另一项。重置会断开旧连接，自动安装的客户端下次连接时会读取新授权。要完全停止自动访问，请选「撤销自动跟随」。

使用单项目授权或其他客户端时，在弹窗中复制 MCP 配置，按客户端要求填写 `mcpServers.corelatex` 下的 `command`、`args` 和 `env`。保留多份配置时请使用不同的服务名。**手动配置含私密凭据**，请勿粘贴到聊天、问题报告或代码仓库。外部智能体可能将项目内容、记忆、风格和预览交给它使用的模型服务。只通过 MCP 访问稿件，可以保留桌面端的审核流程。

### 安装位置

插件保存在 `%LOCALAPPDATA%\CoreLatex-MCP\corelatex-mcp.mjs`，自动跟随授权由桌面版维护。安装器不会申请项目权限。修改已有客户端配置时会先在原目录备份，备份可能含其他服务的凭据，请妥善保管。

| 客户端 | 安装命令 | 用户配置 |
| --- | --- | --- |
| Codex | `.\install.ps1 -Client codex` | `%CODEX_HOME%\config.toml`，未设置时为 `%USERPROFILE%\.codex\config.toml` |
| Cursor | `.\install.ps1 -Client cursor` | `%USERPROFILE%\.cursor\mcp.json` |
| Claude Desktop | `.\install.ps1 -Client claude-desktop` | `%APPDATA%\Claude\claude_desktop_config.json` |

如果本机无法执行 PowerShell 脚本，可在仓库根目录使用已安装的 Node.js 24+ 执行 `node install.mjs --client codex`，按上表替换客户端名称。此入口只执行安装。卸载时从客户端移除 `corelatex_active`。若所有客户端都不再使用该插件，可撤销自动跟随并移除插件文件。

## 工具

| 阶段 | 工具与行为 |
| --- | --- |
| 开始 | `connect_task` 传入 `intent`（`read` 或 `repair`）和 `goal`，仅在用户点名时提供 `projectName`。核对返回的 `project.name` 和 `scope`。同一连接一次处理一个任务。 |
| 了解项目 | `get_task_context`、`list_files`、`read_file`、`inspect_runtime_resources` 读取项目、稿件版本和编译环境。 |
| 编译与预览 | `compile_and_preview` 返回诊断。指定 `pages`（如 `1,3-4`）可看指定页，`dpi` 范围为 50–150。 |
| 修复依赖 | `search_tex_packages` 按缺失文件名查包。桌面端校验 `install_tex_packages` 提交的包名，安装后自动复编。 |
| 修改草稿 | `edit_draft` 使用 `read_file` 返回的 `version` 精确替换一处原文。新建文件用 `version="new"` 和 `search=""`。修改后再次编译。 |
| 结束与查询 | `finish_task` 结束任务并将验证通过的草稿提交审核。`task_status` 查询最近任务或指定 `taskId` 的状态。`discard_task` 仅丢弃当前未提交的草稿。 |

列出工具时无需连接桌面版。首次调用 `connect_task` 才通过本机 Windows 命名管道双向验证并连接。连接中断后，未提交的草稿不会保留。重新选中原项目并调用 `connect_task`，再将原任务的 `taskId` 传给 `task_status` 查询已提交的提案。插件不会自动重放中断的写入请求。

## 源码与测试

[插件源码](https://github.com/Loong-qin/CoreLatex-MCP) 只有一个运行入口 [corelatex-mcp.mjs](./corelatex-mcp.mjs)，使用 Node.js 24 或更高版本的内置模块。要调试本地源码，可将客户端配置的 `command` 指向 Node.js，`args` 仅放此文件的绝对路径，保留桌面版生成的环境变量 `CORELATEX_MCP_TOKEN`。不要将凭据作为命令行参数传入。

在仓库根目录运行 `node --test`。测试使用模拟管道和独立的 stdio 子进程，无需真实项目或凭据。

插件只通过 [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) 交换 JSON-RPC 消息，兼容 [initialize 握手](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) 和 [server/discover](https://modelcontextprotocol.io/specification/2026-07-28/server/discover)。插件不监听网络端口。下载宏包由桌面版处理。

采用 [MIT 许可证](./LICENSE)。
