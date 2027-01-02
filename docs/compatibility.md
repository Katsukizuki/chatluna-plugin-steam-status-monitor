# AstrBot 4.15.0 接口对照

[项目入口](../README.md) · [离线迁移](migration-cli.md) · [安装与回退](../MIGRATION.md) · [命令契约](../scripts/p9-contract.mjs) · [后台测试](../tests/admin.test.ts)

以下表格记录迁移基线。源行号、默认值和阶段号指上游 4.15.0 的设计对照，当前行为以 [rc.15 说明](../README.md) 和运行时配置为准。常规入口共 40 条命令和 5 个别名。宿主独立提供身份与消息权限，QQ 菜单和真实平台需另行验收。首次渲染默认自动下载中文字体包，四项 API 地址未配置时采用内置官方地址。常规入口按群启停推送。

## 1. 指令与事件

依据 上游 `src/plugin/steam_status_monitor.py` 的 40 个 `filter.command`，共 11 个 MEMBER、29 个 ADMIN。行号指方法定义。别名另算，旧名列省略由宿主解析的前缀。保留输入 `/steam addid …`，不在名称中硬编码斜杠。示例中尖括号表示必填，方括号表示可选。

| 旧名 | 源行 | 原权限 | 首次交付 | 参数和验收重点 |
|---|---:|---|---|---|
| `steam on` | 214 | ADMIN | P1 | 开启本群监控并核验投递地址，检查 Steam Key |
| `steam addid` | 221 | ADMIN | P1 | &lt;ID串&gt; [@用户] [备注]，支持中英文逗号批量，自动建主监控或联动 |
| `steam delid` | 229 | ADMIN | P1 | &lt;ID&gt; [目标群]，区分删除副群、晋升副群与最后解绑 |
| `steam BL` | 236 | ADMIN | P3 | &lt;AppID串&gt; 或 list 或 del &lt;AppID串&gt;，加入时切换全局黑名单模式 |
| `steam achievement_blacklist` | 251 | ADMIN | P6 | 默认图，list text [页] 每页 20 条，names 补名，del &lt;ID串或 all&gt; 同步清运行态 |
| `steam game` | 258 | MEMBER | P6 | &lt;AppID&gt;，数字直查商店详情，独立于 ITAD |
| `steam price` | 271 | MEMBER | P6 | &lt;关键词或链接&gt;，多候选编号选择，保留空格，避免误吞群消息 |
| `steam px` | 278 | MEMBER | P6 | &lt;关键词或链接&gt;，跳过候选直接取第一条 |
| `steam list` | 285 | MEMBER | P2 | 本群直订和联动合并，默认图，text 查看文字。顶栏优先发起者 Steam 头像，其次 QQ 头像 |
| `steam config` | 292 | MEMBER | P1 | 只返回公开摘要，不含密钥、路由、代理和文件路径 |
| `steam set` | 299 | ADMIN | P3 | &lt;旧键&gt; &lt;值&gt;，仅开放允许修改的非敏感键，校验后原子更新 |
| `steam style` | 306 | ADMIN | P7 | [glass 或 classic]，全局读写，保留旧别名，预览不改默认 |
| `steam rs` | 313 | ADMIN | P3 | 重置监控状态、开关、运行目标和游戏库基线，保留名单与历史，要求确认 |
| `steam rank` | 320 | MEMBER | P3 | [天数或 week 或 month]，本群含联动，默认当日。出图成功只发图片，text 查看文字 |
| `steam allrank` | 327 | ADMIN | P3 | [同 rank]，全局去重汇总 |
| `steam rank_on` | 334 | ADMIN | P3 | [all、list、test、del [群]]，推送昨日榜，all 修改共用范围 |
| `steam qq菜单同步` | 341 | ADMIN | P8 | 仅已验证官方机器人能力，按配置创建或更新并保存面板 ID |
| `steam qq菜单状态` | 348 | ADMIN | P8 | 查询受管面板现状，不显示敏感信息 |
| `steam qq菜单删除` | 355 | ADMIN | P8 | 确认后删除已验证归属的面板，成功才清 ID |
| `steam help` | 362 | MEMBER | P1 | 按实际权限与功能可用性生成帮助，使用当前前缀 |
| `steam openbox` | 369 | MEMBER | P6 | &lt;ID&gt;，只显示 Steam 公开档案，保持原成员权限 |
| `steamwho` | 376 | MEMBER | P2 | @用户，仅本群订阅且已绑定时可即时查询，不开放对方游戏库 |
| `在干嘛` | 383 | MEMBER | P2 | @用户，与 steamwho 共用处理器并分别验证入口 |
| `steam off` | 390 | ADMIN | P1 | 停本群监控并保存，取消相关任务，联动目标也要过滤 |
| `steam achievement_on` | 397 | ADMIN | P6 | 保存本群成就开关，说明全局轮询开关状态 |
| `steam achievement_off` | 404 | ADMIN | P6 | 停止本群成就投递，保留其他有效目标 |
| `steam test_presence_render` | 411 | ADMIN | P7 | &lt;SID&gt; [online 或 offline] [分钟]，默认 online、120 |
| `steam test_achievement_render` | 418 | ADMIN | P7 | &lt;SID&gt; &lt;游戏ID&gt; [数量] [主题]，默认 3 |
| `steam test_game_start_render` | 425 | ADMIN | P7 | &lt;SID&gt; &lt;游戏ID&gt; [主题] |
| `steam test_game_end_render` | 432 | ADMIN | P7 | &lt;SID&gt; &lt;游戏ID&gt; [分钟] [结束时间] [提示] [主题] |
| `steam test_owned_render` | 439 | ADMIN | P7 | &lt;SID&gt; &lt;AppID&gt; [模式] [主题]，覆盖 plain |
| `steam fonts` | 446 | ADMIN | P7 | [download 或 clean]，无参数显示状态，清理范围仅受管字体 |
| `steam清除缓存` | 453 | ADMIN | P7 | 独立无空格指令，清受管头像与封面缓存，保留业务数据 |
| `steam clear_allids` | 460 | ADMIN | P3 | 清所有监控、路由、开关、队列、库快照，先显示影响范围，保留历史 |
| `steam clear_groupids` | 467 | ADMIN | P3 | &lt;目标群&gt;，常规入口清整群及其主监控的联动。受管入口先检查联动接管和绑定删除影响 |
| `steam alllist` | 474 | ADMIN | P2 | [img 或 text]，跨群去重，默认图，顶栏头像与本群名单相同 |
| `steam push_group` | 481 | ADMIN | P1 | &lt;ID&gt;，本群作为联动目标，保存来源和投递地址 |
| `steam delpush_group` | 488 | ADMIN | P1 | &lt;SID&gt; [目标群]，只删联动 |
| `steam syncgames` | 495 | ADMIN | P5 | [now]，仅运行中本群主名单，默认仅更新，now 仍受总开关与静默限制 |
| `steam mygames` | 502 | MEMBER | P5 | [关键词]，本人总量、最近入库或名称检索，与 AI 工具共用服务 |

