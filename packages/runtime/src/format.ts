import type { Card } from '../../core/src/state'

// Python formats exact ties to even. At one decimal place .25 rounds down.
export function decimal(value: number) {
  return (value % 1 === .25 ? Math.floor(value) + .2 : value).toFixed(1)
}

export function duration(minutes: number) {
  return minutes >= 60 ? decimal(minutes / 60) + '小时' : decimal(minutes) + '分钟'
}

export function gameText(kind: 'start' | 'end' | 'fluctuation', name: string, game: string, minutes?: number) {
  if (kind === 'start') return `🟢【${name}】开始游玩 ${game}`
  if (kind === 'fluctuation') return `📡 网络波动：${name} 在游玩 ${game} 时重启游戏/网络波动了`
  return `👋 【${name}】 不玩 ${game}，游玩时间 ${minutes == null ? '未知' : duration(minutes)}`
}

export function presenceText(kind: 'online' | 'offline', name: string, minutes?: number) {
  if (kind === 'online') return `🔵【${name}】已上线`
  return `🌑【${name}】已离线` + (minutes == null ? '' : `，本次在线 ${duration(minutes)}`)
}

export function achievementText(name: string, game: string, lines: string[] = []) {
  return [`🏆【${name}】在 ${game} 解锁成就：`, ...lines].join('\n')
}

export function ownedText(name: string, game: string, total: number) {
  return `📚【${name}】新入库 ${game}（当前共 ${total} 款）`
}

// Always keep the full text as a fallback when the image is unavailable.
export function caption(card: Card, withImage: boolean) {
  const { player, kind, games, minutes } = card
  if (!player || !games.length) return
  const game = games[0].name
  if (kind === 'start' || kind === 'end') return gameText(kind, player, game, minutes)
  if (kind === 'achievement') return achievementText(player, game, withImage ? [] : card.lines)
  if (kind === 'owned' && card.ownedCount != null) {
    if (!card.compact) return ownedText(player, game, card.ownedCount)
    if (withImage) {
      const summary = ownedText(player, (card.addedCount ?? games.length) + ' 款', card.ownedCount)
      return card.page === 1 ? summary + '\n第 1/' + card.pages + ' 页' : summary
    }
  }
}
