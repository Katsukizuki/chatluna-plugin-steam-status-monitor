# Steam 状态监控 · Koishi · 0.4.0-rc.13

使用 Node.js 24 和 Koishi 4.18.11，peer 范围为 `^4.18.10`。在独立 Koishi 工程安装本地 tgz，先启用支持的数据库驱动。以下命令假设安装包位于当前目录，示例使用文件 SQLite。

```sh
npm install koishi@4.18.11 @koishijs/plugin-database-sqlite@4.7.0 ./koishi-plugin-steam-status-monitor-0.4.0-rc.13.tgz
```

在已有数据库的宿主中启用 `steam-status-monitor`，或按以下 CommonJS 示例注册一次。

```js
const steam = require('koishi-plugin-steam-status-monitor')
app.plugin(steam, { instanceId: 'trial', timeZone: 'Asia/Shanghai', deliveryMode: 'observe' })
```

成员权限至少 1 级，管理员至少 3 级。可选管理页需要 Console、auth 和有效的 3 级登录。命令和数据库不依赖 ChatLuna。

## 首次试用

- 使用独立测试库、稳定的 `instanceId` 和 `timeZone`，先不填 Key，只在模拟群验证 `/steam help`、`/steam config`、`/steam list`。管理员可用 `/steam addid 12345678` 验证离线好友码转换。清除演示账号后再配置获准的测试玩家。需要轮询时仅在宿主私有配置填写 `steam_api_key`。
- 常规入口默认 `live`。首次明确设 `observe`，仍可写库、联系已配置的服务和回复命令，自动通知会被抑制，不保证保留本轮自动榜。试点应选择 `pilot` 并在 `pilotTargets` 填全已核验的主群与联动群完整路由。全局自动榜要求包含所有群。真实消息、退群、重载和平台回执需另行验收。
- 首轮建立静默基线。常规新群首次添加主监控默认开启，已关闭群保持关闭。启用监控用 `steam on`。管理员权限覆盖整个实例。`steam rank_on all` 开启的是全局共享。不要混用不同信任域。提及绑定须由适配器提供结构化元素，点查限已订阅群。`steam mygames` 在群里执行会把结果发在群里。
- 管理页 `/steam-monitor` 默认连接 default，示例需切换到 trial 并刷新。显示图片需可选依赖 `@resvg/resvg-js` 和可用中文字体。字体下载默认关闭。缺少渲染器可保留文字，若关闭文字则出图失败时不补发。QQ 菜单默认禁用，仅做模拟验证。
- 本包还导出 `createTrial`、`mountPilot` 和面向自建集成的 `mountLive`。每个实例只加载一个入口。`mountLive` 需独立实现路由和成员核验，空库首次启动会启用种子群、监控、成就及排行。受管新增群默认全关。不要在普通安装中一并启动。

## 停止和升级

`steam off` 停本群监控并清理相关活动局。`steam rank_on del` 单独取消昨日榜。停止所有业务请在宿主禁用插件并等待卸载。先停写、完成回执对账，备份完整数据库和私有配置，保存旧安装包，核查提交日志为空。版本升级和回退均须使用对应 rc.13 源码内的 `MIGRATION.md` 和 `npm run check:handoff` 对停写备份执行检查。未通过时停止切换。严禁携带活动局或未处置的 queued、sending、uncertain、frozen 记录直接降级。保留和对账新版本增加的数据。切换后以原实例 ID、时区和观察模式单独启动，核对授权、历史、库与排行日期，重启确认无补发。旧数据首次导入另见源码 `docs/migration-cli.md`。

由 Maoer 的 AstrBot 插件 4.15.0 迁移。许可与素材边界见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE.md)。
