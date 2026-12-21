export interface Playing {
  sid: string
  groupId: string
  gameId: string
  state: 'playing' | 'confirming_exit' | 'closed'
  startedAt: number
  exitDeadline?: number
  exitedAt?: number
  closedAt?: number
}

export interface GameEvent {
  kind: 'started' | 'closed' | 'fluctuation'
  session: Playing
}

export interface Snapshot {
  steamid: string
  name?: string
  avatar?: string
  gameid?: string | number | null
  gameextrainfo?: string
  visibility?: number
  personastate?: unknown
  lastlogoff?: number
}

export function gameId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  if (typeof value === 'string' && value.trim() && value.trim() !== '0') return value.trim()
}

export function online(snapshot?: Partial<Snapshot> | null): boolean | null {
  if (gameId(snapshot?.gameid)) return true
  const state = snapshot?.personastate
  return typeof state === 'number' && Number.isInteger(state) && state >= 0 && state <= 6 ? state > 0 : null
}

export const debounce = 180_000

export function minutes(session: Playing) {
  return Math.max(0, ((session.exitedAt ?? session.closedAt ?? session.startedAt) - session.startedAt) / 60_000)
}

// Timestamps are milliseconds. A missing response is never passed in as an idle player.
export function observe(session: Playing | null, sid: string, groupId: string, current: string | undefined, now: number) {
  const events: GameEvent[] = []
  if (session && session.state !== 'closed') {
    if (session.state === 'playing') {
      if (session.gameId === current) return { session, events }
      if (!current) {
        const waiting: Playing = { ...session, state: 'confirming_exit', exitedAt: now, exitDeadline: now + debounce }
        return { session: waiting, events }
      }
    } else {
      const deadline = session.exitDeadline ?? now
      if (current === session.gameId && now <= deadline) {
        const resumed: Playing = { ...session, state: 'playing', exitedAt: undefined, exitDeadline: undefined }
        events.push({ kind: 'fluctuation', session: resumed })
        return { session: resumed, events }
      }
      if (!current && now < deadline) return { session, events }
    }
    session = { ...session, state: 'closed', exitedAt: session.exitedAt ?? now, closedAt: now, exitDeadline: undefined }
    events.push({ kind: 'closed', session })
  }
  if (current) {
    session = { sid, groupId, gameId: current, state: 'playing', startedAt: now }
    events.push({ kind: 'started', session })
  }
  return { session, events }
}

export interface Presence {
  since?: number
  pending?: { detected: number, deadline?: number, lastSeen: number, since?: number }
}

export function expirePresence(presence: Presence, now: number) {
  if (presence.pending && now - presence.pending.lastSeen > 900_000) delete presence.pending
}

export function updatePresence(
  presence: Presence, previous: boolean | undefined, next: boolean | null,
  started: number, observed: number, offlineEnabled: boolean,
) {
  expirePresence(presence, observed)
  if (!offlineEnabled) delete presence.pending
  if (next === null) return
  const pending = presence.pending
  if (next) {
    if (pending) {
      presence.since = observed <= (pending.deadline ?? pending.detected + debounce) ? pending.since ?? observed : observed
      delete presence.pending
    } else if (previous === false || presence.since === undefined) {
      presence.since = observed
      if (previous === false) return { kind: 'online' as const, at: observed }
    }
  } else {
    if (pending) {
      pending.lastSeen = observed
      if (previous !== undefined && started >= (pending.deadline ?? pending.detected + debounce)) {
        delete presence.pending
        return { kind: 'offline' as const, at: pending.detected, since: pending.since }
      }
    } else if (offlineEnabled && previous === true) {
      presence.pending = { detected: observed, lastSeen: observed, since: presence.since }
    }
    delete presence.since
  }
}
