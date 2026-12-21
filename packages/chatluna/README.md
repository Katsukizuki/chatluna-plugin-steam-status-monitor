# Steam 状态监控 · ChatLuna v2 · 0.4.0-rc.13

使用 Node.js 24、ESM 与 ChatLuna v2 提供的 Cordis 4、model、database、koishi 命令和 satori 服务。目标 SDK 为 v2 2.0.0-alpha.0。本地模拟覆盖 Cordis 4.0.0-rc.15 和内存驱动，完整真实宿主仍待验收。

在测试应用中安装本地包。已有宿主应复用同一套 Cordis 服务。

```sh
npm install ./chatluna-steam-status-monitor-0.4.0-rc.13.tgz
```

也可将 tgz 去掉外层 `package/` 解到 `external/steam-status-monitor/`，确保 package.json、lib、dist 直接位于该目录。手工解包不会安装依赖。在对应工程确保 `fflate ^0.8.2`、`socks ^2.8.11`、`undici ^7.30.5`、`cordis ^4.0.0-rc.12` 可以解析。可用 `npm install fflate@0.8.4 socks@2.8.11 undici@7.30.5 @resvg/resvg-js@2.6.2` 补齐运行库。使用宿主的外部插件加载器，或在已有服务的测试入口注册一次。

```js
import * as steam from 'chatluna-steam-status-monitor'
// 手工解包时将上方路径换成 ./external/steam-status-monitor/lib/index.js
const fiber = ctx.plugin(steam, { instanceId: 'trial', timeZone: 'Asia/Shanghai', deliveryMode: 'observe' })
await fiber.await()
```

成员权限至少 1 级。管理命令需要 3 级、消息 ID 及可选 `admins` 白名单，格式为 `platform:selfId:userId`。WebUI 由宿主独立验证 3 级登录，依赖 chatluna_webui 和 permissions。编辑密钥另需凭据与配置服务。tools、permissions 同时存在才注册 `steam_owned_games`，受同名 tool 权限约束，仅接受可信单一私聊本人。相关可选模块 `@chatluna/schema`、`@chatluna/tool`、`@chatluna/ui-server` 需要与目标 SDK 的 2.0.0-alpha.0 匹配。未提供这些服务时不要启用相关能力。

## 首次试用

- 使用独立测试库、稳定的 `instanceId` 和 `timeZone`，先不填 Key，只在模拟群验证 `/steam help`、`/steam config`、`/steam list`。管理员可用 `/steam addid 12345678` 验证离线好友码转换。清除演示账号后再配置获准的测试玩家。需要轮询时仅在宿主私有配置填写 `steam_api_key`。
- 常规入口默认 `live`。首次明确设 `observe`，仍可写库、联系已配置的服务和回复命令，自动通知会被抑制，不保证保留本轮自动榜。试点应选择 `pilot` 并在 `pilotTargets` 填全已核验的主群与联动群完整路由。全局自动榜要求包含所有群。真实消息、退群、重载和平台回执需另行验收。
- 首轮建立静默基线。常规新群首次添加主监控默认开启，已关闭群保持关闭。启用监控用 `steam on`。管理员权限覆盖整个实例。`steam rank_on all` 开启的是全局共享。不要混用不同信任域。提及绑定须由适配器提供结构化元素，点查限已订阅群。`steam mygames` 在群里执行会把结果发在群里。
- 管理页 `/steam-monitor` 默认连接 default，示例需切换到 trial 并刷新。显示图片需可选依赖 `@resvg/resvg-js` 和可用中文字体。字体下载默认关闭。缺少渲染器可保留文字，若关闭文字则出图失败时不补发。QQ 菜单默认禁用，仅做模拟验证。
- 本包还导出 `createTrial`、`mountPilot` 和面向自建集成的 `mountLive`。每个实例只加载一个入口。`mountLive` 需独立实现路由和成员核验，空库首次启动会启用种子群、监控、成就及排行。受管新增群默认全关。不要在普通安装中一并启动。

## 停止和升级

`steam off` 停本群监控并清理相关活动局。`steam rank_on del` 单独取消昨日榜。停止所有业务请在宿主禁用插件并等待卸载。先停写、完成回执对账，备份完整数据库和私有配置，保存旧安装包，核查提交日志为空。版本升级和回退均须使用对应 rc.13 源码内的 `MIGRATION.md` 和 `npm run check:handoff` 对停写备份执行检查。未通过时停止切换。严禁携带活动局或未处置的 queued、sending、uncertain、frozen 记录直接降级。保留和对账新版本增加的数据。切换后以原实例 ID、时区和观察模式单独启动，核对授权、历史、库与排行日期，重启确认无补发。旧数据首次导入另见源码 `docs/migration-cli.md`。

由 Maoer 的 AstrBot 插件 4.15.0 迁移。许可与素材边界见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE.md)。
