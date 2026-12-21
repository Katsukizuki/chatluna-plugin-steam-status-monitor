# Steam 状态监控 · ChatLuna v2 · 0.4.0-rc.13

本次预发布仅分发 ChatLuna v2 插件，支持按群监控玩家状态、游戏开始和结束通知、昨日排行、个人游戏库、查价、成就和游玩统计。请先在隔离实例使用模拟机器人。真实平台的权限、退群和回执需要部署方单独验收。

项目由 [Maoer 的 AstrBot 插件](https://github.com/Maoer233/astrbot_plugin_steam_status_monitor) 4.15.0 迁移而来，保留 [MIT 许可](LICENSE)。[来源与素材说明](NOTICE.md) · [接口对照](docs/compatibility.md) · [升级与回退](MIGRATION.md) · [旧数据迁移](docs/migration-cli.md)

## 获取 ChatLuna 版

使用 Node.js ≥24、ESM、Cordis 4 和 ChatLuna v2 宿主提供的 `model`、`database`、`koishi`、`satori` 服务。`koishi` 在这里指宿主的命令服务，无需另装本项目的 Koishi 插件。工具、WebUI 和凭据编辑各自需要相应宿主服务。已在 ChatLuna 2.0.0-alpha.0 的隔离镜像中验证命令、工具与 WebUI 接口。真实消息平台和完整部署流程仍待验收。

1. 在本仓库 Releases 中查找 `v0.4.0-rc.13`。如该版本已公开，从同一版本的 Assets 下载 `chatluna-steam-status-monitor-0.4.0-rc.13.tgz` 和 `SHA256SUMS`。如尚未提供附件，可按下节从源码构建。
2. 在下载目录运行 `Get-FileHash -Algorithm SHA256 -LiteralPath .\chatluna-steam-status-monitor-0.4.0-rc.13.tgz | Format-List Path,Hash`，核对文件名与摘要是否和校验单及发布说明一致。有差异请停止安装。
3. 按 [ChatLuna 安装与配置](packages/chatluna/README.md) 在独立测试应用中安装。手工解包不会安装依赖，请核对插件实际解析的 `fflate ^0.8.2`、`socks ^2.8.11` 和 `undici ^7.30.5`。部分宿主镜像预装的版本偏旧，应在隔离的插件工程补齐，避免覆盖宿主共用依赖。首次加载前显式设置 `deliveryMode: "observe"` 并隔离外部网络。

源码工作区保留 [Koishi 适配器](packages/koishi/README.md) 用于开发和兼容性回归。本次不分发其安装包或专用常驻 ZIP。`mountLive` 仅供二次集成，需调用方显式提供实例、核验函数、私有 API 凭据、机器人路由与授权玩家。不要在同一实例同时加载它和常规 `apply`。

## 从源码构建

使用 Node.js 24、npm 10 和系统 tar。Windows PowerShell 可用 `npm.cmd`。在工作区根目录执行以下命令。

```sh
npm ci
npm run check:public
npm run verify
npm run test:package
npm run test:ui
```

- `verify` 包括类型检查、构建和 Node 测试。`test:package` 生成两个安装包与仅针对本轮的 `dist/SHA256SUMS`，然后在两个临时工程使用默认 peer 解析安装测试宿主。依赖安装可能使用 npm 网络。若只需生成包，执行 `npm run pack:local`。
- `test:ui` 使用本机 Chrome 或 Edge，可指定 `CHROME_PATH`，输出到忽略目录 `.temp/previews/`。`check:public` 校验相对文件链接、版本、许可和部分可疑路径。提交前仍应核对实际文件及历史。
- 兼容性对照可选，运行 `npm run audit:astrbot -- "<本机 AstrBot 4.15.0 源码目录>"`。常规构建与运行无需上游源码。测试服务使用模拟数据。独立采样器和真实宿主运行可能联网。
- 本地回归用的 `dist/SHA256SUMS` 包含两个宿主。用 `Get-FileHash -Algorithm SHA256 .\dist\*.tgz` 逐件核对，试用时只取 ChatLuna 包。公开附件的 `SHA256SUMS` 仅记录 ChatLuna 包。不要上传整份本地构建目录、双包清单或迁移数据。

## 第一次运行

1. 为 ChatLuna 测试实例配置独立数据库，固定 `instanceId`、`timeZone`。先用 `deliveryMode: "observe"`，不填 Steam Key，保持字体下载关闭。**常规入口省略模式会使用 live。** 管理员可以操作整个实例。彼此不信任的群应分开机器人、实例与数据库。
2. 在模拟群用 `/steam help`、`/steam config`、`/steam addid 12345678`、`/steam list` 验证权限、好友码转换和无 Key 提示。成员应无法新增玩家。命令前缀由宿主决定。演示号仅用于离线测试，连接外部服务前移除所有演示记录，使用经授权的测试账号。
3. 需要轮询时，在宿主私有配置填写 `steam_api_key`。只使用可信服务地址。首次采样建立静默基线。常规新路由默认开启监控，已关闭的群添加玩家不会再次开启。用 `steam on` 显式恢复。受管后台新增群默认关闭监控、成就和排行，添加玩家后需另行启用。
4. `observe` 会写库、采样并回复查询，已配置的外部服务仍可被访问。自动通知受抑制，执行日会被记录，不补发昨日榜。它不会清空所有旧队列。停用整个服务需在宿主卸载实例。
5. 小范围试点时使用 `pilot`，将所有核验过的主群、联动群完整路由键写入 `pilotTargets`。全局榜还需所有目标都在试点中。核对接收群、身份、回执与重启后再决定是否启用 `live`。普通适配器按已存路由选择机器人，未提供 OneBot 在线成员核验。
6. 管理页为 `/steam-monitor`。非 default 实例需切换并刷新。只允许有效的 3 级管理员。指令管理员也是 3 级，成员至少 1 级。ChatLuna 管理命令另查消息 ID 和可选 `admins` 名单。

## 常用操作

| 用途 | 指令与限制 |
|---|---|
| 本群状态 | `steam list`、`steam rank 昨日`、`steamwho @用户`、`在干嘛 @用户`。点查需本群订阅和已核验绑定，文本与结构化提及使用相同范围 |
| 本人资料 | 管理员在群内 `steam addid <玩家ID> @用户 [昵称]` 核验同一身份。本人用私聊 `steam mygames [关键词]`。群内查询结果群内可见。`steam openbox <ID>` 只返回公开字段 |
| 查价和游戏 | `steam game 730`、`steam price 游戏名`、`steam px 游戏名`。候选编号 1–6 限本人、原会话，180 秒内有效。切换服务后请重查 |
| 管理与通知 | `steam on`、`steam off`、`steam achievement_on`、`steam achievement_off`、`steam style glass`。`off` 不会取消普通入口的独立昨日榜，停榜另用 `steam rank_on del` |
| 排行 | `steam rank_on test` 只在当前会话预览。常规 `steam rank_on all` 改变整个实例的排行共享，恢复分群用 `steam rank_on`。受管模式须通过后台确认共享范围 |
| 删除和重置 | `steam rs` 清理活动局、通知和库快照并停监控。`steam clear_allids` 另清群和名单，保留绑定、备注、历史。`steam clear_groupids <频道ID>` 以预览为准，60 秒内确认。常规主群清理连同联动，受管模式可由联动接管，最后订阅移除时会清绑定和备注 |

更多指令见 [兼容清单](docs/compatibility.md)。敏感配置、实例名、管理员和时区不能通过聊天修改。普通设置有数据库覆盖值。每日汇总保留最近 366 个统计日，精确会话保留含当日在内的 90 个统计日，按实例时区 04:00 清理。时段图按自然日分桶，窗口边缘可能只有部分数据。

图像依赖可选渲染器和中文字体。默认不下载字体。禁用文字后若图片失败不会强制补发文字。QQ 菜单默认关闭，需专用应用授权、唯一匹配的官方机器人及必要的真实 OpenID，仅经模拟验证。

## 二次集成边界

`createTrial` 只在内存中按需采样，不发送消息。`mountPilot` 只响应指定单群的 help、config、list、rank。`mountLive` 需调用 `start()`，并在卸载时等待 `dispose()`。首次空库会初始化指定主群及其监控、成就和排行，务必在调用前完成授权。群核验应核实当前登录身份、平台、机器人及当前群成员关系，失败返回空结果。`manageGroups: true` 支持管理员审批的多群管理，仍限制跨群操作和 QQ 菜单。`scripts/p13-native.mjs` 仅为设置事务适配示例，缺少宿主集成时无法独立部署。