- `steam BL` 兼容 `steam bl`。`steam achievement_blacklist` 兼容 `steam achievement_bl`、`steam achbl`、`steam ABL`、`steam abl`。对名称不区分大小写的宿主只注册一次，测试各写法。`steamwho`、`在干嘛`、`steam清除缓存` 是三个顶级入口。
- 第 264 行 `steam_price_selection` 是额外的全消息监听，P6 迁为可放行的消息中间件。`main.py` 的 `steam_owned_games` 是单独工具，P5 接入。两者都不计入 40 条。
- 聊天入口及 WebUI 调同一业务服务，服务层再次检查权限。群操作必须有真实群目标。管理跨群参数必须唯一匹配同一实例内获授权的目标，歧义时拒绝。管理员测试也不能通过模型代发。
- 权限取自注册装饰器。部署时另导出旧站的逐指令覆盖，按新宿主身份重新批准。不要把 AstrBot 管理员字符串当成 Koishi 用户等级或 ChatLuna 角色。
- 和本地版有意不同的地方包括清空类操作增加短时确认、批量绑定歧义时拒绝、查价候选按人隔离。详见主计划。

## 2. 配置逐键对照

来自 上游 `_conf_schema.json` 的全部 63 项。新宿主界面按下表分组，**持久化键保持原名**，减少旧配置、`steam set` 与导入器之间的映射。表中类型和默认值指源定义。`未设` 表示未声明默认值，`""` 为空字符串。生效列是目标策略。

