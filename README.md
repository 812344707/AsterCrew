# AsterCrew · AI 星图

**一张图看清项目、分支和 Bot。** 蓝色标出正在工作的节点，绿色提醒你查看已完成的对话。按 **⌥F2** 就能继续处理下一条。

A workspace map for [Orca](https://orca.dev) on macOS. Group projects, worktrees, bots and chats on a draggable canvas, then jump straight to a finished conversation. Simplified Chinese interface. No API key or additional service required.

![AsterCrew 展示三组项目分支与两组 Bot，全部为虚构数据](assets/cover.png)

[中文使用指南](docs/guide.zh-CN.md) · [权限和数据](#权限和数据) · [MIT License](LICENSE)

## 安装

需要 macOS 和 Orca 1.4.321 或更高版本。可在 Orca 插件管理里从 GitHub 安装 `812344707/AsterCrew@v0.13.0`，也可以使用 Orca CLI。

```sh
orca plugin install 812344707/AsterCrew@v0.13.0
```

请核对发布者 **812344707**、仓库、版本、代码执行方式及下方访问范围。命令行首次提示 `approval_required` 时，阅读授权清单后自行决定是否按 Orca 给出的指令确认。无需单独安装 npm 包。

想先看界面，可以下载[带版本标签的源码](https://github.com/812344707/AsterCrew/archive/refs/tags/v0.13.0.zip)，解压后在浏览器打开 `ui/index.html`。离线预览使用虚构数据，无法操作真实工作区。本文中的截图也都使用虚构数据。

## 第一次打开

1. 在 Orca 打开一个本机工作区，点右侧栏的**三节点图标**。在「总览」切换「所有」「项目」「Bot」，按 **F** 查看全图。
2. 拖动一张卡片覆盖另一张，看到「松手成组」后松开。点铅笔取名，点标题折叠，拖标题移动整组。把成员拖出框可移除它。右键空白处可添加文字、方框或流程箭头。
3. 到「工作区 → ＋标记」选择要跟进的工作区或 Bot。切换「精简」只看直接标记的条目。新加入时不会把历史完成记录全部标成未读。
4. 点工作区或 Bot 切到对应位置。用 **⌥F2** 连续查看已完成的未读对话，**⌥F1** 或 **⇧⌘M** 回到星图。功能键默认调亮度时可同时按住 fn。底栏也有这两个操作。

| 想做什么 | 在哪里操作 |
| --- | --- |
| 看谁在工作、谁刚完成 | 「工作区」按蓝色「工作中」或绿色「已完成未读」筛选。同一工作区可以同时拥有两种状态 |
| 查看对话归属和待处理事项 | 「运行状态」查看项目协作图与最近更新，「团队地图」查看从属关系和对话分支 |
| 从一个节点开新分支 | 右键本机 Git 项目或工作区，选新建工作区。提交表单会**实际创建 Git 分支和工作区** |
| 把地图放到第二块屏幕 | 在本机工作区根目录新建或打开 [blank.aimap](blank.aimap)，选中地图标签页，再用 Orca 的「窗口 → 将标签页移至新窗口」 |

![深色工作区列表，蓝色工作中与绿色已完成未读提示均用文字标明，数据为虚构](assets/desk.png)

## 权限和数据

AsterCrew 是独立的社区插件，以 `trusted-worker` 在本机用户权限下运行。Orca 的能力声明不构成操作系统沙箱。请仅安装你信任的版本。

| 权限 | 用途 |
| --- | --- |
| `workspace:read` | 核对本机项目、工作区、分支、终端与状态 |
| `agent:read` | 根据助手状态变化刷新地图 |
| `workspace:write` | 打开选定的工作区、聊天、终端或地图，恢复侧栏，以及在你提交创建表单后新建工作区 |
| `storage:own` | 在本机保存布局、分组、标签、手写标注、书签、提醒和看板设置 |

- 插件使用本机 Orca CLI 获取清单和执行跳转。接口可能随附最近的请求与回复片段，采集时会丢弃这些字段。插件不会请求完整聊天记录、调用模型、发送消息或把地图上传到外部服务。
- 输入频次由系统 `sqlite3` 只读汇总本机送达记录的元数据。精确跳转依赖 macOS 版 Orca 自带的标签页接口。内部接口或数据库结构变化可能导致部分功能不可用。若无法确认目标，插件会保留未读提醒。
- 标题、待办、手写标注和组名可能涉及隐私。分享屏幕前请核对当前显示内容。地图入口文件不保存聊天、位置或书签。不同插件标识的本地数据相互独立，建议只启用一份以免快捷键冲突。

## 开发与验证

在仓库根目录运行以下命令。测试使用虚构数据和模拟宿主，不在真实项目上创建工作区。

```sh
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
orca plugin inspect . --json
```

界面在 `ui/`，数据收集、权限相关操作和测试在 `src/`。详见[使用指南和实现说明](docs/guide.zh-CN.md)。

## License

[MIT](LICENSE) © 2026 812344707
