import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { currencyRegions } from '../../core/src/config'
import { bytes } from './network'

export type CnyRates = Readonly<Partial<Record<string, number>>>
type Snapshot = { fetchedAt: number, rates: CnyRates }

const currencies = Object.keys(currencyRegions).filter(code => code !== 'CNY')
const endpoint = 'https://api.frankfurter.dev/v2/rates?base=CNY&quotes=' + currencies.join(',')
const refreshMs = 6 * 60 * 60 * 1000
const retryMs = 15 * 60 * 1000
const valid = (rate: unknown): rate is number => typeof rate === 'number' && Number.isFinite(rate) && rate > 0

export class ExchangeRates {
  private cached?: Snapshot
  private loaded?: Promise<void>
  private pending?: Promise<void>
  private retryAt = 0

  constructor(private file: string, private request: typeof fetch, private now: () => number,
    private signal: AbortSignal) {}

  start(enabled: () => boolean) {
    const tick = () => { if (enabled()) void this.get() }
    const timer = setInterval(tick, retryMs).unref()
    this.signal.addEventListener('abort', () => clearInterval(timer), { once: true })
    tick()
  }

  async get(): Promise<CnyRates> {
    await (this.loaded ??= this.load().catch(() => {}))
    const now = this.now()
    if (!this.signal.aborted && now >= this.retryAt && (!this.cached || now - this.cached.fetchedAt >= refreshMs)) {
      this.pending ??= this.refresh().catch(() => { this.retryAt = this.now() + retryMs })
        .finally(() => { this.pending = undefined })
    }
    if (!this.cached) await this.pending
    return this.cached?.rates ?? {}
  }

  async idle() { await this.pending }

  private async load() {
    const loaded: Snapshot = JSON.parse(await readFile(this.file, 'utf8'))
    const rates = Object.fromEntries(currencies.flatMap(code => {
      const rate = loaded.rates?.[code]
      return valid(rate) ? [[code, rate]] : []
    }))
    if (Number.isFinite(loaded.fetchedAt) && loaded.fetchedAt <= this.now() && Object.keys(rates).length) {
      this.cached = { fetchedAt: loaded.fetchedAt, rates }
    }
  }

  private async refresh() {
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(5000)])
    const response = await this.request(endpoint, { redirect: 'error', signal })
    const data: unknown = JSON.parse((await bytes(response, 32_768)).toString('utf8'))
    if (!Array.isArray(data)) throw new Error('invalid exchange rates')
    const rates = Object.fromEntries(data.flatMap(item => {
      if (item?.base !== 'CNY' || !currencies.includes(item.quote) || !valid(item.rate) || !valid(1 / item.rate)) return []
      return [[item.quote, 1 / item.rate]]
    }))
    if (!Object.keys(rates).length) throw new Error('no exchange rates')
    signal.throwIfAborted()
    const snapshot = { fetchedAt: this.now(), rates: { ...this.cached?.rates, ...rates } }
    this.cached = snapshot
    const temporary = this.file + '.' + randomUUID() + '.tmp'
    await mkdir(dirname(this.file), { recursive: true })
    try {
      await writeFile(temporary, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600 })
      await rename(temporary, this.file)
    } finally {
      await unlink(temporary).catch(() => {})
    }
  }
}
