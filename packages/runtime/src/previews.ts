import { setting, UserError } from '../../core/src/config'
import type { Card } from '../../core/src/state'
import { displayName } from '../../core/src/state'
import { calendar } from '../../core/src/rules'
import { resolveId } from './steam'
import type { Monitor } from './monitor'

export const previewCommands = ['test_presence_render', 'test_achievement_render', 'test_game_start_render', 'test_game_end_render', 'test_owned_render']

export async function preview(m: Monitor, name: string, raw: string): Promise<Card> {
  const c = m.settings()
  const [id, ...args] = raw.split(/\s+/)
  const sid = await resolveId(id, m.deps.steam, m.signal)
  const s = m.deps.repo.read()
  const last = args.at(-1)
  let theme = c.image_render_style
  if (last && /^(glass|classic|毛玻璃|极光|玻璃|经典|原版)$/i.test(last)) theme = setting('image_render_style', args.pop()).image_render_style!
  const snapshot = s.watch[sid]?.snapshot || (c.steam_api_key ? (await m.deps.steam.summaries([sid], m.signal).catch(() => []))[0] : undefined)
  const label = displayName(s, sid)
  const player = label === sid ? snapshot?.name || sid : label
  const time = calendar(c.timeZone)(m.deps.now())
  const base = { theme, sid, player, avatar: snapshot?.avatar, day: time.date(), clock: time.clock }
  const integer = (str: string, max = 100000) => {
    if (!/^\d+$/.test(str) || +str < 1 || +str > max) throw new UserError('请输入 1–' + max + ' 的整数。')
    return Number(str)
  }
  if (name === 'test_presence_render') {
    const [mode = 'online', time = '120'] = args
    const kind = ['offline', 'off', '下线', '离线'].includes(mode.toLowerCase()) ? 'offline' : ['on', '上线', '在线'].includes(mode) ? 'online' : mode.toLowerCase()
    if (args.length > 2 || (kind !== 'online' && kind !== 'offline')) throw new UserError('请选择 online 或 offline。')
    return { ...base, kind, theme: 'glass', title: player + (kind === 'online' ? ' 已上线' : ' 已下线'),
      games: [], minutes: integer(time), lines: [(kind === 'online' ? '离线 ' : '在线 ') + integer(time) + ' 分钟'] }
  }
  const appid = args.shift() || ''
  if (!/^[1-9]\d{0,9}$/.test(appid)) throw new UserError('请指定游戏 AppID。')
  const game = s.playing[sid]?.gameId === appid ? s.playing[sid].title :
    Object.values(s.history).find(x => x.gameId === appid)?.title ||
    s.library[sid]?.recent.find(x => x.appid === appid)?.name || 'Steam AppID ' + appid
  const games = [{ appid, name: game }]
  if (name === 'test_achievement_render' && args.length <= 1) {
    const count = integer(args[0] || '3', 20)
    const actual = c.steam_api_key ? await m.deps.steam.achievements?.(sid, appid, m.signal).catch(() => undefined) : undefined
    const achievements = actual?.length ? actual.sort((a, b) => b.at - a.at).slice(0, count)
      : Array.from({ length: count }, (_, i) => ({ id: '', name: '示例成就 ' + (i + 1) }))
    return { ...base, kind: 'achievement', title: player + ' 解锁成就', games, achievements,
      unlocked: actual?.length, lines: achievements.map(a => a.name) }
  }
  if (name === 'test_game_start_render' && !args.length) return { ...base, kind: 'start', title: player + ' 开始游玩', games }
  if (name === 'test_game_end_render') {
    const [minutes = '120', end, ...hint] = args
    return { ...base, kind: 'end', title: player + ' 结束游玩', games, minutes: integer(minutes), clock: end || base.clock,
      lines: ['本次游玩 ' + integer(minutes) + ' 分钟' + (end ? '   /   ' + end : '')], note: hint.join(' ') }
  }
  if (name === 'test_owned_render' && args.length <= 1 && ['', 'plain', 'detailed', 'compact'].includes(args[0] || '')) {
    if (args[0] === 'compact') games.push({ appid: '', name: '示例游戏' })
    return { ...base, kind: 'owned', title: player + ' 新入库', games, plain: args[0] === 'plain',
      ownedCount: s.library[sid]?.ids.length, compact: args[0] === 'compact', addedCount: games.length }
  }
  throw new UserError('预览参数无效，主题请选择 glass 或 classic。')
}

export function replyCard(name: string, input: string, text: string): Card | undefined {
  if (['alllist', 'list', 'rank', 'allrank'].includes(name) && /\btext\b/i.test(input)) return
  const [title, ...lines] = text.split('\n')
  if (['list', 'alllist'].includes(name) && title.includes(' · ')) return { kind: 'list', title: '玩家动态', lines: [title, ...lines], games: [] }
  if (['rank', 'allrank', 'rank_on'].includes(name) && lines.length) return { kind: 'rank', title, lines, games: [] }
  if (name === 'achievement_blacklist' && title.startsWith('成就黑名单 ') && !/\btext\b/i.test(input))
    return { kind: 'blacklist', title, lines, games: [] }
  if (['price', 'px', 'game'].includes(name) && lines.length && !title.includes('180 秒')) {
    const appid = lines.at(-1)?.match(/^https:\/\/store\.steampowered\.com\/app\/(\d+)\/?$/)?.[1]
    if (appid) lines.pop()
    return { kind: name === 'game' ? 'store' : 'price', title: appid ? 'Steam   /   ' + (name === 'game' ? '商店详情' : '价格查询') : title,
      lines, games: appid ? [{ appid, name: title }] : [] }
  }
}
