# 离线迁移与恢复

[项目入口](../README.md) · [升级与回退](../MIGRATION.md)

这套流程用于从本地 AstrBot 4.15.0 的一致性快照接续到独立测试实例。ChatLuna v2 和 Koishi 使用相同的迁移包格式。命令行读取旧文件并生成本地文件，目标宿主通过自己的数据库驱动写入。两端无需共享连接字符串。

## 1. 选取一个源快照

请在受控目录保管只读副本与映射。优先核实旧服务实际使用的 `steam_status_monitor_V3` 数据目录。不要合并多个历史目录。迁移程序不会执行旧脚本、复用旧凭据或原样投递 AstrBot 的 UMO。迁移包包含标识、昵称、历史和可能的消息正文，需作为敏感备份保管。

映射文件的合成示例如下。`capturedAt` 使用原服停写时刻的 Unix 秒数，省略它会让尚在游戏的会话转入待核对区。`settings` 可选，只接受 [config.ts](../packages/core/src/config.ts) 内可通过 `steam set` 校验的非敏感键。`steam_groups.json` 缺失时，可在映射中补 `group_steam_ids`。若该文件存在但损坏，必须修复输入。

```json
{
  "instanceId": "trial",
  "timeZone": "Asia/Shanghai",
  "capturedAt": 1797033600,
  "routes": [{
    "sourceInstance": "legacyA",
    "sourceAdapter": "onebot",
    "sourceGroup": "100",
    "target": { "platform": "mock", "selfId": "514", "guildId": "guild", "channelId": "channel" }
  }],
  "users": [{
    "legacyUser": "42", "platform": "mock", "selfId": "514", "userId": "22"
  }],
  "settings": { "enable_owned_games_notify": false }
}
```

目标地址从新宿主测试事件取得。源 `notify_sessions.json` 中的对应项应能证明原群属于指定实例，例如 `"100": "legacyA:GroupMessage:0_100"`。`sourceAdapter` 目前接受 `onebot` 和 `qq`。QQ 的完整 OpenID 保留大小写和下划线。映射仅提供候选地址，不自动赋予发送或查询权限。

## 2. 先预检，再准备迁移包

在开发项目根目录使用 Node 24 执行。下面用 `migration-data` 代表本地私有路径，实际部署可换成其他路径。先确保输出目录已存在。PowerShell 可将 `npm` 换成 `npm.cmd`。

```shell
npm run preflight -- migration-data/source migration-data/map.json
npm run migrate -- prepare migration-data/source migration-data/map.json migration-data/trial.ssm
npm run migrate -- verify migration-data/trial.ssm
```

- `preflight` 不写库、不发请求。报告含文件 SHA-256、记录数、缺失项、冲突分类、日期汇总、未决投递及批次哈希。离线文件名中的旧群号会替换为序号。只有明确选入转换范围的字段进入新状态。
- `prepare` 遇到冲突退出码为 2，拒绝生成包。读取失败、校验失败或输出已存在时退出码为 1。使用不同文件名保存修订版本。
- 保留输出的 `sha256`。它是整个迁移包的摘要，和源批次 `batch` 不同。可使用 `npm run migrate -- verify <文件> <原始sha256>` 重验。请通过可信渠道传递摘要，摘要本身不能证明文件来源。

若有会话冲突、缺少路由或身份映射，在原快照之外制作修订副本并记录原因。`playing_sessions.json` 或 `presence_state.json` 一旦存在，即使为空也不会从早期文件恢复。损坏时阻止导入。没有新文件才读取早期同群文件。旧待写日志和成就缓存只做盘点，原件仍需归档。源 `group_*_recent_games.json` 的列表最多保留 8 项。原版汇总和明细分别转换，禁止用明细覆盖历史日汇总。

## 3. 导入隔离库

