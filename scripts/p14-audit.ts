import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { calendar } from '../packages/core/src/rules'

// The live database stays on the host. Only counters and event times leave it.

const clock = calendar('Asia/Shanghai')
export function reportDate(ms: number) {
  // At 08:30 the previous 04:00–04:00 interval has closed. Before 04:00,
  // preview the same upcoming report, not the previous day's 08:30 run.
  return clock(ms).date(-1)
}

export function timestamp(ms: number) {
  return Number.isSafeInteger(ms) && ms > 0
    ? new Date(ms + 28800000).toISOString().slice(0, 23).replace('T', ' ') : null
}

export function observer(db: DatabaseSync, route: {selfId: string, group: string}, day: string, instance = 'default') {
  if (![route.selfId, route.group].every(v => typeof v === 'string' && /^[1-9]\d{4,11}$/.test(v)) ||
      !/^\d{4}-\d\d-\d\d$/.test(day) || new Date(day).toISOString().slice(0,10) !== day) {
    throw Error('Invalid route or date')
  }
  const key = JSON.stringify(['onebot', route.selfId, route.group, route.group])
  db.exec('PRAGMA query_only=ON')
  const scalar = (sql: string, ...args: SQLInputValue[]) =>
    Number(db.prepare(sql).get(instance, ...args)?.n ?? 0)
  function transaction<T>(read: () => T) {
    db.exec('BEGIN')
    try {
      // The plugin uses a write-ahead journal across several driver calls.
      if (scalar('SELECT count(*) n FROM ssm_commit WHERE instance=?')) return
      return read()
    } finally { db.exec('ROLLBACK') }
  }
  const queue = db.prepare(`SELECT
    CASE WHEN json_extract(payload,'$.kind') IN
      ('start','end','online','offline','rank','achievement','owned','fluctuation')
      THEN json_extract(payload,'$.kind') ELSE 'unknown' END AS kind,
    CASE WHEN json_extract(payload,'$.status') IN ('queued','sending','uncertain','frozen')
      THEN json_extract(payload,'$.status') ELSE 'unknown' END AS status,
    CAST(json_extract(payload,'$.created') AS INTEGER) AS created,
    CASE WHEN json_extract(payload,'$.target')=? THEN 1 ELSE 0 END AS allowed,
    CASE WHEN json_extract(payload,'$.kind')='rank' AND
      item=? AND NOT coalesce(json_extract(payload,'$.globalRank'),0)
      AND instr(json_extract(payload,'$.message'),?)=1
      THEN 1 ELSE 0 END AS localReport
    FROM ssm_delivery WHERE instance=? ORDER BY created,kind,status`)
  const counters = db.prepare(`SELECT item, CAST(payload AS INTEGER) n FROM ssm_metrics
    WHERE instance=? AND item IN ('confirmed','uncertain','renderFailed','suppressed','expired','overflow','retryExhausted')`)
  const ran = db.prepare(`SELECT count(*) n FROM ssm_rank_run
    WHERE instance=? AND item=? AND json_extract(payload,'$')=?`)
  function delivery() {
    const metrics: Record<string,number> = {}
    for (const row of counters.all(instance)) metrics[String(row.item)] = Number(row.n)
    const pending = queue.all(key, JSON.stringify(['daily:' + day, key]), 'Steam 昨日排行 '+day+'\n', instance)
    if (pending.some(row => !row.allowed)) throw Error('Unexpected destination')
    return {
      scheduledRun: !!ran.get(instance,key,day)?.n, confirmed: metrics.confirmed || 0,
      renderFailed: metrics.renderFailed || 0, uncertain: metrics.uncertain || 0,
      discarded: (metrics.suppressed||0)+(metrics.expired||0)+(metrics.overflow||0)+(metrics.retryExhausted||0),
      queue: pending.map(r => ({kind: String(r.kind), status: String(r.status),
        created: timestamp(Number(r.created)), localReport: !!r.localReport})),
    }
  }
  function snapshot() {
    return transaction(() => {
      const one = scalar(`SELECT count(*) n FROM ssm_target WHERE instance=? AND item=?
        AND json_extract(payload,'$.platform')='onebot' AND json_extract(payload,'$.selfId')=?
        AND json_extract(payload,'$.guildId')=? AND json_extract(payload,'$.channelId')=?
        AND json_extract(payload,'$.verified')=1 AND json_extract(payload,'$.monitor')=1`,
        key,route.selfId,route.group,route.group)
      if (one !== 1 || scalar('SELECT count(*) n FROM ssm_target WHERE instance=?') !== 1 ||
          scalar(`SELECT count(*) n FROM ssm_watch WHERE instance=? AND json_extract(payload,'$.primary') IS NOT ?`,key) ||
          scalar(`SELECT count(*) n FROM ssm_link WHERE instance=? AND json_array_length(payload)>0`) ||
          scalar(`SELECT count(*) n FROM ssm_rank_target WHERE instance=? AND item<>?`,key) ||
          scalar(`SELECT count(*) n FROM ssm_settings WHERE instance=? AND item='globalRank' AND json_extract(payload,'$')=1`)) {
        throw Error('Single group check failed')
      }
      const rank = db.prepare(`SELECT count(DISTINCT w.item) players, coalesce(sum(json_extract(d.payload,'$.minutes')),0) minutes
        FROM ssm_daily d JOIN ssm_watch w ON w.instance=d.instance AND w.item=json_extract(d.payload,'$.sid')
        WHERE d.instance=? AND json_extract(w.payload,'$.primary')=? AND json_extract(d.payload,'$.date')=?
        AND json_extract(d.payload,'$.minutes')>0`).get(instance,key,day)!
      const settings = db.prepare(`SELECT CAST(json_extract(payload,'$.rank_push_hour') AS INTEGER) h,
        CAST(json_extract(payload,'$.rank_push_minute') AS INTEGER) m,
        CAST(json_extract(payload,'$.owned_games_poll_interval') AS INTEGER) sec
        FROM ssm_settings WHERE instance=? AND item='overrides'`).get(instance)
      const libraries = db.prepare(`SELECT json_extract(payload,'$.baseline') base,
        json_extract(payload,'$.lastOk') synced, json_extract(payload,'$.includeFree') free,
        json_array_length(payload,'$.ids') size, json_array_length(payload,'$.recent') recent,
        json_extract(payload,'$.recent[#-1].added') added FROM ssm_library WHERE instance=?
        ORDER BY item`).all(instance)
      const tasks = db.prepare(`SELECT json_extract(payload,'$.started') started,
        json_extract(payload,'$.next') due, json_extract(payload,'$.final') final,
        json_array_length(payload,'$.known') known FROM ssm_achievement_task
        WHERE instance=? ORDER BY started`).all(instance)
      return {
        at: timestamp(Date.now()), singleGroup: true,
        players: scalar('SELECT count(*) n FROM ssm_watch WHERE instance=?'),
        sessions: scalar('SELECT count(*) n FROM ssm_history WHERE instance=?'),
        playing: scalar('SELECT count(*) n FROM ssm_playing WHERE instance=?'),
        rank: {day, players: Number(rank.players), minutes: Number(rank.minutes),
          enabled: !!scalar(`SELECT count(*) n FROM ssm_rank_target WHERE instance=? AND item=? AND json_extract(payload,'$')=1`,key),
          hour: Number(settings?.h ?? 8), minute: Number(settings?.m ?? 30)},
        libraryInterval: Number(settings?.sec ?? 1800),
        libraries: libraries.map(row => ({baseline: timestamp(Number(row.base)), synced: timestamp(Number(row.synced)),
          free: !!row.free, size: Number(row.size), recent: Number(row.recent), added: timestamp(Number(row.added))})),
        achievements: {
          tasks: tasks.map(t => ({started: timestamp(Number(t.started)), final: !!t.final,
            baseline: t.known !== null, due: timestamp(Number(t.due))})),
          seen: scalar('SELECT count(*) n FROM ssm_achievement_seen WHERE instance=?'),
          lastSeen: timestamp(scalar('SELECT max(CAST(payload AS INTEGER)) n FROM ssm_achievement_seen WHERE instance=?')),
          failed: scalar('SELECT count(*) n FROM ssm_achievement_fail WHERE instance=?'),
          blocked: scalar('SELECT count(*) n FROM ssm_achievement_block WHERE instance=?'),
        },
        delivery: delivery(),
      }
    })
  }
  return {snapshot, sample: () => transaction(delivery)}
}

type Frame = NonNullable<ReturnType<ReturnType<typeof observer>['sample']>>
// A daily run marker alone is also written for an empty or muted ranking.
export function reportReceipt(frames: Frame[]) {
  if (frames.length < 2) return false
  const first = frames[0], last = frames[frames.length-1]
  return !first.scheduledRun && last.scheduledRun && first.queue.length === 0 && last.queue.length === 0 &&
    last.confirmed === first.confirmed + 1 && frames.every(f =>
      f.renderFailed === first.renderFailed && f.uncertain === first.uncertain && f.discarded === first.discarded &&
      f.queue.length <= 1 && f.queue.every(q => q.localReport && ['queued','sending'].includes(q.status))) &&
    frames.some(f => f.scheduledRun && f.confirmed === first.confirmed && f.queue[0]?.status === 'sending')
}
