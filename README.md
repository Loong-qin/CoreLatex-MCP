# CoreLatex MCP

[CoreLatex Desktop](https://github.com/Loong-qin/CoreLatex-Desktop) 的本机 MCP 插件，供支持 stdio 的智能体在 Windows 10/11 x64 上使用。智能体可以排查编译错误、补齐经核实的 TeX 宏包、修改草稿并反复试编译。完成后，智能体将草稿提交到桌面版的「合并更改」，由你审核并应用。

**桌面版 1.4.4 尚未提供此功能。** 请使用编辑器顶栏包含「MCP 插件」的桌面构建。插件随桌面版提供，普通用户无需另装 Node.js 或下载本仓库。

## 连接项目

1. 在桌面版打开目标项目，点击顶栏的「MCP 插件」。选择「只读」可查看项目和试编译。选择「修复」还可修改草稿、安装已核实的缺包。
2. 点击「授权并生成配置」，在关闭弹窗前点击「复制 MCP 配置」。把配置添加到同一台电脑上可信智能体的 MCP 设置中。如果客户端要求分项填写，使用 `mcpServers.corelatex` 下的 `command`、`args` 和 `env`。
3. 保持桌面版运行，让客户端重新加载配置。若已选择「修复」，可以直接对智能体说“用 CoreLatex 修复这个项目的编译错误，补齐缺包，检查第一页排版，编译通过后提交审核。”
4. 回到「合并更改」检查差异。草稿经你应用后才会写入项目。已安装的宏包由同一年份的 TeX Live 项目共享，放弃草稿不会卸载它们。

每份配置只授权一个项目，重启桌面版后授权仍然有效。**配置含私密凭据**，请勿粘贴到聊天、问题报告或代码仓库。智能体可以把读取的项目内容和预览发送给其模型服务，请先确认客户端的数据处理方式。丢失配置可在原弹窗选择「重置配置」，旧配置会随即失效。停止使用时选择「撤销授权」。

## 工具

| 阶段 | 工具与行为 |
| --- | --- |
| 开始 | `connect_task` 传入 `intent`（`read` 或 `repair`）和 `goal`。同一连接一次处理一个任务。 |
| 了解项目 | `get_task_context`、`list_files`、`read_file`、`inspect_runtime_resources` 读取项目、稿件版本和编译环境。 |
| 编译与预览 | `compile_and_preview` 返回诊断。指定 `pages`（如 `1,3-4`）可看指定页，`dpi` 范围为 50–150。 |
| 修复依赖 | `search_tex_packages` 按缺失文件名查包。桌面端校验 `install_tex_packages` 提交的包名，安装后自动复编。 |
| 修改草稿 | `edit_draft` 使用 `read_file` 返回的 `version` 精确替换一处原文。新建文件用 `version="new"` 和 `search=""`。修改后再次编译。 |
| 结束与查询 | `finish_task` 结束任务并将验证通过的草稿提交审核。`task_status` 查询最近任务或指定 `taskId` 的状态。`discard_task` 仅丢弃当前未提交的草稿。 |

列出工具时无需连接桌面版。首次调用 `connect_task` 才通过本机 Windows 命名管道双向验证并连接。连接中断后，未提交的草稿不会保留。先重新调用 `connect_task`，再将原任务的 `taskId` 传给 `task_status` 查询已提交的提案。插件不会自动重放中断的写入请求。

## 源码与测试

[插件源码](https://github.com/Loong-qin/CoreLatex-MCP) 只有一个运行入口 [corelatex-mcp.mjs](./corelatex-mcp.mjs)，使用 Node.js 24 或更高版本的内置模块。要调试本地源码，可将客户端配置的 `command` 指向 Node.js，`args` 仅放此文件的绝对路径，保留桌面版生成的环境变量 `CORELATEX_MCP_TOKEN`。不要将凭据作为命令行参数传入。

在仓库根目录运行 `node --test`。测试使用模拟管道和独立的 stdio 子进程，无需真实项目或凭据。

插件只通过 [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) 交换 JSON-RPC 消息，兼容 [initialize 握手](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) 和 [server/discover](https://modelcontextprotocol.io/specification/2026-07-28/server/discover)。插件不监听网络端口。下载宏包由桌面版处理。

采用 [MIT 许可证](./LICENSE)。
