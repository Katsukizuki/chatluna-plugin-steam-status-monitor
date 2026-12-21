import { setting } from '../../core/src/config'
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { emptyState, targetKey, targets, userKey, type Route, type State } from '../../core/src/state'
import type { Repository } from '../../runtime/src/repository'

const files = ['steam_groups', 'push_groups', 'notify_sessions', 'group_switches', 'bind_data',
  'playing_sessions', 'presence_state', 'play_records', 'session_records', 'rank_push_groups',
  'owned_games', 'achievement_blacklist'] as const
type FileKey = typeof files[number]
type Row = Record<string, unknown>
const hash = (text: Buffer | string) => createHash('sha256').update(text).digest('hex')
const record = (x: unknown): x is Row => !!x && typeof x === 'object' && !Array.isArray(x)
const object = (x: unknown): Row => record(x) ? x : {}
const list = (x: unknown): unknown[] => Array.isArray(x) ? x : []
const string = (x: unknown): x is string => typeof x === 'string' && !!x.trim()
const validSid = (x: unknown): x is string => string(x) && /^\d{17}$/.test(x)
const app = (x: unknown) => /^[1-9]\d*$/.test(String(x)) && Number(x) <= 4294967295
const date = (x: unknown): x is string => string(x) && /^\d{4}-\d\d-\d\d$/.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(x).toISOString().startsWith(x)
const ms = (x: unknown) => typeof x === 'number' && x >= 0 && Number.isSafeInteger(Math.round(x * 1000)) ? Math.round(x * 1000) : NaN

function parse(bytes: Buffer) {
  // V8's reviver context provides the exact digits, including for a bare 17-digit ID.
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), function (
    key: string, value: unknown, context?: { source?: string },
  ) {
    if (Object.hasOwn(Object.prototype, key)) throw Error('invalid key')
    if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      if (!context?.source || !/^\d+$/.test(context.source)) throw Error('unsafe number')
      return context.source
    }
    return value
  }) as unknown
}

async function localFile(file: string) {
  const meta = await lstat(file)
  if (!meta.isFile() || meta.isSymbolicLink()) throw Error('requires a regular file')
  return readFile(file)
}

