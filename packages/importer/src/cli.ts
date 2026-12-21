import { preflight } from './preflight'

const [source, mapping, extra] = process.argv.slice(2)
if (!source || extra || source.startsWith('-') || mapping?.startsWith('-')) {
  console.error('用法 npm run preflight -- <旧版快照目录> [映射文件.json]')
  process.exitCode = 1
} else {
  try {
    const { report } = await preflight(source, mapping)
    console.log(JSON.stringify(report, null, 2))
    if (Object.keys(report.conflicts).length) process.exitCode = 2
  } catch {
    console.error('无法读取快照或映射，请核对文件位置、编码及 JSON 格式。')
    process.exitCode = 1
  }
}
