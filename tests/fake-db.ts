import assert from 'node:assert/strict'
import type { Db, Row } from '../packages/runtime/src/repository'

export class FakeDb implements Db {
  data = new Map<string, Map<string, Row>>()
  fail = false
  table(name: string) {
    if (!this.data.has(name)) this.data.set(name, new Map())
    return this.data.get(name)!
  }
  async get(name: string, query: Partial<Row>) {
    return [...this.table(name).values()].filter(row =>
      Object.entries(query).every(([key, value]) => row[key as keyof Row] === value))
  }
  async create(name: string, row: Row) {
    assert.ok(!this.table(name).has(row.id))
    this.table(name).set(row.id, row)
  }
  async remove(name: string, query: Partial<Row>) {
    for (const row of await this.get(name, query)) this.table(name).delete(row.id)
  }
  async upsert(name: string, rows: Row[]) {
    if (this.fail && name === 'ssm_daily') throw new Error('test failure')
    for (const row of rows) this.table(name).set(row.id, row)
  }
}
