import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { dailyPower } from './art/power'
import { calendar } from '../../core/src/rules'
import type { Card } from '../../core/src/state'
import { configure, type Config } from '../../core/src/config'
import { layout } from './layout'
import { Fonts } from './fonts'
import { bytes } from './network'
import type { SteamClient } from './steam'

const source = `
  const { parentPort, workerData } = require('node:worker_threads')
  const { readFileSync } = require('node:fs')
  async function renderer() {
    const { binary, fonts, fallback } = workerData
    if (binary) {
      try {
        // The JS entry can resolve even when npm omitted the platform binding.
        return { Resvg: require(binary).Resvg, font: { fontFiles: fonts } }
      } catch (error) {
        if (!fallback) throw error
      }
    }
    // WASM has no system font discovery. Never return a PNG with missing labels.
    if (fonts.length !== 2) throw new Error('no usable font')
    const { Resvg, initWasm } = require(fallback.module)
    await initWasm(readFileSync(fallback.wasm))
    return { Resvg, font: { fontBuffers: fonts.map(path => readFileSync(path)) } }
  }
  renderer().then(({ Resvg, font }) => {
    if (workerData.checkFonts && !workerData.fonts.length) {
      // A missing-glyph box has a bounding box too. Distinct Chinese characters
      // must produce distinct ink before relying on the native system fonts.
      const glyph = text => {
        const probe = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><text x="2" y="34" font-size="32" font-family="HarmonyOS Sans SC,Microsoft YaHei,Noto Sans CJK SC,WenQuanYi Micro Hei,MiSans,Noto Sans Hans,sans-serif">' + text + '</text></svg>', { font })
        if (!probe.getBBox()) throw new Error('no usable font')
        return Buffer.from(probe.render().asPng())
      }
      if (glyph('游').equals(glyph('戏'))) throw new Error('no usable font')
    }
    const image = new Resvg(workerData.svg, { font }).render().asPng()
    parentPort.postMessage(image)
  }).catch(error => process.nextTick(() => { throw error }))
`
const isSteam = /^https:\/\/(?:[a-z0-9.-]+\.)?(?:steamstatic\.com|steamusercontent\.com|akamaihd\.net)\/[\w./%-]+$/i

export class Cards {
  private cache = new Map<string, { value: string, at: number }>()
  private pending = new Map<string, Promise<string>>()
  private jobs = new Set<Promise<string>>()
  private waiting = 0
  private generation = 0
  private checkedFonts?: string
  private readonly binary?: string
  private readonly fallback?: { module: string, wasm: string }
  private readonly abilities: string[] = []
  readonly fonts?: Fonts
  gameName?:(appid:string)=>Promise<string>
  private async localize(card:Card,signal:AbortSignal){
    const lookup=this.gameName
    if(!lookup || !card.players?.length || !['rank','list'].includes(card.kind||''))return card
    const queue=[...new Set(card.players.flatMap(p=>p.games.map(g=>g.appid)).filter(x=>/^[1-9]\d{0,9}$/.test(x)))].slice(0,20)
    if(!queue.length)return card
    const names=new Map<string,string>()
    const timeout=AbortSignal.any([signal,AbortSignal.timeout(2000)])
    async function worker(){
      while(queue.length && !timeout.aborted){
        const id=queue.shift()!
        const name=await lookup!(id).catch(()=>'')
        if(name&&!timeout.aborted)names.set(id,name)
      }
    }
    const jobs=Promise.all([worker(),worker(),worker()])
    await Promise.race([jobs,new Promise(resolve=>timeout.addEventListener('abort',resolve,{once:true}))])
    if(!names.size)return card
    return {...card,players:card.players.map(p=>({...p,games:p.games.map(g=>({...g,name:names.get(g.appid)||g.name}))}))}
  }

