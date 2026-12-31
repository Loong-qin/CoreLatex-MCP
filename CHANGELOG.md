# CoreLatex MCP 版本更新说明

## v0.6.0（2026-12-31）

### 用 /corelatex 发起任务

在外部智能体中试试 `/corelatex 试编译当前论文，检查前两页，只报告问题。` 只输入指令时，智能体会先询问任务。也可以直接用自然语言说“用 CoreLatex”并描述要求。

| 客户端 | 调用方式 |
| --- | --- |
| Codex 桌面端 | 输入 `/`，选择 `corelatex` 技能。 |
| Codex CLI / IDE | 输入 `$corelatex`，或从 `/skills` 选择。 |
| Cursor、Claude Code | 输入 `/corelatex` 并附上任务。 |
| Claude Desktop 及其他 MCP 客户端 | 支持提示菜单时选择 `corelatex`，也可直接用自然语言。 |

### 在桌面版跟踪任务，长对话后继续改稿

配合 [CoreLatex Desktop 1.6.0](https://github.com/Loong-qin/CoreLatex-Desktop/releases/tag/v1.6.0) 使用。

- 在「MCP 插件 → 任务」查看进度、回答问题或停止单项任务。可从「最近任务」打开待审文件，编译预览待审修改，再逐条决定是否保留。
- 对话压缩后，智能体可用 `get_task_context` 找回当前任务的目标、权限、规则和暂存文件数，按需分页读取作者答复、风格、项目记忆和技能。任务仍指向原项目。断开连接后无法恢复未提交的草稿。
- 刷新时发现约束变化，或收到作者答复时，插件会阻止按旧要求排队的修改，提示智能体重新核对后再继续。

### 安装与兼容性

升级前先结束进行中的任务。可将[自动安装提示词](https://github.com/Loong-qin/CoreLatex-MCP#让智能体自动安装最新版)发给本机智能体，也可下载 [v0.6.0 源码 ZIP](https://github.com/Loong-qin/CoreLatex-MCP/archive/refs/tags/v0.6.0.zip) 并解压。在源码目录运行 `.\install.ps1 -Client codex` 或 `node install.mjs --client codex`（Node.js 24+）。其他客户端请按[安装说明](https://github.com/Loong-qin/CoreLatex-MCP/blob/v0.6.0/README.md#安装位置)替换客户端名称。完成后重新加载 MCP 服务。

使用「仅此项目」内置插件时，随桌面版升级即可。Codex、Cursor 和 Claude Code 可用 `-CommandOnly` 或 `--command-only` 只补装指令，保留原服务版本和连接配置。

本版仍提供 37 个工具，已有授权范围不变。新版 MCP 服务发现和列表响应已补齐 `ttlMs`、`cacheScope`，修复部分客户端无法加载工具的问题。完整安装会验证新旧协议、工具清单和 `corelatex` 提示。旧版桌面连接仍可不带参数查询上下文。
