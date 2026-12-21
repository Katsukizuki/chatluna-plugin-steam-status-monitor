import { configure } from '../packages/core/src/config'
import { targetKey, type Actor } from '../packages/core/src/state'
import { Repository } from '../packages/runtime/src/repository'
import { Admin } from '../packages/runtime/src/admin'
import { Monitor } from '../packages/runtime/src/monitor'
import { Cards } from '../packages/runtime/src/cards'
import { QQMenu } from '../packages/runtime/src/qq'

export const sid = '76561197972611406'
export const actor: Actor = { platform: 'qq', selfId: 'bot', channelId: 'Group_demo', guildId: 'Group_demo',
  userId: 'alice', admin: true, direct: false, mentions: [] }
export const principal = { instance: 'trial', authority: 3, user: 'admin' }
export const group = targetKey(actor)
export async function fixture(request: typeof fetch = async () => new Response('', { status: 404 }), assetRoot?: string) {
  const repo = new Repository({ get: async () => [], create: async () => {}, upsert: async () => {}, remove: async () => {} }, 'trial')
  let time = Date.parse('2026-12-14T21:30:00+08:00')
  const config = configure({ instanceId: 'trial', steam_api_key: 'testing-only', qq_official_appid: '0012345',
    qq_official_secret: 'fake-secret', font_download_enabled: false })
  const media = new Cards(request, () => config, undefined, assetRoot)
  const monitor = new Monitor({ repo, now: () => time, config, warn() {}, media, messenger: { async send() { return 'sent' } },
    steam: { async summaries(ids) { return ids.map(steamid => ({ steamid })) }, async vanity() { return sid }, async owned() { return [] } } })
  const qq = monitor.deps.qq = new QQMenu(monitor, () => [{ platform: 'qq', selfId: 'bot', config: { id: '0012345' } }], request)
  const admin = new Admin(monitor, qq, media)
  await monitor.init()
  await repo.write(s => {
    s.target[group] = { platform: actor.platform, selfId: actor.selfId, guildId: actor.guildId, channelId: actor.channelId,
      verified: true, monitor: true, achievement: true, createdAt: time }
    s.watch[sid] = { primary: group, version: 'test', next: 0, snapshot: { steamid: sid, name: '样例甲', personastate: 1 } }
  })
  return { repo, admin, monitor, qq, now: () => time, advance(ms: number) { time += ms } }
}