  constructor(private request = fetch, private settings: () => Config = configure,
    private steam?: SteamClient, dir?: string) {
    try { this.binary = createRequire(resolve(dir || '.', 'index.js')).resolve('@resvg/resvg-js') } catch {}
    if (dir) {
      const fallback = {
        module: resolve(dir, 'assets/resvg.cjs'),
        wasm: resolve(dir, 'assets/resvg.wasm'),
      }
      if (Object.values(fallback).every(existsSync)) this.fallback = fallback
      const asset = (name: string) => readFileSync(join(dir, 'assets', name), 'utf8').replace(/^\uFEFF/, '')
      this.fonts = new Fonts(resolve('data', 'steam-status-monitor', settings().instanceId, 'fonts'),
        JSON.parse(asset('manifest.json')), settings(), request)
      this.abilities = asset('abilities.txt').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    }
  }
  get available() { return !!(this.binary || this.fallback) }
  clear() {
    const count = this.cache.size
    this.generation++
    this.cache.clear()
    return count
  }
  async idle() {
    await Promise.allSettled([...this.jobs, ...this.pending.values(), this.fonts?.idle()])
  }
  private async cached(key: string, hours: number, limit: number, signal: AbortSignal, load: () => Promise<string>) {
    const gen = this.generation
    const pendingKey = gen + ':' + key
    while (true) {
      signal.throwIfAborted()
      if (gen !== this.generation) return ''
      const hit = this.cache.get(key)
      if (hit && (!hours || Date.now() - hit.at < hours * 3600_000)) return hit.value
      if (this.pending.has(pendingKey)) return this.pending.get(pendingKey)!
      if (this.pending.size < limit) break
      await Promise.race(this.pending.values())
    }
    const work = load().then(value => {
      if (value && gen === this.generation && !signal.aborted) {
        if (this.cache.size >= 96) this.cache.delete(this.cache.keys().next().value!)
        this.cache.set(key, { value, at: Date.now() })
      }
      return value
    }).catch(() => '').finally(() => this.pending.delete(pendingKey))
    this.pending.set(pendingKey, work)
    return work
  }
  private async download(url: string, signal: AbortSignal) {
    const data = await bytes(await this.request(url, { redirect: 'error', signal }), 1_000_000)
    const png = data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    if (!png && data.subarray(0, 3).toString('hex') !== 'ffd8ff') return ''
    if (png && (data.length < 24 || data.readUInt32BE(16) > 4096 || data.readUInt32BE(20) > 4096)) return ''
    return 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + data.toString('base64')
  }
  async diagnostics(parent:AbortSignal) {
    const c=this.settings(),signal=AbortSignal.any([parent,AbortSignal.timeout(5500)])
    const json=async(url:string,bearer?:string)=>{
      const reply=await this.request(url,{signal,redirect:'error',headers:bearer?{Authorization:'Bearer '+bearer}:{}})
      return JSON.parse((await bytes(reply,1_000_000)).toString())
    }
    const probe=async(label:string,run:()=>Promise<boolean>,enabled=true)=>{
      if(!enabled)return {label,result:'未配置'}
      try{return {label,result:await run()?'正常':'无有效数据'}}
      catch{return {label,result:signal.aborted?'请求超时':'请求失败'}}
    }
    const sgdb=c.sgdb_api_base.replace(/\/api\/v2$/,'')+'/api/v2'
    return Promise.all([
      probe('Steam 商店',async()=>!!(await json(c.steam_store_base+'/api/appdetails?appids=730'))?.['730']?.success),
      probe('Steam 横版封面',async()=>!!await this.download('https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/730/header.jpg',signal)),
      probe('SGDB 游戏查询',async()=>!!(await json(sgdb+'/games/steam/385800',c.sgdb_api_key))?.data?.id,!!c.sgdb_api_key),
      probe('SGDB 竖版封面',async()=>{
        const grids=(await json(sgdb+'/grids/steam/385800?dimensions=600x900',c.sgdb_api_key))?.data
        const url=grids?.find((g:{url:string})=>/^https:\/\/cdn\d*\.steamgriddb\.com\/grid\/[\w.-]+$/.test(g.url))?.url
        return !!url && !!await this.download(url,signal)
      },!!c.sgdb_api_key),
      probe('ITAD 搜索',async()=>{
        const found=await json(c.itad_api_base+'/games/search/v1?title=Portal&results=1&key='+encodeURIComponent(c.itad_api_key))
        return Array.isArray(found)&&!!found[0]?.id
      },!!c.itad_api_key),
    ])
  }
  async cover(app: string, signal: AbortSignal, vertical = false, limit = 4, header?: string) {
    if (!/^[1-9]\d{0,9}$/.test(app)) return ''
    const c = this.settings()
    const hours = vertical ? c.cache_cover_vertical_hours : c.cache_cover_horizontal_hours
    return this.cached((vertical ? 'v' : 'h') + app, hours, limit, signal, async () => {
      const prefix = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/' + app + '/'
      const cleanHeader = header?.split('?')[0]
      const path = vertical && c.steam_api_key && this.steam?.libraryCover
        ? await this.steam.libraryCover(app, signal).catch(() => '') : ''
      const direct = path ? prefix + path : !vertical && cleanHeader && isSteam.test(cleanHeader) ? cleanHeader : ''
      const urlDefault = prefix + (vertical ? 'library_600x900.jpg' : 'header.jpg')
      let img = await this.download(direct || urlDefault, signal).catch(() => '')
      if (!img && direct && direct !== urlDefault) img = await this.download(urlDefault, signal).catch(() => '')
      if (img || !c.sgdb_api_key) return img
      const sgdb = c.sgdb_api_base.replace(/\/api\/v2$/, '') + '/api/v2'
      const res = await this.request(sgdb + '/grids/steam/' + app + '?dimensions=' + (vertical ? '600x900' : '460x215'),
        { headers: { Authorization: 'Bearer ' + c.sgdb_api_key }, signal, redirect: 'error' })
      const grids = JSON.parse((await bytes(res, 256000)).toString()).data
      const url = (grids?.find((entry: { type?: string }) => entry.type === 'static') || grids?.[0])?.url
      return typeof url === 'string' && /^https:\/\/cdn\d*\.steamgriddb\.com\/grid\/[\w.-]+$/.test(url) ? this.download(url, signal) : ''
    })
  }
  async avatar(url: string | undefined, signal: AbortSignal) {
    if (!url || !isSteam.test(url)) return ''
    return this.cached(url, this.settings().cache_avatar_hours, 4, signal, () => this.download(url, signal))
  }
  private async headerAvatar(card: Card, signal: AbortSignal) {
    if (card.kind !== 'list') return this.avatar(card.avatar, signal)
    // Leave time for QQ if the Steam CDN stalls. Never fetch arbitrary profile URLs.
    const placeholder = /\/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb(?:_full|_medium)?\.jpg$/i
    const steam = card.avatar && !placeholder.test(card.avatar) && await this.avatar(card.avatar, AbortSignal.any([signal, AbortSignal.timeout(2500)])).catch(() => '')
    if (steam || signal.aborted) return steam || ''
    const supplied = card.senderAvatar || ''
    const allowed = /^https:\/\/(?:q[1-4]?\.qlogo\.cn\/g\?b=qq&nk=\d{5,12}&s=(?:40|64|100|140|640)|q\.qlogo\.cn\/headimg_dl\?dst_uin=\d{5,12}&spec=(?:40|64|100|140|640))$/
    const url = allowed.test(supplied) ? supplied : card.senderQQ && /^[1-9]\d{4,11}$/.test(card.senderQQ)
      ? 'https://q1.qlogo.cn/g?b=qq&nk=' + card.senderQQ + '&s=100' : ''
    if (!url) return ''
    return this.cached(url, this.settings().cache_avatar_hours, 4, signal, () => this.download(url, signal))
  }
  private async frame(card: Pick<Card, 'frame' | 'avatar' | 'sid'>, signal: AbortSignal) {
    if (!card.frame && !(card.avatar && this.steam?.frame && /^\d{17}$/.test(card.sid || ''))) return ''
    return this.cached('frame:' + (card.frame || card.sid), this.settings().cache_avatar_frame_hours, 4, signal, async () => {
      const url = card.frame || await this.steam!.frame!(card.sid!, signal)
      return isSteam.test(url) ? this.download(url, signal) : 'none'
    })
  }
  async draw(card: Card, limit: number, signal: AbortSignal): Promise<string> {
    if (!this.available || this.waiting + this.jobs.size >= 16) throw new Error('renderer unavailable')
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(14000)])
    this.waiting++
    try {
      while (this.jobs.size >= 4) {
        await Promise.race(this.jobs).catch(() => {})
        timeout.throwIfAborted()
      }
    } finally { this.waiting-- }
    const job = this.render(card, Math.max(1, Math.min(limit, 8)), timeout, signal)
    this.jobs.add(job)
    try { return await job } finally { this.jobs.delete(job) }
  }
  private async render(card: Card, limit: number, signal: AbortSignal, lifetime: AbortSignal) {
    signal.throwIfAborted()
    const config = this.settings()
    // A cold font download may outlive the 14-second budget for a single image.
    let fonts = await this.fonts?.paths(lifetime) || []
    const until = AbortSignal.any([signal, AbortSignal.timeout(5000)])
    const games = card.games.slice(0, 20), app = games[0]?.appid || ''
    const session = card.kind === 'start' || card.kind === 'end'
    const start = card.kind === 'start' && /^[1-9]\d{0,9}$/.test(app)
    const time = calendar(config.timeZone)(Date.now())
    const day = card.day || time.date()
    const note = card.note || (card.kind === 'start' && card.sid ? dailyPower(card.sid, day, this.abilities) : undefined)
    const players = (card.players || []).slice(0, card.kind === 'list' ? 60 : 25)
    const [covers, portrait, avatar, frame, rows, onlineCount, playtimeHours, details, localized] = await Promise.all([
      card.kind === 'achievement' ? [] : Promise.all(games.map(g =>
        this.cover(g.appid, until, false, limit, card.details?.header).catch(() => ''))),
      session ? this.cover(app, until, true, limit).catch(() => '') : '',
      card.kind === 'achievement' ? '' : this.headerAvatar(card, until).catch(() => ''),
      card.kind === 'achievement' ? '' : this.frame(card, until).catch(() => ''),
      Promise.all(players.map(async p => {
        const [avatar, frame, cover] = await Promise.all([
          this.avatar(p.avatar, until).catch(() => ''), this.frame(p, until).catch(() => ''),
          this.cover(p.games[0]?.appid || '', until, card.kind === 'list', limit).catch(() => ''),
        ])
        return { avatar, frame, cover }
      })),
      card.onlineCount ?? (start ? this.steam?.playerCount?.(app, until).catch(() => undefined) : undefined),
      card.playtimeHours ?? (start && config.steam_api_key && card.sid && /^\d{17}$/.test(card.sid)
        ? this.steam?.playtime?.(card.sid, app, until).catch(() => undefined) : undefined),
      card.kind === 'achievement' && config.steam_api_key && card.achievements?.some(a => a.id)
        ? this.steam?.achievementDetails?.(app, until).catch(() => undefined) : undefined,
      this.localize(card,until),
    ])
    const achievements = card.achievements?.map(a => ({ ...a, ...details?.get(a.id) }))
    const icons = await Promise.all((achievements || []).slice(0, 60).map(a => this.avatar(a.icon, until).catch(() => '')))
    signal.throwIfAborted()
    const content = { ...localized, theme: card.theme || config.image_render_style, day, clock: card.clock || time.clock,
      note, onlineCount, playtimeHours, achievements, total: details?.size || card.total }
    // The background install may have finished while remote artwork was loading.
    if (!fonts.length && this.fonts) fonts = await this.fonts.paths(lifetime)
    const svg = layout(content, { covers, portrait, avatar, frame, rows, icons, steamList: config.enable_steam_style })
    try {
      return await this.png(svg, fonts, signal)
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof Error && error.message === 'no usable font') {
        if (!this.fonts || !config.font_download_enabled || fonts.length) throw error
        const installed = await this.fonts.waitForInstall(signal)
        if (!installed.length) throw error
        return this.png(svg, installed, signal)
      }
      // Retry a list without optional remote media if the native decoder rejected it.
      if (card.kind !== 'list' || !(avatar || rows.some(row => row.avatar || row.frame || row.cover))) throw error
      return this.png(layout(content, { covers: [], steamList: config.enable_steam_style }), fonts, signal)
    }
  }
  private async png(svg: string, fonts: string[], signal: AbortSignal) {
    signal.throwIfAborted()
    // The inline renderer uses require even when the host evaluates ESM via stdin.
    const worker = new Worker(source, { eval: true, execArgv: ['--input-type=commonjs'], workerData: {
      binary: this.binary, fallback: this.fallback, svg, fonts, checkFonts: this.checkedFonts !== fonts.join(),
    } })
    let abort!: () => void
    try {
      const png = await new Promise<Uint8Array>((resolve, reject) => {
        abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        worker.once('error', reject)
        worker.once('exit', () => reject(new Error('render interrupted')))
        worker.once('message', resolve)
      })
      this.checkedFonts = fonts.join()
      return 'data:image/png;base64,' + Buffer.from(png).toString('base64')
    } finally {
      signal.removeEventListener('abort', abort)
      await worker.terminate()
    }
  }
}
