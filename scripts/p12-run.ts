import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { createTrial } from '../packages/runtime/src/trial'

// Input is either a private JSON file or a pipe. Never take secrets as CLI
// arguments, write them to logs, or print an upstream error containing a URL.
const [mode,count='1',source,...extra]=process.argv.slice(2)
async function main() {
  if (!['--validate','--profile','--full'].includes(mode) || !/^[1-9]\d?$/.test(count) ||
    Number(count)>61 || (source && source!=='--stdin') || extra.length) {
    console.error('Usage: p12 --validate | --profile [1-61] | --full [1-61]. Default input: SSM_P12_FILE.')
    process.exitCode=2
    return
  }
  let input
  try {
    const path=source==='--stdin'?0:process.env.SSM_P12_FILE
    if (path===undefined) throw Error()
    const raw=readFileSync(path,'utf8')
    if (raw.length>4096) throw Error()
    input=JSON.parse(raw.replace(/^\uFEFF/,''))
    if (!input || typeof input!=='object' || Object.keys(input).sort().join()!=='player,steam_api_key') throw Error()
  } catch {
    console.error('P12 private configuration unavailable. Use a private JSON file with player and steam_api_key strings.')
    process.exitCode=2
    return
  }
  const full=mode==='--full'
  const trial=await createTrial({apiKey:input.steam_api_key,player:input.player,library:full,store:full,achievements:full})
  const controller=new AbortController()
  const stop=()=>{controller.abort();void trial.stop()}
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
  try {
    if (mode==='--validate') {
      console.log('P12 configuration format OK. No network requests.')
      return
    }
    let next=Date.now(), failures=0
    for (let i=0;i<Number(count);i++) {
      while (Date.now()<next) await wait(next-Date.now(),undefined,{signal:controller.signal})
      const result=await trial.sample()
      next=Date.now()+60050
      console.log(JSON.stringify({at:new Date().toISOString(),...result}))
      const statuses=Object.values(result.services)
      if (statuses.includes('auth') || statuses.includes('limited') || result.services.profile==='private') {
        process.exitCode=3
        return
      }
      failures=result.services.profile==='ok'?0:failures+1
      if (failures>=2 || (i+1===Number(count) && failures)) {
        process.exitCode=4
        return
      }
      if (result.closedPairs>0) return
    }
  } finally {
    process.off('SIGINT',stop)
    process.off('SIGTERM',stop)
    await trial.stop()
  }
}
main().catch(()=>{
  console.error('P12 stopped. Check the private input format or cancellation state. No credentials logged.')
  process.exitCode=1
})
