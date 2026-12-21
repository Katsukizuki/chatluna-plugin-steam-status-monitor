import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gameId, observe, online, minutes, type Playing } from '../packages/core/src/game'
import { schedule, skipGame, parseAppIds, parseQuiet, quiet, presenceChannels, rankScopes, notifyStyle, pages } from '../packages/core/src/rules'

const filename = new URL('../docs/fixtures/astrbot-4.15.0.json', import.meta.url)
const fixtures = JSON.parse(readFileSync(filename, 'utf8'))
const functions: Record<string, (...args: any[]) => unknown> = {
  is_online: online, should_skip_game: skipGame, parse_appids: parseAppIds,
  parse_quiet_hours: parseQuiet, hour_in_window: quiet, presence_channels: presenceChannels,
  build_rank_push_scopes: rankScopes, resolve_notify_style: notifyStyle, paginate_compact_entries: pages,
}

function exportSession(session: Playing | null) {
  const seconds = (ms?: number) => ms === undefined ? null : ms / 1000
  if (!session) return null
  return {
    group_id: session.groupId, sid: session.sid, gameid: session.gameId, state: session.state,
    started_at: seconds(session.startedAt), exited_at: seconds(session.exitedAt),
    closed_at: seconds(session.closedAt), exit_deadline: seconds(session.exitDeadline),
    session_id: seconds(session.startedAt) + '_' + session.gameId, duration_min: minutes(session),
  }
}

assert.equal(fixtures.cases.length, 71)
for (const fixture of fixtures.cases) {
  test(fixture.id, () => {
    if (fixture.function === 'apply') {
      let state: Playing | null = null
      for (const step of fixture.steps) {
        const result = observe(state, fixture.sid, fixture.group_id, gameId(step.snapshot.gameid), step.now * 1000)
        state = result.session
        assert.deepEqual({
          state: exportSession(state),
          events: result.events.map(event => ({ kind: event.kind, session: exportSession(event.session) })),
        }, step.expected)
      }
    } else if (fixture.function === 'calculate_poll_schedule') {
      const k = fixture.kwargs
      assert.deepEqual(schedule(k.now * 1000, k, k.fixed_interval, k.intervals), fixture.expected)
    } else {
      assert.deepEqual(functions[fixture.function](...fixture.args), fixture.expected)
    }
  })
}
