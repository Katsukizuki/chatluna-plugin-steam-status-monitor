import { defaults, deployment } from '../../core/src/config'
import zh from '../../../client/labels.json'
import en from '../../../client/labels.en.json'

export function descriptions(key: string) {
  const field = key as keyof typeof zh
  return zh[field] + ' · ' + en[field]
}

type Builder<T, V> = { default(value: V): { description(label: string): T } }
export function sharedSchema<S, B, N>(schema: {
  string(): Builder<S, string> & { role(name: string): { description(label: string): S } }
  boolean(): Builder<B, boolean>
  number(): Builder<N, number>
}) {
  return Object.fromEntries(Object.entries({ ...deployment, ...defaults }).map(([key, value]) => {
    const field = typeof value === 'number' ? schema.number().default(value) :
      typeof value === 'boolean' ? schema.boolean().default(value) :
      ['proxy_url', 'sgdb_api_key', 'qq_official_secret'].includes(key) ? schema.string().role('secret') : schema.string().default(value)
    return [key, field.description(descriptions(key))]
  }))
}
