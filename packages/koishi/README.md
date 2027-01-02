# Steam 状态监控 · Koishi · 0.4.0-rc.16.2

使用 Node.js 24 和 Koishi 4.18.11，peer 范围为 `^4.18.10`。在独立 Koishi 工程安装本地 tgz，先启用支持的数据库驱动。以下命令假设安装包位于当前目录，示例使用文件 SQLite。

```sh
npm install koishi@4.18.11 @koishijs/plugin-database-sqlite@4.7.0 ./koishi-plugin-steam-status-monitor-0.4.0-rc.16.2.tgz
```

在已有数据库的宿主中启用 `steam-status-monitor`，或按以下 CommonJS 示例注册一次。

```js
const steam = require('koishi-plugin-steam-status-monitor')
app.plugin(steam, { instanceId: 'trial', timeZone: 'Asia/Shanghai' })
```

成员权限至少 1 级，管理员至少 3 级。可选管理页需要 Console、auth 和有效的 3 级登录。命令和数据库不依赖 ChatLuna。

## 首次试用

- 使用独立测试库、稳定的 `instanceId` 和 `timeZone`，先不填 Key，只在模拟群验证 `/steam help`、`/steam config`、`/steam list`。管理员可用 `/steam addid 12345678` 验证离线好友码转换。清除演示账号后再配置获准的测试玩家。需要轮询时仅在宿主私有配置填写 `steam_api_key`。
- Steam 史低优先显示 ITAD 提供的有效正折扣。折扣缺失或为 0 时，先按当时的原价计算。若无法算出正折扣，只有史低与现价相同才沿用当前折扣，否则按同区、同币种的 Steam 现行原价估算。缺少可用依据时只显示史低金额。
- 常规入口按群推送。已开启的群保留开启状态，旧的观察或试点设置不再限发，升级前请逐群核对。新群添加玩家后用 `/steam on` 开启，`/steam off` 暂停本群自动推送。
- 首轮建立静默基线。主群与联动群分别开关。管理员权限覆盖整个实例。`steam rank_on all` 开启的是全局共享。不要混用不同信任域。提及绑定须由适配器提供结构化元素，点查限已订阅群。`steam mygames` 在群里执行会把结果发在群里。
- 管理页 `/steam-monitor` 默认连接 default，示例需切换到 trial 并刷新。安装插件时会自动安装 `@resvg/resvg-js`。原生模块缺失时自动使用内置 WebAssembly 渲染器。包内无字体。首次渲染默认从华为下载 HarmonyOS Sans SC（约 52.2 MB）。下载、复制或使用即表示接受华为字体许可。启用前请阅读[官方字体包](https://developer.huawei.com/consumer/cn/design/resource-V1/)中的 LICENSE.txt。不同意请提前设置 `font_download_enabled=false` 并避免使用该字体。管理员可用 `/steam fonts download` 重试，或将原版 HarmonyOS-Sans.zip 放在实例 fonts 目录后用 `/steam fonts import` 离线导入。`/steam list` 默认出图，追加 `text` 看文字。缺少渲染器可保留文字，若关闭文字则出图失败时不补发。QQ 菜单默认禁用，仅做模拟验证。
- 本包还导出 `createTrial`、`mountPilot` 和面向自建集成的 `mountLive`。每个实例只加载一个入口。`mountLive` 需独立实现路由和成员核验，空库首次启动会启用种子群、监控、成就及排行。受管新增群默认全关。不要在普通安装中一并启动。

## 停止和升级

`steam off` 停本群监控并清理相关活动局。`steam rank_on del` 单独取消昨日榜。停止所有业务请在宿主禁用插件并等待卸载。先停写、完成回执对账，备份完整数据库和私有配置，保存旧安装包，核查提交日志为空。版本升级和回退均须使用对应 rc.15 源码内的 `MIGRATION.md` 和 `npm run check:handoff` 对停写备份执行检查。未通过时停止切换。严禁携带活动局或未处置的 queued、sending、uncertain、frozen 记录直接降级。保留和对账新版本增加的数据。切换后以原实例 ID 和时区在隔离环境单独启动，核对授权、历史、库与排行日期，重启确认无补发。旧数据首次导入另见源码 `docs/migration-cli.md`。

由 Maoer 的 AstrBot 插件 4.15.0 迁移。许可与素材边界见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE.md)。

## 查询与身份绑定

`steam game` 和 `steam rank` 出图成功后只发图片。使用 `steam rank text` 查看文字。名单顶栏优先使用发起者的 Steam 头像，获取不到时尝试其 QQ 头像。

后台添加、修改和批量导入的账号绑定保存后立即生效，无需再到群内确认。**升级前请核对旧版待核验的账号及其游戏库访问权限。** 对没有快照导入记录的实例，启动时自动启用与已核验群路由匹配的旧绑定。迁移实例的未启用绑定请在后台点击「直接绑定」。群路由检查和账号冲突检查仍然有效。
