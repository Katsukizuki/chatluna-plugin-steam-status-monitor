# Steam 状态监控 · ChatLuna v2

[![npm 最新版本](https://img.shields.io/npm/v/chatluna-plugin-steam-status-monitor/latest?logo=npm)](https://www.npmjs.com/package/chatluna-plugin-steam-status-monitor)
[![GitHub 正式发布](https://img.shields.io/github/v/release/Katsukizuki/chatluna-plugin-steam-status-monitor?label=GitHub%20Release&logo=github)](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/releases/latest)

在群里发送 `/steam list` 查看谁正在玩游戏，发送 `/steam rank 7` 查看近七天的游玩时长，或用 `/steam price 深海迷航` 查询现价、历史低价和地区价差。管理员可以为每个群单独开启游戏、成就和入库提醒。

**正式版 [v0.4.0-rc.16.2](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/releases/tag/v0.4.0-rc.16.2)** 最低要求为 ChatLuna 2.0.0-alpha.5 和 Cordis 4.0.0-rc.16。首次出图默认从华为下载 HarmonyOS Sans SC，安装包不再内置字体。版本号保留 `rc.16.2` 后缀，npm 的 `latest` 和 `rc` 均指向此版。

> **启用前请阅读字体许可。** 图片使用 HarmonyOS Sans SC（Copyright 2021 Huawei Device Co., Ltd.）。首次出图默认从华为下载约 52.2 MB。下载、复制或使用即表示接受[华为官方字体包](https://developer.huawei.com/consumer/cn/design/resource-V1/)中简体中文目录的 `LICENSE.txt`。不同意请在启用前设 `font_download_enabled: false`，并避免使用或导入该字体。关闭下载不会禁用已有字体。详见[图片字体](#图片字体)。

[快速上手](#快速上手) · [指令列表](#指令列表) · [配置项说明](#配置项说明) · [管理页](#webui-管理页) · [常见问题](#常见问题) · [版本说明](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/docs/release-rc.16.2.md) · [升级与回退](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/MIGRATION.md)

> **从旧版升级前，请核对各群的推送开关和账号绑定。** 旧的观察模式和试点名单不再限制投递。已开启监控的群会按原订阅接收推送。部分旧绑定会自动生效，详情见[升级指南](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/MIGRATION.md)。

## 功能特性

| 功能 | 用法与效果 |
| --- | --- |
| 群监控与提醒 | `/steam on` 开启本群推送，`/steam off` 暂停。主群与联动群独立控制，同一玩家共用轮询，每批最多查询 100 个账号。可设置上线、下线、开局、结束和静默时段。 |
| 玩家状态 | `/steam list` 和 `/steam alllist` 默认出图，追加 `text` 查看文字。顶栏优先使用发起者的 Steam 头像，无法获取时尝试 QQ 头像。 |
| 游戏排行 | `/steam rank` 默认显示今日排行，支持昨日、近七天和自定义天数。可订阅昨日榜，在管理页查看甘特图和热力图。 |
| 商店与查价 | `/steam game 264710` 查看游戏详情。查价支持游戏名和商店链接，出现多个候选时可在 180 秒内回复编号，`/steam px` 取首项。接入 IsThereAnyDeal（ITAD）后可查史低折扣和第三方报价，跨区对比支持人民币参考价。 |
| 身份绑定与游戏库 | 管理员在后台保存绑定后立即生效。`/steam mygames` 可查看个人游戏库、最近入库或按名称检索。支持 ChatLuna 私聊工具查询、成就和新入库推送。 |
| 指令与图片 | `/steam help` 按用途分组，只显示有权使用的指令。`game` 和 `rank` 成功出图时只发图片。通知可选图片、文字或图文，卡片支持毛玻璃和经典主题，内置备用渲染器，字体按需下载。 |

## 快速上手

### 1. 安装插件

请使用 Node.js 24 或更高版本，宿主版本须满足 ChatLuna `^2.0.0-alpha.5` 和 Cordis `^4.0.0-rc.16`。宿主需提供 `model`、`database`、`koishi` 和 `satori` 服务。`koishi` 是宿主的命令服务，无需另装 Koishi 版插件。

#### 通过 npm 安装已发布版本

在 ChatLuna 应用根目录执行以下命令。第一条安装 [npm 最新版](https://www.npmjs.com/package/chatluna-plugin-steam-status-monitor)，默认使用 `latest` 标签。第二条查看实际安装的版本。

```sh
npm install chatluna-plugin-steam-status-monitor
npm ls chatluna-plugin-steam-status-monitor --depth=0
```

若要与 GitHub 正式版附件保持相同版本，改用以下命令固定安装 rc.16.2。

```sh
npm install --save-exact chatluna-plugin-steam-status-monitor@0.4.0-rc.16.2
```

如果宿主使用 Yarn，请沿用项目的包管理器和锁文件。Docker 部署时，将依赖写入镜像构建所用的项目清单，并持久化配置、数据库和插件数据目录，避免重建容器后丢失依赖或数据。

#### 从 GitHub 安装

从 [v0.4.0-rc.16.2 正式发布页](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/releases/tag/v0.4.0-rc.16.2) 下载 [ChatLuna 安装包](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/releases/download/v0.4.0-rc.16.2/chatluna-plugin-steam-status-monitor-0.4.0-rc.16.2.tgz) 和 [SHA256SUMS](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/releases/download/v0.4.0-rc.16.2/SHA256SUMS)。把两个文件放在同一目录，使用 `sha256sum -c SHA256SUMS` 校验，或在 PowerShell 中执行以下命令并对照清单。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\chatluna-plugin-steam-status-monitor-0.4.0-rc.16.2.tgz
Get-Content -LiteralPath .\SHA256SUMS
```

确认文件名和 SHA-256 与发布页一致后，将 `.tgz` 放到 ChatLuna 应用根目录并执行以下命令。该清单只适用于 GitHub 的 rc.16.2 附件。

```sh
npm install ./chatluna-plugin-steam-status-monitor-0.4.0-rc.16.2.tgz
```

#### 配置并加载插件

1. 在 ChatLuna 插件管理页添加 `chatluna-plugin-steam-status-monitor`。从外部补丁升级时，先备份数据库与配置，停用旧入口并等待卸载，再将原条目改为 npm 包名。保留原实例 ID、时区、凭据引用和群开关，无需重新导入数据库。
2. 要监控玩家，在插件设置中填写 [Steam Web API Key](https://steamcommunity.com/dev/apikey)。[IsThereAnyDeal](https://isthereanydeal.com/apps/) 用于史低与第三方报价，[SteamGridDB](https://www.steamgriddb.com/profile/preferences/api) 用于补充封面，两者均为可选服务。
3. 启用插件，用 `/steam help` 检查指令，用 `/steam config` 确认本群状态。正常安装会自动引入渲染依赖，首次出图默认在后台下载 HarmonyOS Sans SC。无可用中文字体时查询先返回文字。

同一实例只启用一个入口。使用代码注册时，在已具备上述服务的 `ctx` 上调用以下代码，并跳过管理页的重复注册。

```js
import * as steam from 'chatluna-plugin-steam-status-monitor'

ctx.plugin(steam, {
  instanceId: 'default',
  timeZone: 'Asia/Shanghai',
})
```

### 2. 检查指令和权限

ChatLuna 的角色昵称和 Koishi 的指令昵称分别配置。要同时支持斜杠、无前缀和昵称调用，请在宿主 **Koishi 条目** 的 `config` 下合并以下设置，保留已有的前缀与昵称。

```yaml
prefix: ['/', '']
nickname: ['机器人昵称']
```

将占位昵称替换为机器人的实际名称。先发 `/steam help`，收到 Steam 指令列表后再试昵称调用。若消息进入角色对话，检查 Koishi 条目的前缀和昵称是否已生效。

成员需要至少 1 级权限。管理员需要至少 3 级权限和有效消息 ID，配置了 `admins` 时还须在名单内。

| 检查项 | 发送指令 | 预期结果 |
| --- | --- | --- |
| 指令与权限 | `/steam help`、`/steam config` | 查看自己可用的指令和本群监控状态 |
| 商店图片 | `/steam game 264710` | 开启图片且渲染成功时，只收到《深海迷航》详情图 |
| 查价与选项 | `/steam price 深海迷航` | 有多个候选时按编号选择。出图后，已确认 AppID 的结果会附带商店链接 |

### 3. 添加获授权的玩家

确认已在宿主私有配置中填写 `steam_api_key`，且宿主能访问 Steam Web API。在目标群发送 `/steam addid <玩家ID>`。下面几种格式任选一种，尖括号内的内容请换成实际值。

| 输入类型 | 指令格式 |
| --- | --- |
| SteamID64 | `/steam addid <17位数字>` |
| 数字好友码 | `/steam addid <好友码>`，支持 1 至 4294967295 |
| 个人资料链接 | `/steam addid https://steamcommunity.com/profiles/<SteamID64>` |
| 自定义资料链接 | `/steam addid https://steamcommunity.com/id/<自定义名称>`，需联网解析 |
| 数字短链 | `/steam addid https://s.team/p/<SteamID64>` |

管理员可在「群与玩家」或「身份绑定」里将平台账号直接绑定到 SteamID64，保存后该账号即可查询玩家的游戏库。单个添加和批量导入时填写账号也会立即生效。请先核对平台、机器人和用户 ID。也可以在群里发送 `/steam addid <玩家ID> @用户 [昵称]`。从聊天客户端选择群成员，确保适配器传入真实的 @ 提及。只写备注不会建立绑定。

新群只添加玩家时默认不推送。用 `/steam list` 查看图片名单，用 `/steam list text` 查看文字。名单查询独立于自动通知的图片开关，缺少渲染器或字体时会回退到文字。

`/steam list` 和 `/steam alllist` 顶栏优先显示发起者绑定的 Steam 头像。未绑定、没有自定义头像或加载失败时尝试使用发起者的 QQ 头像，两者都不可用时显示默认头像。

### 4. 开启本群推送

1. 管理员在目标群发送 `/steam on`，再用 `/steam config` 确认本群监控已启用。管理员也可以在管理页的「推送」中切换已核验群的开关。
2. 首次成功采样只建立基线，之后游戏开始或结束时按通知开关和静默时段推送。主群与联动群分别开启，多个群订阅同一玩家时共用一次轮询。
3. `/steam off` 暂停本群所有自动推送，包括昨日榜，保留名单和排行订阅。再次开启后不会补发暂停期间的通知。如需取消排行订阅，请使用 `/steam rank_on del`。

先在测试群核对接收对象、发图权限、发送回执、退群和重启后的行为。常规入口按已保存的路由选择机器人，不会在线核验 OneBot 群成员关系。

## 指令列表

常规入口提供 11 条成员指令和 29 条管理员指令。`<参数>` 必填，`[参数]` 可选。下表使用默认权限，实际可用指令以 `/steam help` 为准。管理员可以管理整个实例，彼此独立的群建议分开使用机器人、插件实例和数据库。

### 成员查询

| 指令 | 用途 |
| --- | --- |
| `/steam help`、`/steam config` | 查看可用指令、监控开关和配置摘要，不显示密钥 |
| `/steam list [text]` | 查看本群主监控和联动玩家的状态，追加 `text` 只看文字 |
| `/steamwho @用户`、`/在干嘛 @用户` | 即时查询一名已绑定且本群已订阅的玩家 |
| `/steam openbox <玩家ID>` | 查看 Steam 公开资料 |
| `/steam mygames [关键词]` | 查询本人绑定的游戏库。无关键词时显示总数和最近入库，有关键词时按名称检索 |
| `/steam rank [范围] [text]` | 查看本群时长排行，默认今日。出图成功只发图片，追加 `text` 只看文字。范围可用 `昨日`、`7`、`week` 或 `month`，数字最多取 365 天 |
| `/steam game <AppID>` | 查看商店详情，例如 `/steam game 730`。出图成功只发图片 |
| `/steam price <游戏名或商店链接>` | 最多列出 6 个候选。请在 180 秒内由本人在原会话回复编号，例如发送 `2` 或 `/steam price 2` 选择第 2 项 |
| `/steam px <游戏名或商店链接>` | 直接查询首个匹配结果，例如 `/steam px Portal 2` |

**个人游戏库建议在私聊中查询。** 在群内使用 `/steam mygames` 时，群成员也能看到回复。ChatLuna 工具 `steam_owned_games` 仅在能确认单一发送者身份的私聊中查询本人游戏库，需要 `tools`、`permissions` 服务和 `tool:steam_owned_games` 权限。

### 查价与地区对比

发送 `/steam price 幻兽帕鲁`。多个结果时只发文字候选。本人在 180 秒内向同一机器人、同一会话发送 `1`，或在 QQ 引用候选列表并回复 `@机器人 1`、`@机器人 /steam price 1`。请用客户端的提及功能。选中后该列表失效。单个结果直接出价，`/steam px` 始终取首项。

- **图片与链接**。开启 `notify_send_image` 后，查价成功会发送一张卡片。确认 Steam AppID 后，卡片下方另起一行显示商店链接。关闭图片或渲染失败时，仍会返回完整文字报价和已知链接。自动通知的 `notify_send_text` 不影响这一回退。
- **商店资料与折扣**。启用 ITAD 后，插件仅为缺少 AppID 的选中项补查映射。Steam 商店资料或映射不可用时，仍可查看 ITAD 报价。第三方折扣使用对应商家的报价。
- **史低折扣**。Steam 史低优先显示 ITAD 提供的有效正折扣。折扣缺失或为 0 时，先按当时的原价计算。若无法算出正折扣，只有史低与现价相同才沿用当前折扣，否则按同区、同币种的 Steam 现行原价估算。缺少可用依据时只显示史低金额。例如，史低为 ¥24.99、当时原价也是 ¥24.99、现行原价为 ¥149 时，卡片显示 `-83%`，表示史低比现行原价低约 83%。
- **人民币参考价**。例如将 `price_region` 设为 `CN`、`price_compare_regions` 设为 `HK`。卡片对比区将现价和可用原价折成人民币，价差百分比以较低价为基准。低价为零时只显示金额。文字保留各区原币报价。
- **汇率缓存**。常规入口启用对比后从 Frankfurter（`api.frankfurter.dev`）获取参考汇率。成功后缓存 6 小时，刷新失败继续使用上次成功值，15 分钟后可重试。持久化 `data/steam-status-monitor/<instanceId>/exchange-rates.json` 可在重启后复用。没有可用汇率时保留原币，不计算跨币种价差。

### 管理员指令

#### 名单与联动

请在对应群聊内操作。一个玩家只有一个主群。例如，先在 A 群添加玩家，再到 B 群发送 `/steam push_group <玩家ID>`，两群就能共用同一份状态。主群停止监控后，联动群也收不到该玩家的动态。

| 指令 | 用途 |
| --- | --- |
| `/steam addid <玩家ID> [@用户] [备注]` | 新增主监控，已在其他群监控的玩家会建立联动。批量添加可用中英文逗号分隔，逗号前后不加空格，最多 100 项。绑定时只能指定一名玩家和一名用户 |
| `/steam delid <玩家ID> [频道ID]` | 删除订阅。移除主监控时，已有联动群可接管。删除最后一条订阅会清除绑定、备注和游戏库快照 |
| `/steam push_group <玩家ID>`、`/steam delpush_group <玩家ID> [频道ID]` | 将当前群加入联动，或移除指定联动，省略频道 ID 时操作本群 |
| `/steam on`、`/steam off` | 开启或暂停本群监控和推送，重启后保留。最后一个监控群关闭时清除该玩家尚未结算的游戏记录 |
| `/steam alllist [text]`、`/steam allrank [范围] [text]` | 跨群去重查看玩家状态或游玩时长 |

#### 排行、成就与游戏库

| 指令 | 用途 |
| --- | --- |
| `/steam rank_on` | 订阅本群昨日榜。常规入口还会把整个实例切回分群排行 |
| `/steam rank_on all` | 订阅本群并把整个实例切到全局排行，所有订阅群都能看到跨群结果 |
| `/steam rank_on list`、`/steam rank_on test` | 查看排行范围和订阅群数，或仅在当前会话预览昨日榜 |
| `/steam rank_on del [频道ID]` | 取消指定群的昨日榜，省略频道 ID 时取消本群 |
| `/steam achievement_on`、`/steam achievement_off` | 开关本群成就播报，同时受全局 `enable_achievement_poll` 控制 |
| `/steam achievement_blacklist` | 查看成就查询黑名单。追加 `list text [页码]` 可按每页 20 条查看文字版 |
| `/steam syncgames` | 静默同步本群已开启的主监控玩家游戏库。追加 `now` 可按当前设置播报新增游戏，追加 `retry` 可恢复本群允许重试的冻结入库消息 |

成就黑名单也可用 `/steam achbl`、`/steam achievement_bl`、`/steam abl` 或 `/steam ABL`。追加 `add <AppID>`、`del <AppID>` 可增删条目，`names` 补全缺失名称，`verify` 复核历史记录，`del all` 需要二次确认。

#### 设置与维护

| 指令 | 用途 |
| --- | --- |
| `/steam set <配置项> <值>` | 修改实例的普通设置，例如 `/steam set notify_quiet_hours 23,8` |
| `/steam bl <AppID列表>` | 加入游戏黑名单并切换全局过滤模式。兼容 `/steam BL`。用 `list` 查看，`del <AppID列表>` 移除 |
| `/steam style [主题]` | 查看或切换全局主题，例如 `/steam style classic` |
| `/steam fonts` | 查看受管字体状态。追加 `download` 下载鸿蒙字体，`import` 导入官方 ZIP，`clean` 清理受管字体 |
| `/steam清除缓存` | 清理头像和封面等图片缓存，保留业务数据。指令中间没有空格 |
| `/steam qq菜单同步`、`/steam qq菜单状态`、`/steam qq菜单删除` | 创建或更新、查询、删除受管的 [QQ 官方指令面板](#qq-官方指令面板) |

<details>
<summary>卡片预览指令（管理员）</summary>

管理员可用 `/steam help 预览` 查看测试指令。预览可单独指定主题，不改变全局设置。上下线卡片使用 `glass` 主题。

| 指令 | 可选参数 |
| --- | --- |
| `/steam test_presence_render <玩家ID> [状态] [分钟]` | `online` 或 `offline`，默认上线、120 分钟 |
| `/steam test_game_start_render <玩家ID> <AppID> [主题]` | `glass` 或 `classic` |
| `/steam test_game_end_render <玩家ID> <AppID> [分钟] [结束时间] [提示] [主题]` | 例如 `60 21:30 测试 glass` |
| `/steam test_achievement_render <玩家ID> <AppID> [数量] [主题]` | 默认展示 3 项成就 |
| `/steam test_owned_render <玩家ID> <AppID> [模式] [主题]` | `plain`、`detailed` 或 `compact` |

</details>

<details>
<summary>重置和清理指令（管理员，操作前请核对影响范围）</summary>

先阅读机器人返回的预览，在原会话中按提示于 60 秒内附上确认码。以下操作都保留历史记录。

| 指令 | 影响范围 |
| --- | --- |
| `/steam rs` | 停用整个实例的监控，清除活动局、通知和游戏库快照，保留群及玩家名单 |
| `/steam clear_groupids <频道ID>` | 常规入口清除目标群及其主监控玩家的全部联动。受管模式可由联动群接管，移除最后一条订阅时清除绑定和备注 |
| `/steam clear_allids` | 清空全实例的群、名单、联动、排行订阅、活动局、通知和游戏库快照，保留绑定和备注 |

</details>

## 默认轮询间隔

`fixed_poll_interval` 为 `0` 时启用智能轮询。下表从上往下匹配，间隔由 `smart_poll_intervals` 的六个值依次决定。

| 玩家状态 | 默认间隔 |
| --- | ---: |
| 正在游戏 | 1 分钟 |
| 在线但未游戏，或离线不超过 12 分钟 | 3 分钟 |
| 离线超过 12 分钟，至 3 小时 | 5 分钟 |
| 离线超过 3 小时，至 24 小时 | 10 分钟 |
| 离线超过 24 小时，至 48 小时 | 20 分钟 |
| 离线超过 48 小时，或缺少上次离线时间 | 30 分钟 |

例如，`/steam set fixed_poll_interval 300` 将实例切换到固定 5 分钟轮询，`/steam set fixed_poll_interval 0` 恢复智能轮询。固定间隔的单位是秒，调度按分钟对齐，填 `30` 也不会每 30 秒查询一次。请求超时、限流和离线确认都可能影响实际通知时间。

## 配置项说明

### 宿主设置

密钥、服务地址、实例、时区、管理员由宿主管理，不能通过 `/steam set` 修改。密钥请保存在宿主私有配置中，避免出现在群聊、截图和仓库里。

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `instanceId` | `default` | 区分实例，用 1–48 位字母、数字、下划线或连字符。首次启动后保持稳定 |
| `timeZone` | `Asia/Shanghai` | 决定静默时段、统计日和每日推送时间 |
| `admins` | `[]` | 可选的指令管理员名单，每项格式为 `platform:selfId:userId`。仍需满足宿主等级要求 |
| `steam_api_key` | 空 | 状态轮询、成就、游戏库和自定义资料链接解析需要 [Steam Web API Key](https://steamcommunity.com/dev/apikey) |
| `sgdb_api_key` | 空 | 可选的 [SteamGridDB Key](https://www.steamgriddb.com/profile/preferences/api)，用于获取封面 |
| `itad_api_key` | 空 | 可在 [ITAD 应用页](https://isthereanydeal.com/apps/) 申请。留空时使用 Steam 商店 |
| `price_translation_model` | 空 | 填 ChatLuna `ai` 服务已注册的完整模型地址，如 `provider:model-name`。留空关闭中文标题翻译 |

### 监控与通知

普通设置可在管理页或通过 `/steam set` 修改，作用于整个实例。数据库里的设置优先于宿主配置。在管理页点击「恢复」可移除对应的覆盖值。

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `fixed_poll_interval` | `0` | 固定间隔，0–86400 秒。0 使用智能轮询 |
| `smart_poll_intervals` | `1,3,5,10,20,30` | 按游戏中、在线或离线 12 分钟内、3 小时内、24 小时内、48 小时内、更久的顺序填写，每项 1–1440 分钟 |
| `retry_times`、`detailed_poll_log` | `3`、`true` | Steam API 重试次数（0–5）和详细轮询日志开关。游戏库请求单独处理 |
| `max_group_size` | `20` | 每群主监控人数上限，范围 1–5000 |
| `game_filter_mode`、`game_filter_ids` | `全部游戏`、空 | 可选 `全部游戏`、`白名单`、`黑名单`。AppID 用逗号分隔，空列表不拦截 |
| `enable_game_start_notify`、`enable_game_end_notify` | 均为 `true` | 分别控制开局和结束提醒，关闭提醒仍记录时长 |
| `enable_network_fluctuation_notify` | `true` | 同一游戏在退出确认期内恢复时发送文字提示 |
| `enable_user_online_notify`、`enable_user_offline_notify` | 均为 `false` | 分别控制上线和下线提醒。下线须等待 180 秒后再次确认 |
| `enable_achievement_poll`、`max_achievement_notifications` | `true`、`5` | 全局成就轮询开关及每次最多展示的成就数（1–40） |
| `notify_send_image`、`notify_send_text` | 均为 `true` | 控制自动通知的图片与文字。禁用文字后，图片失败时不会补发文字 |
| `notify_quiet_hours` | `0,0` | 两个整点相同表示关闭。`23,8` 表示 23:00 至次日 08:00 前静默，继续记录数据，跳过的播报不补发 |
| `rank_push_hour`、`rank_push_minute` | `8`、`30` | 已订阅的群默认每天 08:30 收到昨日榜，无排行数据时跳过 |

<details>
<summary>游戏库与新入库播报</summary>

首次同步只记录已有游戏。此后即使关闭入库播报，只要还有已核验的群开启监控，插件仍会同步对应的玩家。要启用播报，发送 `/steam set enable_owned_games_notify true`。

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enable_owned_games_notify` | `false` | 控制新增游戏播报及其重试 |
| `owned_games_poll_interval` | `1800` | 同步间隔，600–604800 秒 |
| `owned_games_include_free` | `true` | 包含玩过的免费游戏。变更后静默重建游戏库基线 |
| `owned_games_daily_budget` | `3000` | 每个统计日的游戏库请求预算，04:00 重置 |
| `owned_games_ignore_appids` | 空 | 不播报的 AppID，用逗号分隔 |
| `owned_games_grace_days` | `7` | 游戏移出后，在指定天数内重新出现不重复播报 |
| `owned_games_notify_style` | `auto` | 自动选择样式，也可用 `detailed` 逐款展示或 `compact` 合并展示 |
| `owned_games_auto_compact_threshold` | `3` | 自动模式下，单轮新增达到此数就合并展示 |
| `owned_games_max_per_notify` | `5` | 详细模式单轮最多生成的卡片数，超出部分仅在允许文字时列出 |
| `owned_games_compact_page_size`、`owned_games_compact_max_pages` | `8`、`3` | 合并模式每页游戏数及单轮页数上限 |
| `owned_games_compact_cover_concurrency` | `4` | 合并模式的封面并发数，范围 1–8 |

</details>

<details>
<summary>价格、图片和缓存</summary>

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `price_region`、`price_currency` | `CN`、`CNY` | 主地区和货币。主地区留空时按货币选择地区 |
| `price_compare_regions` | `NONE` | 仅支持一个对比地区，如 `US` 或 `JP`。`NONE` 关闭对比 |
| `image_render_style` | `glass` | 卡片主题，可切换为 `classic` |
| `enable_presence_image` | `true` | 上下线图片需同时启用 `glass` 主题和发图开关 |
| `enable_steam_style` | `false` | 在 `classic` 主题中使用 Steam 风格的玩家列表 |
| `cache_avatar_hours`、`cache_avatar_frame_hours` | `24`、`720` | 头像和头像框缓存小时数，0 表示不按时间过期 |
| `cache_cover_vertical_hours`、`cache_cover_horizontal_hours` | 均为 `0` | 竖版和横版封面缓存小时数，0 表示不按时间过期 |

</details>

<details>
<summary>网络、字体和数据迁移（宿主设置）</summary>

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `steam_api_base`、`steam_store_base`、`sgdb_api_base`、`itad_api_base` | 空 | 默认使用各自的官方地址。自定义地址仅使用可信的 HTTPS 服务，不含凭据、查询参数或片段 |
| `enable_proxy`、`proxy_url` | `false`、空 | 支持 HTTP、HTTPS、SOCKS5 和 SOCKS5H 代理 |
| `ssl_ca_file` | 空 | 可选的 PEM 格式 CA 证书文件路径 |
| `font_download_enabled` | `true` | 首次渲染时自动下载并校验 HarmonyOS Sans SC。设为 `false` 禁止自动和手动下载，仍可离线导入和使用已有字体 |
| `font_pack_url`、`font_download_timeout_sec` | 空、`600` | 旧镜像地址仅兼容配置，不再访问。字体下载超时为 1–3600 秒 |
| `migrationMode`、`migrationFile`、`migrationDigest` | `none`、空、空 | 迁移或备份时按[离线迁移指南](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/docs/migration-cli.md)和[升级与回退指南](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/MIGRATION.md)设置 |

</details>

## 图片字体

**HarmonyOS Sans SC** 由华为提供，适用 HarmonyOS Sans Fonts License Agreement。插件不包含任何字体文件。管理员请在启用前阅读[官方 ZIP](https://developer.huawei.com/images/download/general/HarmonyOS-Sans.zip)内的 `HarmonyOS Sans/HarmonyOS_Sans_SC/LICENSE.txt`。下载、复制或使用即表示接受协议。不同意请提前关闭下载并避免使用该字体。

- **默认自动下载**　每个实例首次请求图片时，缺少完整受管字体就从华为下载一次。下载约 52.2 MB，校验 ZIP 和三个文件的大小与 SHA-256，原样保存简体中文 Regular、Bold 及 LICENSE.txt，约占 16.45 MB。并发请求共用同一任务，重启后复用已验证的文件。升级后请保留原配置与实例数据目录，重启宿主并刷新 WebUI。
- **手动安装与重试**　执行 `/steam fonts download`，再用 `/steam fonts` 查看状态。下载失败不会在每条消息上反复重试。已有管理员指令 `/steam fonts harmony` 仍可使用。
- **离线导入**　从[华为设计资源页](https://developer.huawei.com/consumer/cn/design/resource-V1/)下载原包，将未修改的 `HarmonyOS-Sans.zip` 放在宿主工作目录下的 `data/steam-status-monitor/<instanceId>/fonts/`，执行 `/steam fonts import`。关闭下载也可使用。导入成功后可自行移除 ZIP。
- **移除**　`/steam fonts clean` 仅清理本实例受管的鸿蒙字体和对应许可。不会删除系统字体、旧版 CJK 缓存或手动放入的 ZIP。清理后当前运行期暂停自动下载，重启后按配置决定。原指令 `/steam fonts harmony import` 和 `/steam fonts harmony clean` 仍有效。

Docker 用户请持久化实例数据目录。受管文件保存在 `fonts/<ZIP 的 SHA-256>/`。若华为更新原包，旧清单会拒绝校验不匹配的文件。已停用旧 CJK 包及其镜像下载，旧版缓存按原样保留。

## WebUI 管理页

在 ChatLuna WebUI 打开「Steam 状态监控」（`/steam-monitor`）。需要 `chatluna:webui`（旧版 `chatluna_webui`）和 `permissions` 服务，并以至少 3 级权限登录。页面顶部会显示运行版本和当前实例 ID。

- **自动识别**　常规入口只有一个可用实例时自动进入。多个实例首次访问时，请在顶部下拉框选择。切换前先保存修改，切换后回到概览，清空前一个实例的筛选、预览和未提交表单。
- **记住选择**　成功加载后，当前浏览器会在该站点和页面路径下记住实例 ID。共用浏览器的用户会共用此偏好，每次进入仍需重新通过权限检查。禁用本地存储时可正常选择。
- **直接打开**　例如 `/steam-monitor?instance=default`。链接优先于浏览器记忆。指定的实例不可用时请重新选择。「刷新」会重新读取列表。若仍无法连接，请核实账号权限、插件状态和前后端版本，升级后可强制刷新浏览器。
- **保持数据连续**　页面选择只决定接下来访问哪个实例。请勿修改宿主的 `instanceId` 来切换页面。页面仅发现同一 WebUI 下已注册的常规入口。聊天命令和工具仍按宿主作用域注册，多个实例需由宿主隔离命令、工具和机器人路由。

### 管理操作

- 在「群与玩家」管理名单、批量导入和查看联动关系，在「身份绑定」添加、修改或解除绑定。后台新增的群初始停用。常规入口下，添加玩家后请在目标群发送 `/steam on` 核验并开启监控。
- 在「推送」分别设置各群的监控、成就和昨日榜，切换排行共享范围前先核对接收群。
- 在「设置」管理普通参数。宿主提供 `chatluna:config` 和可用的 `chatluna:credentials`（旧版分别为 `chatluna_config` 和 `chatluna_credentials`）时，也可单独保存 Steam、SteamGridDB 和 ITAD 密钥。
- 在「权限与诊断」检查指令权限和服务连接。在「概览」「甘特图」「热力图」查看玩家活跃时间和游玩分布。

### QQ 官方指令面板

此功能默认关闭，仅经过模拟验证。启用前请确认应用具有面板操作权限，且宿主内只有一个与 AppID 匹配的 QQ 官方机器人。

1. 在宿主的插件设置中填写 `qq_official_appid`（5–20 位数字字符串）和 `qq_official_secret`（8–256 个非空白字符）。
2. 打开「QQ 面板」，核对 AppID，开启 `qq_official_enabled` 和 `qq_menu_enabled`。将 `qq_menu_scope` 设为群聊 `group` 或单聊 `c2c`。群聊必须在 `qq_menu_group_openids` 中填写真实的群 OpenID，每行一个，保留大小写，不能填普通 QQ 群号。
3. 编辑 `qq_menu_commands`。默认提供帮助、玩家列表、今日榜、近 7 天榜和近 30 天榜。可设置 1–20 条以 `/` 开头的指令，每条附说明。添加菜单项不会注册新指令。
4. 点击「保存配置」，再点击「同步」或通过对应的 QQ 机器人发送 `/steam qq菜单同步`。用 `/steam qq菜单状态` 检查结果。更换应用、场景、移除已有目标或重置前，先用 `/steam qq菜单删除` 按提示确认删除旧面板。

`qq_official_callback_url` 仅接受不含凭据、查询参数或片段的 HTTPS 地址。回调地址和 `qq_official_message_format`（`plain` 或 `markdown`）仅记录偏好，不会修改宿主适配器。创建结果不明时，请先核对官方面板记录，避免重复创建。

## 常见问题

**升级后出现 `duplicate tool name: steam_owned_games` 怎么办？**

核对启动日志的实际加载路径。同一实例只启用一个入口。切到 npm 包前先停用旧的外部入口，等待卸载完成，再启用保留的条目。不要同时注册 npm 包、外部脚本或独立 Koishi 插件。

**英文名有候选，中文名却查不到？**

先用 `/steam price Palworld` 验证 ITAD 搜索。若已配置 `itad_api_key`，请确认宿主提供 `ai` 服务，并在 Steam 插件配置中填写 `price_translation_model: 'provider:model-name'`，用宿主中可调用的完整模型地址替换示例。启用后，只有 ITAD 对中文标题明确返回空列表时才会把标题交给模型，得到可用的英文标题后重查一次。已有结果、鉴权失败、限流或响应异常均不触发翻译。

**能查到玩家状态，为什么群里没有通知？**

先用 `/steam config` 核对本群监控、通知开关和静默时段。确认已设置 Steam 密钥，再在要接收通知的群内发送 `/steam on`。首次采样不会补发开局提醒。若状态长期没有刷新，可在「权限与诊断」测试 Steam 连接并检查玩家资料是否公开。

**为什么正在玩的游戏没有计入排行？**

排行只统计已结算的整分钟，按实例时区每天 04:00 换日。跨日的一局归入结算时所在的统计日。同一玩家同一游戏在 5 分钟内重复结算时，日汇总只计一次。每日汇总保留最近 366 个统计日，单局明细保留最近 90 个统计日，均含当日。时段图按自然日展示，日期边界可能与排行不同。

**有文字却没有图片，或图片缺字怎么办？**

`/steam list` 和 `/steam alllist` 有玩家时默认发送图片，追加 `text` 可看文字。若只收到文字，请检查平台发图权限、插件日志和安装包内的 `lib/assets` 是否完整。商店详情、查价与排行还需打开 `notify_send_image`。关闭图片或渲染失败时回退为文字。

原生渲染器可以临时使用可用的系统中文字体。备用 WebAssembly 渲染器需要先安装受管字体。单次出图限时 14 秒，字体下载在后台继续。没有可用字体时，查询返回文字，自动推送按 `notify_send_text` 配置处理。只发图片的部署建议先手动安装或离线导入，再开启推送。用 `/steam fonts` 查看状态，见[图片字体](#图片字体)。

**如何停用或迁移？**

只停本群监控用 `/steam off`，取消本群昨日榜用 `/steam rank_on del`。需要完整停机时，先等待活动局结算并核对发送回执，再在宿主中禁用插件并等待卸载。升级或回退前请备份数据库和私有配置，按[升级与回退指南](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/MIGRATION.md)执行 `npm run check:handoff`。从 AstrBot 4.15.0 导入旧数据请参阅[离线迁移指南](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/docs/migration-cli.md)。

## 依赖与开发

本版面向 ChatLuna v2，适配 `2.0.0-alpha.5` 的服务命名空间。仓库保留独立 Koishi 适配器的源码和测试。

| 组件 | 依赖或职责 |
| --- | --- |
| [ChatLuna 适配器](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/packages/chatluna/src/index.ts) | ChatLuna `^2.0.0-alpha.5`、Cordis `^4.0.0-rc.16`。按需使用 `@chatluna/schema`、`@chatluna/tool`、`@chatluna/ui-server`，可选 peer 版本范围均为 `^2.0.0-alpha.0` |
| [运行库](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/packages/chatluna/package.json) | `fflate ^0.8.2`、`socks ^2.8.11`、`undici ^7.30.5`。图片渲染使用 `@resvg/resvg-js ^2.6.2`，内置 WebAssembly 备用渲染器 |
| `packages/core/`、`packages/runtime/` | 配置校验、玩家状态、轮询、通知、排行、游戏库及图片渲染 |
| `client/`、`packages/importer/` | WebUI 管理页、旧数据检查与迁移 |
| [Koishi 适配器](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/packages/koishi/README.md) | 保留源码供开发和兼容性回归，本次未单独分发 |

<details>
<summary>从源码构建与验证</summary>

准备 Node.js 24、npm 10 或 11 和系统 tar。在仓库根目录执行以下命令，Windows PowerShell 可将 `npm` 换成 `npm.cmd`。

```sh
npm ci
npm run check:public
npm run verify
npm run test:package
npm run test:ui
```

- `check:public` 检查文档相对链接、版本和许可。`verify` 执行类型检查、构建和 Node 测试。
- `test:package` 构建并在临时工程安装两个适配器。仅需打包时运行 `npm run pack:local`。本地 `dist/SHA256SUMS` 包含两个包，GitHub 正式版的校验单仅含 ChatLuna 包。
- `test:ui` 使用本机 Chrome 或 Edge，可用 `CHROME_PATH` 指定路径。预览输出到 `.temp/previews/`。
- 可选运行 `npm run audit:astrbot -- "<本机 AstrBot 4.15.0 源码目录>"` 核对接口。常规构建和运行无需上游源码。

</details>

<details>
<summary>二次集成入口</summary>

每个实例只加载一个入口。常规安装使用 `apply`，自建集成还可选择以下接口。

- `createTrial` 在内存中按需采样，不发送消息。
- `mountPilot` 只在指定单群响应 `help`、`config`、`list` 和 `rank`，始终禁止自动推送。
- `mountLive` 需要调用方提供实例、私有 Steam 凭据、授权玩家、机器人路由和群核验函数。核验应覆盖当前登录身份、平台、机器人和群成员关系，失败时返回空结果。调用 `start()` 启动，卸载时等待 `dispose()`。空库首次启动会为指定主群开启监控、成就和昨日榜。
- `manageGroups: true` 允许管理员审批多个群。新增群的监控、成就和排行默认关闭，跨群排行共享需在后台确认。受管入口不支持 QQ 菜单操作。`scripts/p13-native.mjs` 仅示范设置事务的接入方式，依赖宿主集成。

</details>

## 关联项目与致谢

本项目从 [Maoer 的 AstrBot Steam 状态监控插件](https://github.com/Maoer233/astrbot_plugin_steam_status_monitor) 4.15.0 迁移而来，感谢上游作者和贡献者。各宿主的指令、配置和管理页差异见[接口对照](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/docs/compatibility.md)。

[MIT 许可](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/LICENSE) · [代码和素材来源](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/NOTICE.md)