- **凭据** 由部署者在宿主重新录入，仅保存引用，聊天不可写。**部署** 由宿主管理，更新时安全重建依赖。**即时** 保存校验成功后替换全局快照。**重排** 在下一个调度边界重算且保持单实例。**运行态** 由后端维护。**面板** 仅后台管理员修改。
- ChatLuna 另有宿主配置 `price_translation_model`，填写 `ai` 服务可用的模型地址，如 `provider:model-name`。默认留空。ITAD 中文标题搜索明确返回空列表时才翻译并重查一次。
- 配置文件、命令与页面使用同一校验器。Schema 提供基础值，数据库只存可变覆盖项，显式“恢复默认”移除对应覆盖。界面标明值来源，不能让两个入口暗中互相覆盖。

| 原键及目标键 | 分组 | 类型 | 源默认 | 生效 | 规则与转换 |
|---|---|---|---|---|---|
| `steam_api_key` | 连接 | string | `未设` | 凭据 | 运行轮询前必需，缺失仍能查看帮助与诊断 |
| `sgdb_api_key` | 连接 | string | `未设` | 凭据 | 封面增强，缺失时降级为商店图或占位 |
| `itad_api_key` | 查价 | string | `""` | 凭据 | ITAD 增强，缺失仍可直查商店 |
| `itad_api_base` | 查价 | string | `""` | 部署 | 留空用官方服务，覆盖地址仅后台写 |
| `price_currency` | 查价 | string | `"CNY"` | 即时 | 主货币，文字保留原币。卡片对比区按 Frankfurter 汇率折算人民币 |
| `price_region` | 查价 | string | `"CN"` | 即时 | 主区，先取指定区，无价另标回退区 |
| `price_compare_regions` | 查价 | string | `"NONE"` | 即时 | 旧类型实际为单个对比区，NONE 关闭 |
| `fixed_poll_interval` | 轮询 | int | `0` | 重排 | 非负整数秒，0 智能，保留分钟对齐规则 |
| `smart_poll_intervals` | 轮询 | string | `"1,3,5,10,20,30"` | 重排 | 六个正整数分钟，旧错误值告警并回退 |
| `retry_times` | 轮询 | int | `3` | 部署 | 非负整数，限制重试总时长 |
| `max_group_size` | 名单 | int | `20` | 即时 | 正整数，调整不自动删人 |
| `detailed_poll_log` | 轮询 | bool | `true` | 即时 | 明细日志仍脱敏 |
| `enable_achievement_poll` | 成就 | bool | `true` | 重排 | 全局任务开关，与群开关组合 |
| `image_render_style` | 图片 | string | `"glass"` | 即时 | glass 或 classic，缺省 glass |
| `enable_presence_image` | 图片 | bool | `true` | 即时 | 仅 glass 且允许发图时生效 |
| `enable_steam_style` | 图片 | bool | `false` | 即时 | 仅影响 classic 玩家列表 |
| `enable_game_start_notify` | 通知 | bool | `true` | 即时 | 关后照常记时 |
| `enable_game_end_notify` | 通知 | bool | `true` | 即时 | 关后照常结算 |
| `enable_network_fluctuation_notify` | 通知 | bool | `true` | 即时 | 同游戏恢复提示，仅文本 |
| `enable_user_online_notify` | 通知 | bool | `false` | 即时 | 上线方向 |
| `enable_user_offline_notify` | 通知 | bool | `false` | 即时 | 下线方向，关闭清待确认 |
| `notify_send_image` | 通知 | bool | `true` | 即时 | 全局允许播报图片 |
| `notify_send_text` | 通知 | bool | `true` | 即时 | 全局允许播报文字 |
| `notify_quiet_hours` | 通知 | string | `"0,0"` | 即时 | 两整点 0–23，同值关闭，可跨午夜 |
| `enable_proxy` | 连接 | bool | `false` | 部署 | 重建网络客户与请求池 |
| `proxy_url` | 连接 | string | `""` | 凭据 | 可含认证信息，HTTP、HTTPS、SOCKS 按运行时验证 |
| `font_download_enabled` | 字体 | bool | `true` | 部署 | 首次渲染从华为下载 HarmonyOS Sans SC，关闭后可离线导入 |
| `font_pack_url` | 字体 | string | `""` | 部署 | 旧配置兼容字段，已停用镜像下载 |
| `font_download_timeout_sec` | 字体 | int | `600` | 部署 | 正整数秒，独立于状态请求 |
| `steam_api_base` | 连接 | string | `""` | 部署 | Web API 基址，空值走官方 |
| `steam_store_base` | 连接 | string | `""` | 部署 | 商店基址，空值走官方 |
| `sgdb_api_base` | 连接 | string | `""` | 部署 | 封面服务基址，空值走官方 |
| `qq_official_enabled` | QQ | bool | `false` | 面板 | 仅影响本插件的官方面板能力 |
| `qq_official_appid` | QQ | string | `""` | 面板 | 5–20 位数字字符串，保留前导零 |
| `qq_official_secret` | QQ | string | `""` | 凭据 | 不回显，掩码提交保留原值 |
| `qq_official_callback_url` | QQ | string | `""` | 面板 | 记录并验证 URL，不改宿主 Webhook |
| `qq_official_message_format` | QQ | string | `"plain"` | 面板 | plain 或 markdown，验证实际可用性 |
| `qq_menu_enabled` | QQ | bool | `false` | 面板 | 开关不代表适配器一定支持 |
| `qq_menu_scope` | QQ | string | `"group"` | 面板 | group 或 c2c，变更先处理旧面板 |
| `qq_menu_group_openids` | QQ | list | `[]` | 面板 | 字符串数组，保留大小写及下划线 |
| `qq_menu_commands` | QQ | list | `内置 5 项` | 面板 | 最多 20 项，斜杠开头，去重并保持顺序 |
| `qq_menu_panel_id` | QQ | string | `""` | 运行态 | 绑定已验证的应用和场景，禁止普通配置覆盖 |
| `ssl_ca_file` | 连接 | string | `""` | 部署 | 校验 PEM 与部署路径可读性，不关闭 TLS 校验 |
| `cache_avatar_hours` | 缓存 | int | `24` | 即时 | 头像，非负小时，0 不过期 |
| `cache_avatar_frame_hours` | 缓存 | int | `720` | 即时 | 头像框，Schema 720 小时，运行时代码另见下文 |
| `cache_cover_vertical_hours` | 缓存 | int | `0` | 即时 | 竖图，非负小时，0 不过期 |
| `cache_cover_horizontal_hours` | 缓存 | int | `0` | 即时 | 横图，非负小时，0 不过期 |
| `game_filter_mode` | 过滤 | string | `"全部游戏"` | 即时 | 全部游戏、白名单或黑名单 |
| `game_filter_ids` | 过滤 | string | `""` | 即时 | 逗号串，解析为规范 AppID 集合，空表不拦 |
| `rank_push_hour` | 排行 | int | `8` | 重排 | 0–23，按实例时区 |
| `rank_push_minute` | 排行 | int | `30` | 重排 | 0–59，与小时一起更新 |
| `enable_owned_games_notify` | 游戏库 | bool | `false` | 即时 | 控制播报和重试，关闭仍同步 |
| `owned_games_poll_interval` | 游戏库 | int | `1800` | 重排 | 至少 600 秒 |
| `owned_games_include_free` | 游戏库 | bool | `true` | 即时 | 是否含玩过的免费游戏，变更静默重建基线 |
| `owned_games_max_per_notify` | 游戏库 | int | `5` | 即时 | 1–20，详细模式超出改文本 |
| `owned_games_daily_budget` | 游戏库 | int | `3000` | 即时 | 设置层正整数，原运行时下限 50，按 04:00 重置 |
| `owned_games_ignore_appids` | 游戏库 | string | `""` | 即时 | 忽略播报，仍保留库内 ID |
| `owned_games_grace_days` | 游戏库 | int | `7` | 即时 | 非负天数，重现抑制 |
| `owned_games_notify_style` | 游戏库 | string | `"auto"` | 即时 | auto、detailed、compact |
| `owned_games_auto_compact_threshold` | 游戏库 | int | `3` | 即时 | 1–20，达到阈值改合并图 |
| `owned_games_compact_page_size` | 游戏库 | int | `8` | 即时 | 1–20，每页条数 |
| `owned_games_compact_max_pages` | 游戏库 | int | `3` | 即时 | 1–10，超限不再发页 |
| `owned_games_compact_cover_concurrency` | 游戏库 | int | `4` | 即时 | 1–8，独立封面并发上限 |

