import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { emptyState, targetKey, type State } from '../../core/src/state'
import { setting, type Config } from '../../core/src/config'
import type { Repository } from '../../runtime/src/repository'

export type SnapshotFile = {
  format: 'ssm/1'
  instance: string
  zone: string
  capturedAt: number
  batch: string
  state: State
}
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const isRecord = (x: unknown) => x && typeof x === 'object' && !Array.isArray(x)

function validate(file: SnapshotFile) {
  if (file.format !== 'ssm/1' || !/^[a-zA-Z0-9_-]{1,48}$/.test(file.instance) ||
    !/^[0-9a-f]{64}$/.test(file.batch) || !Number.isSafeInteger(file.capturedAt) || file.capturedAt < 0 ||
    typeof file.zone !== 'string') throw Error('invalid snapshot')
  new Intl.DateTimeFormat('en', { timeZone: file.zone })
  const state = file.state
  const schema = emptyState()
  if (!Object.hasOwn(state, 'metrics')) state.metrics = {} // legacy ssm/1 archives
  if (Object.keys(state).some(k => !Object.hasOwn(schema, k))) throw Error('unknown bucket')
  for (const bucket of Object.keys(schema) as (keyof State)[]) {
    if (!isRecord(state[bucket]) || Object.keys(state[bucket]).some(k => Object.hasOwn(Object.prototype, k))) throw Error('bad bucket')
  }
  if (state.settings.overrides !== undefined && !isRecord(state.settings.overrides)) throw Error('bad overrides')
  for (const [key, value] of Object.entries(state.settings.overrides || {})) {
    const normalized = setting(key, value)
    if (normalized[key as keyof typeof normalized] !== value) throw Error('non-canonical override')
  }
  for (const [sid, links] of Object.entries(state.link)) {
    if (!state.watch[sid] || !Array.isArray(links) || new Set(links).size !== links.length) throw Error('bad links')
  }
  for (const [key, row] of Object.entries(state.daily)) {
    if (key !== JSON.stringify([row.date,row.sid,row.gameId]) || !/^\d{4}-\d\d-\d\d$/.test(row.date) ||
      !Number.isFinite(row.minutes) || row.minutes < 0) throw Error('bad daily row')
  }
  for (const [key, row] of Object.entries(state.history)) {
    if (key !== JSON.stringify([row.sid,row.gameId,row.start]) || !Number.isFinite(row.minutes) || row.minutes < 0 ||
      !Number.isFinite(row.start) || !Number.isFinite(row.end) || row.end < row.start) throw Error('bad session')
  }
  for (const [id, target] of Object.entries(state.target)) {
    if (!target.platform || !target.selfId || !target.channelId || id !== targetKey(target)) throw Error('bad route')
  }
  for (const [sid, watch] of Object.entries(state.watch)) {
    if (!/^\d{17}$/.test(sid) || !state.target[watch.primary] ||
      state.link[sid]?.some(id => !state.target[id] || id === watch.primary)) throw Error('bad watch')
  }
}

export async function saveSnapshot(path: string, file: SnapshotFile) {
  validate(file)
  const serialized = JSON.stringify(file)
  await writeFile(path, serialized, { flag: 'wx', mode: 0o600 })
  return digest(serialized)
}

export async function readSnapshot(path: string, expected?: string) {
  if (!(await lstat(path)).isFile()) throw Error('not a regular snapshot')
  const bytes = await readFile(path)
  const sha256 = digest(bytes)
  if (expected !== undefined && sha256 !== expected) throw Error('snapshot hash mismatch')
  const file: SnapshotFile = JSON.parse(bytes.toString('utf8'))
  validate(file)
  return { file, sha256 }
}

