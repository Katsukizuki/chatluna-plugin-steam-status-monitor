import { createHash } from 'node:crypto'
import { readSnapshot } from '../packages/importer/src/snapshot'

// Offline only. Accept a full backup produced after journal recovery, never a
// staged import. Do not print the path, identifiers, credentials or payloads.
async function main() {
  const [path, expected, instance, zone] = process.argv.slice(2)
  if (!path || !/^[a-f0-9]{64}$/i.test(expected||'') || !instance || !zone) throw Error()
  const { file } = await readSnapshot(path, expected.toLowerCase())
  const s = file.state
  if (file.instance !== instance || file.zone !== zone ||
      file.batch !== createHash('sha256').update(JSON.stringify(s)).digest('hex') ||
      file.capturedAt > Date.now() || file.capturedAt < Date.now() - 15*60_000) throw Error()
  const blockers = {
    delivery: Object.keys(s.delivery).length,
    sessions: Object.keys(s.playing).length,
    pendingPresence: Object.values(s.presence).filter(p=>p.pending).length,
    achievements: Object.keys(s.achievement_task).length,
    review: Object.keys(s.review).length,
    frozen: Number(!!s.migration.frozen)
  }
  const blocked = Object.values(blockers).some(Boolean)
  console.log(JSON.stringify({blocked, blockers}))
  if (blocked) process.exitCode = 2
}
main().catch(() => {
  console.error('需要 15 分钟内新建的停写备份、文件 SHA-256、实例名和时区。校验失败，禁止切换。')
  process.exitCode = 1
})