### 容易误判的旧值

1. `_conf_schema.json` 的头像框为 720 小时，`src/presentation/renderers/game_start.py:50` 的内部回退为 604800 秒（7 天）。目标优先读显式配置，未设采用 Schema 的 720 小时。测试覆盖 0 和过期刷新。SGDB 配置提示称必填，README 标为可选。目标按可降级增强处理。
2. `runtime_config.py` 还读取 `max_achievement_notifications`（5）、`poll_interval_mid_sec`、`poll_interval_long_sec`，它们不在上述 63 项内。前者作为兼容上限，后两项只进迁移报告，六档调度使用 `smart_poll_intervals`。`steam_ids` 和 `group_steam_ids` 归入名单导入。README 的 `poll_interval_sec` 不是正式键，不能默默改成固定轮询。
3. `settings_update.py` 中布尔词、枚举、URL、数字和 AppID 分开处理。`"false"` 不得按 JS 真值转换。旧静默字段解析失败时关闭静默并标警，后台新写入非法值应拒绝。Admin 端读回只返回配置状态或固定掩码，旧端点、代理、CA 路径也不可直接展示。
4. `price_currency`、`price_region`、`price_compare_regions` 的候选值直接从源 Schema 生成两端选项测试。`qq_menu_commands` 的 5 项默认是 help、list、rank、rank 7、rank 30，均带 `/steam`。保留原中文说明和顺序。将 `.astrbot-plugin/i18n/zh-CN.json` 和 `en-US.json` 映射到各宿主语言资源，检查所有配置键均有标签。