export function compare(before: SnapshotFile, after: SnapshotFile) {
  if (before.zone !== after.zone || before.instance !== after.instance) throw Error('incompatible snapshots')
  const changes: Record<string, { added: number, removed: number, changed: number }> = {}
  for (const key of Object.keys(before.state) as (keyof State)[]) {
    const a: Record<string, unknown> = before.state[key]
    const b: Record<string, unknown> = after.state[key]
    changes[key] = {
      added: Object.keys(b).filter(k => !Object.hasOwn(a, k)).length,
      removed: Object.keys(a).filter(k => !Object.hasOwn(b, k)).length,
      changed: Object.keys(a).filter(k => Object.hasOwn(b, k) && !isDeepStrictEqual(a[k], b[k])).length,
    }
  }
  const minutes: Record<string, number> = {}
  for (const [state, factor] of [[before.state, -1], [after.state, 1]] as const) {
    for (const item of Object.values(state.daily)) minutes[item.date] = (minutes[item.date] || 0) + factor * item.minutes
  }
  return { changes, minutes }
}

function frozen(file: SnapshotFile, sha256: string) {
  const s = structuredClone(file.state)
  for (const t of Object.values(s.target)) t.verified = false
  for (const b of Object.values(s.binding)) b.verified = false
  for (const item of Object.values(s.delivery)) {
    if (item.status === 'sending' || item.status === 'queued') item.status = 'uncertain'
  }
  s.migration = { batch: sha256, capturedAt: file.capturedAt, frozen: true }
  s.import[file.batch] = true
  return s
}

/** Compare an independently exported, frozen database with the approved source.
 * A match certifies the data copy only, never route identity or permission to send. */
export function auditStage(source: SnapshotFile, approved: string, target: SnapshotFile) {
  const expected = { ...source, state: frozen(source,approved) }
  const diff = compare(expected,target)
  const changed = Object.entries(diff.changes).filter(([,c]) => c.added || c.removed || c.changed).map(([k]) => k)
  const matched = !changed.length && target.state.migration.frozen === true && target.state.migration.batch === approved
  const s = target.state
  return { matched, changed, ...diff, counts: {
    players: Object.keys(s.watch).length, history: Object.keys(s.history).length, daily: Object.keys(s.daily).length,
    routesAwaitingVerification: Object.values(s.target).filter(t=>!t.verified).length,
    bindingsAwaitingVerification: Object.values(s.binding).filter(b=>b.verified===false).length,
    frozen: Object.values(s.delivery).filter(d=>d.status==='frozen').length,
    uncertain: Object.values(s.delivery).filter(d=>d.status==='uncertain').length,
    active: Object.keys(s.playing).length, review: Object.keys(s.review).length,
  } }
}

// Runs after journal recovery and before any timers, commands or outbound clients.
export async function migrate(repo: Repository, config: Config, now: number) {
  const { migrationMode: mode, migrationFile: path, migrationDigest: expected, instanceId, timeZone } = config
  if (mode === 'none') return !repo.read().migration.frozen
  if (!isAbsolute(path)) throw Error('absolute snapshot path required')
  if (mode === 'backup') {
    const state = repo.read()
    await saveSnapshot(path, { format: 'ssm/1', instance: instanceId, zone: timeZone, capturedAt: now,
      batch: digest(JSON.stringify(state)), state })
    return false
  }
  if (!/^[a-f0-9]{64}$/.test(expected)) throw Error('missing approved digest')
  const { file } = await readSnapshot(path, expected)
  if (file.instance !== instanceId || file.zone !== timeZone || file.capturedAt > now) throw Error('target mismatch')
  if (mode === 'stage') {
    await repo.write(s => {
      if (s.migration.batch === expected && s.migration.frozen) return
      if (Object.values(s).some(bucket => Object.keys(bucket).length)) throw Error('target must be empty')
      Object.assign(s, frozen(file, expected))
    })
    return false
  }
  await repo.write(s => {
    if (s.migration.batch !== expected || !s.import[file.batch]) throw Error('wrong staged batch')
    if (!s.migration.frozen) return
    if (!auditStage(file, expected, { ...file, state: s }).matched) throw Error('staging mismatch')
    for (const [sid, session] of Object.entries(s.playing)) {
      if (session.state === 'playing' && (!file.capturedAt || now - file.capturedAt > 3600000)) {
        s.review[sid] = session
        delete s.playing[sid]
        for (const [key, task] of Object.entries(s.achievement_task)) {
          if (task.sid === sid) delete s.achievement_task[key]
        }
      }
    }
    s.migration.frozen = false
  })
  return true
}