1. 新建一个空的隔离实例，配置数据库。目标 `instanceId` 和 `timeZone` 必须和映射相同。容器内运行时，迁移文件需要在容器内可读，配置容器内绝对路径。调试时先不填 API Key，保持各群监控关闭。
2. 在宿主插件配置设置 `migrationMode` 为 `stage`，`migrationFile` 为上一步的绝对路径，`migrationDigest` 为 64 位小写 SHA-256。启动或重载。程序只写空实例，重复暂存相同包无增量，冲突不覆盖。数据库写入使用可恢复日志，每次批量写最多 200 行。此阶段监控、业务指令和 AI 查询均暂停。即使移除迁移选项，数据库仍保持冻结。
3. 保持冻结，把 `migrationMode` 改为 `backup` 并把 `migrationFile` 改为新绝对路径，重载导出暂存库。按下节执行 `audit`。核对记录和未决事项后，把路径和摘要改回 **原始导入包** 的值，再设置 `activate` 并重载。插件逐表比较暂存内容与指定包，检查无差异后解冻。确认成功后将模式改回 `none`，移除路径与摘要，再重载。没有先执行 `stage` 不能跳过暂存直接激活。
4. 初始路由和绑定均为未验证。未核验路由的成员无法查询本群名单和排行。测试群管理员用 `steam on` 核验并开启本群，保持关闭且不参试的群不要操作。试点内原本关闭且已有成员的联动群可在该群执行 `steam off`，核验路由并保持关闭。管理员可在后台「身份绑定」对导入的账号点击「直接绑定」，也可使用 `steam addid <SID> @用户`。启用前，迁移的绑定不能用于游戏库和即时状态查询。使用 `steam rank_on` 订阅昨日榜，推送还需本群开启监控。为防止发错群，只有在管理员确认目标位置和权限后才做这些操作。
5. 已确认失败的旧入库页保持 `frozen`。确认群路由、主监控和入库播报都已开启，再在**对应目标群**执行 `steam syncgames retry`。旧 `groups` 中仍未确认的发送、超过重试上限的记录和平台结果未知的消息均保持 `uncertain`，不会自动改发。只在确认需要补发时才释放冻结页。
6. 待退出局保留退出时间和截止点，静默恢复时只计到最早退出。快照时间未知或距激活超过一小时的在玩局单独保存在 `ssm_review`，需人工核对。离线待定若距有效证据超过 900 秒就过期。不要把停机时长当作确定的游戏时长。

## 4. 冻结审计

`stage` 将迁移包写入目标实例，`backup` 从同一目标实例导出暂存备份。下面使用示例路径，尖括号和其中的内容替换为对应文件的 64 位摘要。

```shell
npm run migrate -- verify migration-data/trial.ssm <原包SHA256>
npm run migrate -- verify migration-data/staged.ssm
npm run migrate -- audit migration-data/trial.ssm <原包SHA256> migration-data/staged.ssm <暂存备份SHA256>
```

审计先核对两个文件的摘要、格式、实例名和时区，再按暂存规则对齐待验证标记、隔离旧发送、批次标识与冻结状态。逐表逐键比较数据，返回变化表名、增删改数量、逐日分钟差、待核验与待处理数量。旧版 `ssm/1` 缺失的 `metrics` 视为空表。

- 退出码 0 且 `matched: true` 代表数据与预期暂存状态一致。路由核验和平台授权仍需单独完成。
- 退出码 2 表示内容或冻结批次不一致。即使整日差为零，单个玩家或游戏的分钟变化仍会阻止激活。保存差异并重新检查来源，不直接改表凑数。
- 退出码 1 表示参数、文件、校验、实例或时区问题。先查摘要和输入。导入中断时只允许同一写入者使用原包恢复日志。已存在其他内容时改用另一个空库。

`activate` 会再次按同一规则校验正在使用的暂存库。首次成功后应移除导入路径和摘要，将模式改回 `none`。激活后的运行库会发生业务变化，请用 `diff` 跟踪。

## 5. 备份、差异和恢复

在单写者停止业务后，将 `migrationMode` 设为 `backup`，给 `migrationFile` 一个全新绝对路径。插件装载完成后只导出本实例的 `ssm_*` 状态，业务保持暂停。核对文件后用 `verify` 记录摘要。备份不包含宿主私有配置和其他插件，仍应按数据库操作手册保存完整库快照。

```shell
npm run migrate -- verify migration-data/before.ssm
npm run migrate -- diff migration-data/before.ssm migration-data/after.ssm
```

`diff` 只显示各表增加、删除、变更条数和逐日分钟差，不输出身份或消息。若两个快照的实例名或时区不一致，拒绝比较。即使日总量相同，也要核对 `daily.changed` 和 `history.changed`。恢复到另一个空库时，使用原来的实例名和时区，重新执行暂存、激活和核验。已在途和普通排队消息会隔离，避免重复通知。

回退到 AstrBot 时先停新实例再恢复旧快照。新站运行后的变更需按业务键对账，程序不会反向覆盖旧 JSON。详见[切换与回滚](../MIGRATION.md)。
