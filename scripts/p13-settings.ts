import { defaults, setting, type Settings } from '../packages/core/src/config'
import { updateSetting } from '../packages/runtime/src/commands'
import type { Monitor } from '../packages/runtime/src/monitor'

// Match the established single-group defaults, including its 60-second fixed interval.
export const liveDefaults: Settings = {
  ...defaults, fixed_poll_interval: 60, retry_times: 1, enable_network_fluctuation_notify: false,
  enable_owned_games_notify: true, owned_games_notify_style: 'compact',
}
export const liveKeys = Object.keys(liveDefaults) as (keyof Settings)[]
export function nativeValues(input: Partial<Settings>): Settings {
  const result = { ...liveDefaults }
  for (const key of liveKeys) if (input[key] !== undefined) Object.assign(result, setting(key, input[key]))
  return result
}

// Persist only the non-secret base for comparison on a cold boot. A changed native
// field supersedes its own earlier override. Unrelated command/panel edits survive.
export async function applyNative(monitor: Monitor, input: Partial<Settings>, publishHost?: () => void) {
  const next = nativeValues(input)
  const { config, repo } = monitor.deps
  await repo.write(s => {
    monitor.signal.throwIfAborted()
    const before = s.settings.native
    const changed = liveKeys.filter(key => before ? before[key] !== next[key] :
      Object.hasOwn(input, key) && s.settings.overrides?.[key] !== undefined && s.settings.overrides[key] !== next[key])
    // Run the normal side effects against the candidate value in the isolated
    // draft. The new native base replaces the temporary override on commit.
    for (const key of changed) {
      updateSetting(monitor, s, key, next[key])
      delete s.settings.overrides![key]
    }
    s.settings.native = next
  }, () => {
    Object.assign(config, next)
    publishHost?.()
  })
}
