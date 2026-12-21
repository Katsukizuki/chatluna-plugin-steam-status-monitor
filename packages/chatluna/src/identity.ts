interface Subject {
  platform?: string
  selfId?: string
  user?: string
  isDirect?: boolean
  channel?: string
  guild?: string
  route?: string
}

export interface ToolCall {
  actor?: Subject
  principal?: {
    subject?: Subject
    turnId?: string
    source?: string
    mixed?: boolean
    contextTainted?: boolean
    wakingPrincipals?: (Subject & { source?: string })[]
  }
  signal?: AbortSignal
}

export function currentUser(call: ToolCall) {
  const p = call?.principal
  if (!p?.turnId || p.source !== 'chat' || p.mixed !== false || p.contextTainted !== false ||
    !Array.isArray(p.wakingPrincipals) || p.wakingPrincipals.length !== 1) return
  const person = p.wakingPrincipals[0]
  if (person?.source !== 'chat' || person.isDirect !== true) return
  const { platform, selfId, user } = person
  if (!platform || !selfId || !user || ![platform, selfId, user].every(x => typeof x === 'string')) return
  for (const subject of [p.subject, call.actor]) {
    if (subject?.user !== user || subject.platform !== platform || subject.selfId !== selfId || subject.isDirect !== true) return
    for (const key of ['channel', 'guild', 'route'] as const) {
      if (subject[key] && subject[key] !== person[key]) return
    }
  }
  return { platform, selfId, userId: user }
}
