import { preflight } from './preflight'
import { auditStage, compare, readSnapshot, saveSnapshot } from './snapshot'

async function main() {
  const [operation, ...args] = process.argv.slice(2)
  if (operation === 'prepare' && args.length === 3) {
    const [source, map, path] = args
    const { report, state, zone, instance, capturedAt } = await preflight(source, map)
    if (Object.keys(report.conflicts).length) {
      console.log(JSON.stringify(report, null, 2))
      process.exitCode = 2
      return
    }
    const sha256 = await saveSnapshot(path, { format: 'ssm/1', batch: report.batch, instance, zone, capturedAt, state })
    console.log(JSON.stringify({ sha256, counts: report.counts, notes: report.notes, byDay: report.byDay }))
  } else if (operation === 'verify' && args.length >= 1 && args.length <= 2) {
    const { sha256, file } = await readSnapshot(args[0], args[1])
    console.log(JSON.stringify({ sha256, batch: file.batch, capturedAt: file.capturedAt }))
  } else if (operation === 'audit' && args.length === 4) {
    const [source,expected,stage,actual] = args
    const baseline = await readSnapshot(source,expected)
    const target = await readSnapshot(stage,actual)
    const report = auditStage(baseline.file,baseline.sha256,target.file)
    console.log(JSON.stringify(report,null,2))
    if (!report.matched) process.exitCode = 2
  } else if (operation === 'diff' && args.length === 2) {
    const [a, b] = await Promise.all(args.map(path => readSnapshot(path)))
    console.log(JSON.stringify(compare(a.file, b.file), null, 2))
  } else {
    throw Error()
  }
}

main().catch(() => {
  console.error('迁移失败，请核对文件、摘要与参数。不会覆盖已有文件。用法为 prepare <快照目录> <映射> <新文件>、verify <文件> [SHA256] 、audit <源包> <源摘要> <暂存备份> <备份摘要> 或 diff <原文件> <新文件>。')
  process.exitCode = 1
})
