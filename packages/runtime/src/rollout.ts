import { targets, type State } from '../../core/src/state'
import type { Config, Settings } from '../../core/src/config'

export type Policy = Settings & Partial<Pick<Config, 'deliveryMode' | 'pilotTargets'>>

// Check the whole selected cohort. A newly linked group invalidates an old
// pilot selection, even when it is a secondary destination of another player.
export function scope(s: State, c: Policy) {
  const mode = c.deliveryMode ?? 'live'
  const selected = new Set(c.pilotTargets || [])
  const all = Object.keys(s.target)
  const missing = [...selected].filter(k => !s.target[k]?.verified).length
  let split = 0
  if (mode === 'pilot') for (const sid of Object.keys(s.watch)) {
    const keys = targets(s, sid)
    if (keys.some(k => selected.has(k)) && !keys.every(k => selected.has(k))) split++
  }
  const open = mode === 'live' || mode === 'pilot' && selected.size > 0 && !missing && !split
  const globalRankBlocked = mode === 'pilot' && !!s.settings.globalRank && all.some(k => !selected.has(k))
  const allows = (key: string, rank: boolean) => open && (mode === 'live' ||
    (selected.has(key) && !(rank && globalRankBlocked)))
  return { allows, status: { mode, open, selected: selected.size, missing, split, globalRankBlocked,
    unverified: all.filter(k => !s.target[k].verified).length,
    unverifiedBindings: Object.values(s.binding).filter(b => b.verified === false).length,
    counters: { ...s.metrics } } }
}
export function permits(s: State, c: Policy, target: string, rank: boolean) {
  return c.deliveryMode === undefined || c.deliveryMode === 'live' ||
    c.deliveryMode === 'pilot' && scope(s,c).allows(target,rank)
}
export function count(s: State, key: 'expired' | 'overflow' | 'suppressed' | 'renderFailed' | 'confirmed' | 'uncertain' | 'retryExhausted') {
  s.metrics[key] = (s.metrics[key] ?? 0) + 1
}
