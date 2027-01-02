// Each entry starts with its command key so the help follows the same access rules as execution.
const sections = [
  ['玩家与查价', [
    'list [text] - 查看本群玩家状态，默认发图，text 看文字',
    'steamwho @用户 - 查看已绑定玩家的即时状态',
    '在干嘛 @用户 - 同 /steamwho',
    'price [游戏名或商店链接] - 查现价、史低与地区价差，180 秒内回复编号',
    'px [游戏名或商店链接] - 直接查询第一项',
    'game [AppID] - 查看 Steam 商店详情',
    'openbox [玩家ID] - 查看玩家公开资料',
    'mygames [关键词] - 查询本人游戏库，建议私聊使用',
    'rank [昨日或天数] [text] - 查看本群游玩时长排行，默认今日',
    'config - 查看本群监控和通知设置',
    'help - 查看可用指令',
  ]],
  ['群监控与名单', [
    'on - 开启本群监控和推送',
    'off - 暂停本群监控和推送，保留名单',
    'addid [玩家ID] [@用户] [昵称] - 添加玩家，可同时绑定群成员',
    'delid [玩家ID] - 移除本群订阅',
    'push_group [玩家ID] - 将本群加入联动推送',
    'delpush_group [玩家ID] [频道ID] - 移除联动，默认本群',
    'alllist [text] - 查看全部群的玩家状态',
    'allrank [昨日或天数] [text] - 查看跨群排行',
  ]],
  ['排行、入库与成就', [
    'rank_on - 订阅本群昨日榜，切换为分群排行',
    'rank_on all - 订阅并切换为全局排行',
    'rank_on list - 查看排行订阅状态',
    'rank_on test - 预览昨日榜',
    'rank_on del [频道ID] - 取消订阅，默认本群',
    'syncgames [now] - 同步本群游戏库，now 按设置播报新增',
    'syncgames retry - 重试本群已确认失败的入库消息',
    'achievement_on - 开启本群成就推送',
    'achievement_off - 关闭本群成就推送',
    'achievement_blacklist list [text] [页码] - 查看成就查询黑名单',
    'achievement_blacklist names - 补全游戏名',
    'achievement_blacklist verify - 复核历史记录',
    'achievement_blacklist add [AppID] - 加入成就查询黑名单',
    'achievement_blacklist del [AppID或all] - 移除一项或清空',
  ]],
  ['设置与维护', [
    'set [参数] [值] - 修改实例设置',
    'style [glass|classic] - 查看或切换毛玻璃、经典主题',
    'bl [AppID] - 加入游戏黑名单，多个 ID 用逗号分隔',
    'bl list - 查看游戏过滤模式和名单',
    'bl del [AppID] - 从过滤名单移除',
    'fonts - 查看中文字体包状态',
    'fonts download - 从华为下载 HarmonyOS Sans SC（约 52 MB，下载即表示接受华为字体许可）',
    'fonts import - 从实例 fonts 目录导入官方原包 HarmonyOS-Sans.zip',
    'fonts clean - 清理受管鸿蒙字体，保留用户放入的 ZIP',
    'steam清除缓存 - 清理头像和封面缓存',
    'qq菜单状态 - 查看 QQ 官方指令面板',
    'qq菜单同步 - 创建或更新指令面板',
    'qq菜单删除 - 删除受管指令面板',
    'rs - 重置运行状态并停用监控，需确认',
    'clear_groupids [频道ID] - 清理指定群订阅，需确认',
    'clear_allids - 清理所有群和订阅，需确认',
  ]],
  ['卡片预览', [
    'test_presence_render [玩家ID] [online|offline] - 预览上下线',
    'test_game_start_render [玩家ID] [AppID] - 预览开局',
    'test_game_end_render [玩家ID] [AppID] - 预览结束',
    'test_achievement_render [玩家ID] [AppID] - 预览成就',
    'test_owned_render [玩家ID] [AppID] - 预览入库',
  ]],
] as const

export function helpText(allowed: (key: string) => boolean, topic: string) {
  const result = ['Steam 状态监控 · 可用指令']
  for (const [title, entries] of sections) {
    const lines: string[] = []
    for (const entry of entries) {
      const key = entry.split(' ', 1)[0]
      if (!allowed(key)) continue
      const direct = ['steamwho', '在干嘛', 'steam清除缓存'].includes(key)
      lines.push((direct ? '/' : '/steam ') + entry)
    }
    if (!lines.length) continue
    if (title === '卡片预览') {
      if (topic === '预览') return ['Steam 状态监控 · 卡片预览', ...lines].join('\n')
      result.push('/steam help 预览 - 查看卡片测试指令')
    } else result.push('', '【' + title + '】', ...lines)
  }
  return result.join('\n')
}
