import { refreshQueuedRanks } from './ranking'
import { createHash } from 'node:crypto'
import { emptyState, type State } from '../../core/src/state'

// Shared subset of the Minato 3/4 APIs. The host provides its own driver.
export interface Row { id: string, instance: string, item: string, payload: string }
export interface Db {
  get(table: string, query: Partial<Row>): Promise<Row[]>
  create(table: string, row: Row): Promise<unknown>
  remove(table: string, query: Partial<Row>): Promise<unknown>
  upsert(table: string, rows: Row[], keys: string[]): Promise<unknown>
}
export interface Model {
  extend(table: string, columns: Record<string, unknown>, config: Record<string, unknown>): void
}
const buckets = Object.keys(emptyState()) as (keyof State)[]
const journal = 'ssm_commit'
type Patch = { table: string, rows: Row[], remove: string[] }

export function registerTables(model: Model) {
  for (const table of [journal, ...buckets.map(k => 'ssm_' + k)]) {
    model.extend(table, { id: 'string(64)', instance: 'string(48)', item: 'text', payload: 'text' }, { primary: 'id' })
  }
}

function hash(instance: string, key: string) {
  return createHash('sha256').update(JSON.stringify([instance, key])).digest('hex')
}

// Journal before applying a diff. Replaying the final values never adds minutes twice.
export class Repository {
  private state = emptyState()
  private tail: Promise<unknown> = Promise.resolve()
  private failed = false
  constructor(private db: Db, private instance: string) {}

  private async apply(patches: Patch[]) {
    for (const { table, rows, remove } of patches) {
      if (!buckets.some(bucket => 'ssm_' + bucket === table)) throw new Error('Unknown journal table')
      // Bound the statement size during multi-year imports. Recovery can repeat each chunk.
      for (let i = 0; i < rows.length; i += 200) await this.db.upsert(table, rows.slice(i, i + 200), ['id'])
      for (const id of remove) await this.db.remove(table, { id, instance: this.instance })
    }
    await this.db.remove(journal, { id: hash(this.instance, journal) })
  }

  async load() {
    const id = hash(this.instance, journal)
    const [pending] = await this.db.get(journal, { id })
    if (pending) await this.apply(JSON.parse(pending.payload))
    const result = emptyState()
    for (const bucket of buckets) {
      const rows = await this.db.get('ssm_' + bucket, { instance: this.instance })
      for (const row of rows) {
        if (row.id !== hash(this.instance, row.item) || Object.hasOwn(Object.prototype, row.item)) {
          throw new Error('Invalid or ambiguous Steam record')
        }
        Object.defineProperty(result[bucket], row.item, { value: JSON.parse(row.payload), enumerable: true, writable: true, configurable: true })
      }
    }
    this.state = result
  }

  read(): Readonly<State> { return this.state }
  idle() { return this.tail }

  // Notifications here must be synchronous, non-throwing in-memory updates.
  // They run after durable success and before the next queued writer can read.
  write<T>(fn: (draft: State) => T, onCommit?: () => void) {
    const work = this.tail.then(async () => {
      if (this.failed) throw new Error('Storage needs recovery')
      const draft = structuredClone(this.state)
      const value = fn(draft)
      refreshQueuedRanks(this.state, draft)
      const patches: Patch[] = []
      for (const bucket of buckets) {
        const before: Record<string, unknown> = this.state[bucket]
        const after: Record<string, unknown> = draft[bucket]
        const rows: Row[] = []
        for (const [item, data] of Object.entries(after)) {
          const payload = JSON.stringify(data)
          if (payload !== JSON.stringify(before[item])) rows.push({ id: hash(this.instance, item), instance: this.instance, item, payload })
        }
        const remove = Object.keys(before).filter(key => !Object.hasOwn(after, key)).map(key => hash(this.instance, key))
        if (rows.length || remove.length) patches.push({ table: 'ssm_' + bucket, rows, remove })
      }
      if (patches.length) {
        try {
          await this.db.create(journal, {
            id: hash(this.instance, journal), instance: this.instance, item: journal, payload: JSON.stringify(patches),
          })
          await this.apply(patches)
        } catch (error) {
          this.failed = true
          throw error
        }
      }
      this.state = draft
      onCommit?.()
      return value
    })
    this.tail = work.catch(() => undefined)
    return work
  }
}
