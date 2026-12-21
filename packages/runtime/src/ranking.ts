import { members, rankCard, rankLines, rankPlayers, targetKey, type Route, type State } from '../../core/src/state'

export function setRankScope(s: State, global: boolean) {
  s.settings.globalRank = global
  for (const [id, d] of Object.entries(s.delivery)) {
    if (d.kind === 'rank' && !!d.globalRank !== global) delete s.delivery[id]
  }
}

export function setRankSubscription(s: State, key: string, enabled: boolean) {
  if (enabled) {
    s.rank_target[key] = true
    return
  }
  delete s.rank_target[key]
  for (const [id, d] of Object.entries(s.delivery)) {
    if (d.kind === 'rank' && d.target === key) delete s.delivery[id]
  }
}

// Only authorization and roster changes invalidate work in progress. Polling updates
// snapshots and next-poll times without changing a watch's version.
export function rankScope(s: State, key: string, global: boolean) {
  return JSON.stringify([
    s.target[key]?.createdAt, !!s.rank_target[key], !!s.settings.globalRank,
    members(s, global ? undefined : key).map(sid => [sid, s.watch[sid].version]),
  ])
}

// Repository writes replace the state object, so these are stable snapshots.
export function staleRankReply(before: State, after: State, route: Route, name: string, input: string) {
  if (before === after) return false
  const preview = name === 'rank_on' && /^test(?:\s|$)/.test(input.trim())
  if (!preview && name !== 'rank' && name !== 'allrank') return false
  const global = name === 'allrank' || preview && !!before.settings.globalRank
  const key = targetKey(route)
  return before.settings.commandRules?.[name] !== after.settings.commandRules?.[name] ||
    rankScope(before, key, global) !== rankScope(after, key, global)
}

export function dailyRank(s: State, key: string, day: string) {
  const players = rankPlayers(s, [day], s.settings.globalRank ? undefined : key)
  if (!players.length) return
  return {
    rankDay: day,
    card: rankCard(players, '昨日', day),
    message: ['Steam 昨日排行 ' + day, ...rankLines(players)].join('\n'),
  }
}

// Rewrite persisted rank payloads in the same journal as a roster change.
// A reader predating rankDay must not see the previous roster on rollback.
// Never touch claimed or ambiguous deliveries: their acknowledgements own them.
export function refreshQueuedRanks(before: State, draft: State) {
  if (draft.migration.frozen) return
  let labelsChanged: boolean | undefined
  for (const [key, item] of Object.entries(draft.delivery)) {
    if (item.kind !== 'rank' || item.status !== 'queued' || !before.delivery[key]) continue
    const global = !!item.globalRank
    labelsChanged ??= JSON.stringify([before.remark,before.binding]) !== JSON.stringify([draft.remark,draft.binding])
    if (!labelsChanged && rankScope(before,item.target,global) === rankScope(draft,item.target,global)) continue
    const rank = item.rankDay && draft.target[item.target]?.verified && draft.rank_target[item.target] &&
      global === !!draft.settings.globalRank && dailyRank(draft,item.target,item.rankDay)
    if (!rank) { delete draft.delivery[key]; continue }
    rank.card.clock = item.card?.clock
    Object.assign(item,rank)
  }
}