## 3. 管理台接口逐项映射

上游 `src/presentation/web/admin_api.py` 共 37 个注册点。下表的操作名属于自定义应用层接口，供 ChatLuna 页面和 Koishi Console 各自封装。不要直接暴露旧 URL 或照搬 AstrBot 页面通信脚本。所有接口均先鉴别操作者和实例，读操作也要校验作用域。P8 完成两端页面和服务授权。测试只在隔离环境调用。

| 源行 | 方法与相对路径 | 目标操作 | 处理要求 |
|---:|---|---|---|
| 175 | `GET /dashboard/stats` | `ssm.dashboard_stats` | 限定统计范围，图片走受控临时资源 |
| 176 | `GET /dashboard/rank-image` | `ssm.dashboard_rank_image` | 限定统计范围，图片走受控临时资源 |
| 177 | `GET /gantt/data` | `ssm.gantt_data` | 按时区截取明细，限制时间窗 |
| 178 | `GET /heatmap/data` | `ssm.heatmap_data` | 按旧统计逻辑分桶，验证跨日与空值 |
| 179 | `GET /heatmap/player/<steamid>` | `ssm.heatmap_player` | 按旧统计逻辑分桶，验证跨日与空值 |
| 180 | `GET /heatmap/activity` | `ssm.heatmap_activity` | 按旧统计逻辑分桶，验证跨日与空值 |
| 181 | `GET /groups` | `ssm.groups_list` | 复用名单服务，批量写入返回逐项结果 |
| 182 | `GET /groups/names` | `ssm.groups_names` | 复用名单服务，批量写入返回逐项结果 |
| 183 | `POST /groups/add` | `ssm.groups_add` | 复用名单服务，批量写入返回逐项结果 |
| 184 | `POST /groups/delete` | `ssm.groups_delete` | 复用名单服务，批量写入返回逐项结果 |
| 185 | `POST /groups/add-group` | `ssm.groups_add_group` | 复用名单服务，批量写入返回逐项结果 |
| 186 | `POST /groups/delete-group` | `ssm.groups_delete_group` | 复用名单服务，批量写入返回逐项结果 |
| 187 | `POST /groups/import-batch` | `ssm.groups_import_batch` | 复用名单服务，批量写入返回逐项结果 |
| 188 | `GET /groups/<group_id>/players` | `ssm.group_players` | 复用名单服务，批量写入返回逐项结果 |
| 189 | `GET /bindings` | `ssm.bindings_list` | 区分备注与绑定，按平台和机器人隔离，后台保存即生效 |
| 190 | `POST /bindings/add` | `ssm.bindings_add` | 区分备注与绑定，按平台和机器人隔离，后台保存即生效 |
| 191 | `POST /bindings/delete` | `ssm.bindings_delete` | 区分备注与绑定，按平台和机器人隔离，后台保存即生效 |
| 192 | `POST /bindings/update` | `ssm.bindings_update` | 区分备注与绑定，按平台和机器人隔离，后台保存即生效 |
| 193 | `GET /push/settings` | `ssm.push_settings` | 区分联动与每日榜，写前预览目标 |
| 194 | `POST /push/update` | `ssm.push_update` | 区分联动与每日榜，写前预览目标 |
| 195 | `POST /push/groups/add` | `ssm.push_group_add` | 区分联动与每日榜，写前预览目标 |
| 196 | `POST /push/groups/remove` | `ssm.push_group_remove` | 区分联动与每日榜，写前预览目标 |
| 197 | `POST /push/rank-scope` | `ssm.push_rank_scope` | 区分联动与每日榜，写前预览目标 |
| 198 | `GET /settings` | `ssm.settings_get` | 使用公共校验器，仅允许白名单字段 |
| 199 | `POST /settings/update` | `ssm.settings_update` | 使用公共校验器，仅允许白名单字段 |
| 200 | `GET /qq-official/settings` | `ssm.qq_official_settings_get` | 校验能力和归属，秘密不回显 |
| 201 | `POST /qq-official/settings` | `ssm.qq_official_settings_update` | 校验能力和归属，秘密不回显 |
| 202 | `POST /qq-official/settings/reset` | `ssm.qq_official_settings_reset` | 校验能力和归属，秘密不回显 |
| 203 | `GET /permissions` | `ssm.permissions_list` | 读取生效策略，写入需宿主授权能力 |
| 204 | `POST /permissions/update` | `ssm.permissions_update` | 读取生效策略，写入需宿主授权能力 |
| 205 | `GET /players/search` | `ssm.players_search` | 只允许有权限的名单，分页并限制查询 |
| 206 | `GET /players/avatar/<steamid>` | `ssm.player_avatar` | 只允许有权限的名单，分页并限制查询 |
| 207 | `GET /players/info/<steamid>` | `ssm.player_info` | 只允许有权限的名单，分页并限制查询 |
| 208 | `GET /games/cover/<gameid>` | `ssm.game_cover` | 按 AppID 获取图片，不接受任意 URL |
| 209 | `GET /test/steam` | `ssm.test_steam` | 管理员诊断，脱敏、限频、禁用任意目的地 |
| 210 | `GET /test/cover` | `ssm.test_cover` | 管理员诊断，脱敏、限频、禁用任意目的地 |
| 211 | `GET /test/steamid/<steamid>` | `ssm.test_steamid` | 管理员诊断，脱敏、限频、禁用任意目的地 |

### 页面交付标准

- 统计页对照 `pages/steam-monitor/app.js`、`src/presentation/web/statistics.py` 和 `response_cache.py`。固定一份跨午夜、多群、含进行中会话的样本，比较仪表盘数值、排名、甘特条起止、热力格和空数据。缓存键包含实例、权限范围、时区及查询条件，写入成功后失效。
- 群与绑定页提供当前机器人、群、主/联动、路由验证、缺失身份、冲突和最近同步状态。变更时带版本号，冲突返回最新版本供重新预览。群名称或头像获取失败不影响列表。
- 权限页展示当前宿主规则及来源，写入仅限插件自身授权范围。宿主无可用写接口时提供只读矩阵及宿主设置入口，登记为兼容差异。禁止直接改框架配置文件、模拟保存成功或越过宿主拒绝。
- QQ 官方面板沿用 `qqofficial_settings.py` 的输入约束，保留校验、掩码、重置和场景切换。菜单同步、查询、删除按应用串行化，仅在已验证的平台启用。同步菜单不能顺便注册命令。未启用时说明原因，不影响其余功能。