export async function preflight(dir: string, mapping?: string) {
  if (!(await lstat(dir)).isDirectory()) throw Error('requires a snapshot directory')
  const conflicts: Record<string, number> = {}
  const flag = (reason: string, n = 1) => { conflicts[reason] = (conflicts[reason] || 0) + n }
  const summary: Record<string, { sha256: string, records?: number, version?: number }> = {}
  const data: Partial<Record<FileKey, Row>> = {}
  const missing: FileKey[] = []
  for (const name of files) {
    try {
      const raw = await localFile(join(dir, name + '.json'))
      summary[name] = { sha256: hash(raw) }
      let value = parse(raw)
      if (Array.isArray(value) && name === 'rank_push_groups') value = { groups: value, all: false }
      if (Array.isArray(value) && name === 'achievement_blacklist') value = { entries: value, version: 1 }
      if (!record(value)) throw Error('invalid root')
      data[name] = value
      summary[name].records = Object.keys(value).length
      const v = value.schema_version ?? value.version
      if (typeof v === 'number') summary[name].version = v
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') missing.push(name)
      else flag(name + ':invalid-file')
    }
  }
  const notes: Record<string, number> = {}
  const note = (label: string) => { notes[label] = (notes[label] || 0) + 1 }
  if (data.presence_state && data.presence_state.schema_version !== 1) flag('unsupported-presence')
  const mapBytes = mapping ? await localFile(mapping) : Buffer.from('{}')
  const map = object(parse(mapBytes))
  if (!string(map.instanceId) || !/^[A-Za-z0-9_-]{1,48}$/.test(map.instanceId)) flag('missing-instance')
  try {
    if (!string(map.timeZone)) throw Error()
    new Intl.DateTimeFormat('en', { timeZone: map.timeZone })
  } catch { flag('invalid-timezone') }
  if (missing.includes('steam_groups') && record(map.group_steam_ids)) {
    data.steam_groups = map.group_steam_ids
    note('roster-from-config')
  }
  if (!data.steam_groups) flag('missing-primary-roster')
  const state = emptyState()
  if (map.settings != null && !record(map.settings)) flag('invalid-settings')
  for (const [key, value] of Object.entries(object(map.settings))) {
    try { state.settings.overrides = { ...state.settings.overrides, ...setting(key, value) } }
    catch { flag('unsupported-setting') }
  }
  for (const field of ['monitor', 'achievement']) {
    if (data.group_switches?.[field] !== undefined && !record(data.group_switches[field])) flag('invalid-switches')
  }
  if (data.rank_push_groups && (!Array.isArray(data.rank_push_groups.groups) ||
    (data.rank_push_groups.all !== undefined && typeof data.rank_push_groups.all !== 'boolean'))) flag('invalid-rank')
  if (map.routes !== undefined && !Array.isArray(map.routes)) flag('invalid-routes')
  if (map.users !== undefined && !Array.isArray(map.users)) flag('invalid-users')
  const legacy = new Map<string, Record<string, Row>>()
  async function auxiliary(name: string, label: string) {
    try {
      const raw = await localFile(join(dir, name + '.json'))
      summary[label] = { sha256: hash(raw) }
      const value = parse(raw)
      if (Array.isArray(value) && name.endsWith('_recent_games')) {
        summary[label].records = value.length
        return { recent: value.slice(-8) } as Row
      }
      if (!record(value)) throw Error()
      summary[label].records = Object.keys(value).length
      return value
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') flag(label + ':invalid-file')
      return {}
    }
  }
  if (missing.includes('presence_state')) {
    data.presence_state = { schema_version: 1,
      online_since: await auxiliary('presence_online_since', 'old-online'),
      pending_offline: await auxiliary('presence_pending_offline', 'old-offline') }
  }
  const recoverSessions = missing.includes('playing_sessions')
  if (recoverSessions) data.playing_sessions = {}
  for (const group of Object.keys(data.steam_groups || {})) {
    if (!/^[a-zA-Z0-9_-]{1,192}$/.test(group)) { flag('unsafe-legacy-group'); continue }
    const files: Record<string, Row> = {}
    const kinds = ['states', 'last_quit_times', 'recent_games', 'pending_logs']
    if (recoverSessions) kinds.push('pending_quit', 'start_play_times')
    for (const kind of kinds) files[kind] = await auxiliary('group_' + group + '_' + kind, 'group-' + legacy.size + '-' + kind)
    legacy.set(group, files)
  }
  for (const file of ['achievement_blacklist_verified.flag', 'achievements_cache.json']) {
    try {
      const raw = await localFile(join(dir, file))
      summary[file] = { sha256: hash(raw) }
      note('reference-only')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') flag('invalid-reference-file')
    }
  }
  const batch = hash(JSON.stringify(['4.15.0-v2', summary, hash(mapBytes)]))
  const routed = new Map<string, string>()
  const switches = data.group_switches
  for (const item of list(map.routes)) {
    const r = object(item), dest = object(r.target)
    const g = r.sourceGroup
    if (!string(g) || g === 'default' || !string(r.sourceInstance) || !['onebot', 'qq'].includes(String(r.sourceAdapter)) ||
      !string(dest.platform) || !string(dest.selfId) || !string(dest.channelId) || dest.channelId === 'default' ||
      (dest.guildId !== undefined && !string(dest.guildId))) { flag('invalid-route'); continue }
    const origin = data.notify_sessions?.[g]
    const prefix = r.sourceInstance + ':GroupMessage:'
    const source = string(origin) && origin.startsWith(prefix) ? origin.slice(prefix.length) : ''
    const equivalent = r.sourceAdapter === 'onebot' ? /^\d+$/.test(g) && (source === g || source === '0_' + g) :
      source === g && source !== '0_'
    if (!equivalent) { flag('route-source-mismatch'); continue }
    const route: Route = { platform: dest.platform, selfId: dest.selfId, channelId: dest.channelId, guildId: dest.guildId }
    const key = targetKey(route)
    if (routed.has(g) || state.target[key]) { flag('ambiguous-route'); continue }
    routed.set(g, key)
    const old = legacy.get(g)
    if (old) {
      state.legacy[key] = { recent: list(old.recent_games.recent).slice(-8), lastQuit: old.last_quit_times }
      if (Object.keys(old.pending_logs).length) note('logs-archived-in-source')
    }
    const getSwitch = (field: string) => {
      const v = object(switches?.[field])[g]
      if (v === undefined) return true
      if (typeof v !== 'boolean') flag('invalid-switch')
      return v === true
    }
    state.target[key] = { ...route, verified: false, createdAt: 0, monitor: getSwitch('monitor'), achievement: getSwitch('achievement') }
  }
  const owners = new Map<string, string>()
  for (const [group, ids] of Object.entries(data.steam_groups ?? {})) {
    if (!routed.has(group)) flag('unmapped-primary')
    if (!Array.isArray(ids)) flag('invalid-roster')
    for (const sid of new Set(list(ids))) {
      if (!validSid(sid)) { flag('invalid-sid'); continue }
      if (owners.has(sid)) { flag('multiple-primary'); continue }
      owners.set(sid, group)
      const primary = routed.get(group)
      if (primary) state.watch[sid] = { primary, version: hash(batch + sid), next: 0 }
    }
  }
  for (const [sid, groups] of Object.entries(data.push_groups ?? {})) {
    if (!state.watch[sid] || !Array.isArray(groups)) { flag('orphan-link'); continue }
    for (const g of new Set(groups)) {
      const key = routed.get(g)
      if (!key || key === state.watch[sid].primary) { flag('invalid-link'); continue }
      ;(state.link[sid] ??= []).push(key)
    }
  }
  const identities = new Map<string, Row>()
  for (const row of list(map.users)) {
    if (!record(row) || !string(row.legacyUser) || identities.has(row.legacyUser)) { flag('ambiguous-user'); continue }
    identities.set(row.legacyUser, row)
  }
  for (const [key, value] of Object.entries(data.bind_data ?? {})) {
    const { sid, nickname } = object(value)
    if (!validSid(sid)) { flag('invalid-binding'); continue }
    if (key.startsWith('__remark:')) {
      if (key === '__remark:' + sid && string(nickname) && nickname !== '*') state.remark[sid] = nickname
      else flag('invalid-remark')
      continue
    }
    const { platform, selfId, userId } = identities.get(key) || {}
    if (!string(platform) || !string(selfId) || !string(userId) || !state.watch[sid]) { flag('unverified-user'); continue }
    const id = userKey({ platform, selfId, channelId: '' }, userId)
    if (state.binding[id]) { flag('duplicate-binding'); continue }
    state.binding[id] = { sid, nickname: string(nickname) ? nickname : '*' }
  }
  const rank = data.rank_push_groups
  state.settings.globalRank = rank?.all === true
  for (const g of list(rank?.groups)) {
    const key = string(g) && routed.get(g)
    if (key) state.rank_target[key] = true
    else flag('unmapped-rank')
  }
  for (const [day, players] of Object.entries(data.play_records || {})) {
    if (!date(day) || !record(players)) { flag('invalid-daily'); continue }
    for (const [sid, games] of Object.entries(players)) {
      if (!validSid(sid) || !record(games)) { flag('invalid-daily'); continue }
      for (const [gameId, value] of Object.entries(games)) {
        const { minutes, name } = object(value)
        if (!gameId || typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes < 0) { flag('invalid-minutes'); continue }
        state.daily[JSON.stringify([day, sid, gameId])] = { sid, date: day, gameId, minutes, title: string(name) ? name : gameId }
      }
    }
  }
  const historyIds = new Map<string, string>()
  for (const [sid, rows] of Object.entries(data.session_records || {})) {
    if (!validSid(sid) || !Array.isArray(rows)) { flag('invalid-history'); continue }
    for (const entry of rows) {
      const row = object(entry)
      const start = ms(row.start_time), end = ms(row.end_time), gameId = String(row.gameid || '')
      if (!string(row.session_id) || !(start > 0 && end >= start) || !date(row.date) || !gameId ||
        typeof row.duration_min !== 'number' || row.duration_min < 0) { flag('invalid-history'); continue }
      const key = JSON.stringify([sid, gameId, start])
      const identity = JSON.stringify([sid, row.session_id])
      const value = { sid, gameId, title: String(row.game_name || gameId), start, end, minutes: row.duration_min,
        legacyId: row.session_id, date: row.date, group: routed.get(String(row.group_id)) || '' }
      if (historyIds.has(identity) || state.history[key]) {
        if (historyIds.get(identity) !== JSON.stringify(value)) flag('history-conflict')
        continue
      }
      historyIds.set(identity, JSON.stringify(value))
      state.history[key] = value
    }
  }
  for (const [sid, group] of owners) {
    const old = legacy.get(group)
    if (!old || !state.watch[sid]) continue
    const snap = object(old.states[sid])
    if (Object.keys(snap).length) state.watch[sid].snapshot = {
      steamid: sid, name: String(snap.personaname || snap.name || sid), personastate: snap.personastate,
      gameid: String(snap.gameid || ''), gameextrainfo: String(snap.gameextrainfo || ''),
    }
    if (!recoverSessions) continue
    const starts = old.start_play_times[sid]
    const exits = Object.entries(object(old.pending_quit[sid])).filter(([, v]) => record(v) && !v.notified)
    if (exits.length > 1) { flag('multiple-legacy-exits'); continue }
    const gameid = exits[0]?.[0] || String(snap.gameid || '')
    if (!gameid || gameid === '0') continue
    const pending = object(exits[0]?.[1])
    const started_at = pending.start_time ?? (record(starts) ? starts[gameid] : starts)
    if (!started_at && !exits.length) continue
    const sessions = data.playing_sessions!
    const groupSessions = object(sessions[group])
    sessions[group] = groupSessions
    groupSessions[sid] = { gameid, started_at, game_name: pending.game_name || snap.gameextrainfo,
      state: exits.length ? 'confirming_exit' : 'playing', exited_at: pending.quit_time,
      exit_deadline: Number(pending.quit_time) + 180 }
    note('recovered-session')
  }
  for (const [g, entries] of Object.entries(data.playing_sessions || {})) {
    if (!record(entries)) { flag('invalid-session'); continue }
    for (const [sid, raw] of Object.entries(entries)) {
      const row = object(raw), gameId = String(row.gameid || ''), startedAt = ms(row.started_at)
      const groupId = routed.get(g)
      if (!groupId || owners.get(sid) !== g || (row.sid != null && row.sid !== sid) ||
        (row.group_id != null && row.group_id !== g) || !gameId || !(startedAt > 0) ||
        (row.state !== 'playing' && row.state !== 'confirming_exit')) { flag('invalid-session'); continue }
      if (state.history[JSON.stringify([sid, gameId, startedAt])]) { flag('already-settled'); continue }
      const pending = row.state === 'confirming_exit'
      const exit = ms(row.exited_at), deadline = ms(row.exit_deadline)
      if (pending && !(exit >= startedAt && deadline === exit + 180000)) { flag('invalid-deadline'); continue }
      state.playing[sid] = { sid, groupId, gameId, startedAt, state: row.state, title: String(row.game_name || gameId),
        ...(pending ? { exitedAt: exit, exitDeadline: deadline } : {}) }
    }
  }
  const library = data.owned_games
  if (library && (library.version !== 1 || !record(library.players))) flag('invalid-library-version')
  for (const [sid, raw] of Object.entries(object(library?.players))) {
    const row = object(raw)
    const baseline = ms(row.baseline_at), lastOk = ms(row.last_ok_at)
    if (!state.watch[sid] || !(baseline > 0 && lastOk >= baseline) || !Array.isArray(row.ids) || !row.ids.every(app)) {
      flag('invalid-library'); continue
    }
    const grace: Record<string, number> = {}
    for (const [id, stamp] of Object.entries(object(row.grace))) {
      if (app(id) && ms(stamp) >= 0) grace[id] = ms(stamp)
      else flag('invalid-grace')
    }
    const recent = list(row.recent).slice(-20).flatMap(item => {
      if (!record(item) || !app(item.appid) || !(ms(item.added_at) >= 0)) { flag('invalid-recent'); return [] }
      return [{ appid: String(item.appid), name: String(item.name || item.appid), added: ms(item.added_at) }]
    })
    state.library[sid] = { includeFree: state.settings.overrides?.owned_games_include_free ?? true, ids: [...new Set(row.ids.map(String))], baseline, lastOk, recent, grace }
    if (Number.isSafeInteger(row.fail_count) && Number(row.fail_count) > 0) state.budget['fail:' + sid] = Number(row.fail_count)
    if (row.pending != null && !Array.isArray(row.pending)) flag('invalid-library-pending')
    for (const [index, entry] of list(row.pending).entries()) {
      const item = object(entry)
      const games = item.kind === 'owned_batch' ? list(item.items).map(object) : [item]
      const created = ms(item.added_at ?? 0), tries = item.tries ?? 0
      const page = item.page ?? 1, pages = item.pages ?? 1
      if (!['owned', 'owned_batch'].includes(String(item.kind ?? 'owned')) || !games.length ||
        !games.every(game => app(game.appid)) || !Number.isFinite(created) ||
        ![page, pages, tries].every(x => Number.isSafeInteger(x)) || Number(page) < 1 || Number(pages) < Number(page) || Number(tries) < 0) {
        flag('invalid-library-page'); continue
      }
      const failed = new Set(list(item.deliveries).map(d => object(d).group_id))
      const unconfirmed = new Set(list(item.groups))
      for (const dest of new Set([...failed, ...unconfirmed])) {
        const key = string(dest) && routed.get(dest)
        if (!key || !targets(state, sid).includes(key)) { flag('unmapped-library-delivery'); continue }
        const retryable = failed.has(dest) && !unconfirmed.has(dest) && Number(tries) <= 5
        const id = JSON.stringify(['legacy', batch, sid, index, key])
        state.delivery[id] = { target: key, sid, kind: 'owned', attempts: Number(tries), at: created, created,
          page: Number(page), pages: Number(pages), appIds: games.map(g => String(g.appid)),
          message: '游戏库入库（旧版第 ' + page + '/' + pages + ' 页）\n' + games.map(g => g.name || 'AppID ' + g.appid).join('\n'),
          status: retryable ? 'frozen' : 'uncertain' }
        note(retryable ? 'frozen-library-deliveries' : 'uncertain-library-deliveries')
      }
    }
  }
  const presence = data.presence_state
  const capturedAt = ms(map.capturedAt)
  if (map.capturedAt !== undefined && !Number.isFinite(capturedAt)) flag('invalid-capture-time')
  const cutoff = Number.isFinite(capturedAt) ? capturedAt : Date.now()
  if (presence && (!record(presence.online_since) || !record(presence.pending_offline))) flag('invalid-presence')
  for (const [sid, value] of Object.entries(object(presence?.online_since))) {
    if (!state.watch[sid]) { note('orphan-presence'); continue }
    const since = ms(value)
    if (!(since <= cutoff)) { flag('invalid-online-time'); continue }
    state.presence[sid] = { since }
  }
  for (const [sid, value] of Object.entries(object(presence?.pending_offline))) {
    if (!state.watch[sid]) { note('orphan-presence'); continue }
    const p = object(value)
    const detected = ms(p.detected_at), lastSeen = ms(p.last_seen_offline_at ?? p.detected_at)
    const deadline = ms(p.deadline), since = ms(p.online_since)
    delete state.presence[sid]
    if (!(detected <= lastSeen && lastSeen <= cutoff && deadline >= detected + 180000)) { flag('invalid-offline-time'); continue }
    if (cutoff - lastSeen > 900000) { note('expired-offline'); continue }
    state.presence[sid] = { pending: { detected, lastSeen, deadline, ...(since <= detected && { since }) } }
  }
  const block = data.achievement_blacklist
  if (block) {
    const version = block.version ?? (block.entries ? 2 : 1)
    const entries = block.entries ?? block
    if (version !== 1 && version !== 2 || version === 2 && !record(entries)) flag('invalid-block-version')
    const mapped = Array.isArray(entries) ? entries.map(v => [record(v) ? v.appid : v, v] as const) : Object.entries(object(entries))
    for (const [id, value] of mapped) {
      const item = object(value)
      const key = String(id).replace(/^0+(?=\d)/, '')
      if (!app(key) || state.achievement_block[key]) { flag('invalid-block-id'); continue }
      const stamp = ms(item.added_at ?? 0)
      const reason = version === 1 ? 'legacy' : item.reason
      const source = version === 1 ? 'legacy' : item.source
      if (!Number.isFinite(stamp) || !(source === 'legacy' || source === 'auto' || source === 'manual') ||
          !(reason === 'legacy' || reason === 'no_stats' || reason === 'fetch_failed_10x' || reason === 'manual')) {
        flag('invalid-block-record'); continue
      }
      state.achievement_block[key] = { name: string(item.game_name) ? item.game_name : '', addedAt: stamp, source, reason, checked: !!summary['achievement_blacklist_verified.flag'] }
    }
  }
  const counts = {
    primary: Object.keys(state.watch).length, links: Object.values(state.link).flat().length,
    bindings: Object.keys(state.binding).length, remarks: Object.keys(state.remark).length,
    history: Object.keys(state.history).length, active: Object.keys(state.playing).length,
    minutes: Object.values(state.daily).reduce((sum, row) => sum + row.minutes, 0),
    games: Object.values(state.library).reduce((sum, row) => sum + row.ids.length, 0),
  }
  const report = { mode: 'dry-run', batch, summary, counts, conflicts, missing, frozen: true,
    notes, presence: Object.keys(state.presence).length, blacklist: Object.keys(state.achievement_block).length,
    byDay: Object.values(state.daily).reduce<Record<string, number>>((days, item) => {
      days[item.date] = (days[item.date] || 0) + item.minutes
      return days
    }, {}) }
  return { report, state, instance: String(map.instanceId || ''), zone: String(map.timeZone || ''), capturedAt: Number.isFinite(capturedAt) ? capturedAt : 0 }
}

// For isolated rehearsal only. No public command or host entry invokes the importer.
export async function stageRehearsal(repo: Repository, plan: Awaited<ReturnType<typeof preflight>>) {
  if (Object.keys(plan.report.conflicts).length) throw Error('unresolved conflicts')
  return repo.write((draft: State) => {
    if (draft.import[plan.report.batch]) return 'replayed'
    if (Object.values(draft).some(bucket => Object.keys(bucket).length)) throw Error('staging database must be empty')
    Object.assign(draft, structuredClone(plan.state))
    draft.import[plan.report.batch] = true
    return 'staged'
  })
}
