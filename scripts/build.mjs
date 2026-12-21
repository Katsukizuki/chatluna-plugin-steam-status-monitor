import { build } from 'esbuild'
import { mkdir, copyFile, readFile } from 'node:fs/promises'

await mkdir('dist', { recursive: true })
for (const name of ['chatluna', 'koishi']) {
  const base = 'packages/' + name
  const esm = name === 'chatluna'
  const { version } = JSON.parse(await readFile(base + '/package.json', 'utf8'))
  await build({
    entryPoints: [base + '/src/index.ts'],
    outfile: base + '/lib/index.' + (esm ? 'js' : 'cjs'),
    platform: 'node', target: 'node24',
    format: esm ? 'esm' : 'cjs', bundle: true, packages: 'external',
    define: { __SSM_VERSION__: JSON.stringify(version) },
    sourcemap: false, legalComments: 'eof',
  })
  await build({
    entryPoints: ['client/' + name + '.js'], outfile: base + '/dist/' + (esm ? 'client' : 'index') + '.js',
    platform: 'browser', target: 'es2022', format: 'esm', bundle: true, packages: 'external',
    loader: { '.css': 'text' }, charset: 'utf8', minify: true,
  })
  await mkdir(base + '/lib/assets', { recursive: true })
  for (const file of ['manifest.json', 'abilities.txt']) await copyFile('assets/' + file, base + '/lib/assets/' + file)
  await copyFile('NOTICE.md', base + '/NOTICE.md')
  await copyFile('LICENSE', base + '/LICENSE')
}
