import { currencyRegions, defaults, deployment, priceRegions } from '../../core/src/config'
import zh from '../../../client/labels.json'
import notes from '../../../client/setting-help.json'

type Key = keyof typeof notes
export function descriptions(key: string) {
  return [zh[key as keyof typeof zh], notes[key as Key]].filter(Boolean).join(' · ')
}

type Field<T> = { description(text: string): T, label?(text: string): Field<T> }
type Builder<T, V> = { default(value: V): Field<T> }
const choices: Partial<Record<Key, string[]>> = {
  price_region: [...priceRegions, ''], price_compare_regions: ['NONE', ...priceRegions],
  price_currency: Object.keys(currencyRegions), image_render_style: ['glass', 'classic'],
  game_filter_mode: ['全部游戏', '白名单', '黑名单'], owned_games_notify_style: ['auto', 'detailed', 'compact'],
  migrationMode: ['none', 'stage', 'activate', 'backup'],
}
const secrets = new Set(['steam_api_key', 'sgdb_api_key', 'itad_api_key', 'proxy_url', 'qq_official_secret'])

export function describe<T>(key: Key, field: Field<T>) {
  return field.label ? field.label(zh[key]).description(notes[key]) : field.description(descriptions(key))
}

export function sharedSchema<S, B, N>(schema: {
  string(): Builder<S, string> & { role(name: string): Field<S> }
  union(values: string[]): Builder<S, string>
  boolean(): Builder<B, boolean>
  number(): Builder<N, number>
}, chatluna = false) {
  const { price_currency, price_region, price_compare_regions, ...settings } = defaults
  const { sgdb_api_key, ...network } = deployment
  const values = {
    steam_api_key: '', sgdb_api_key, itad_api_key: '',
    price_currency, price_region, price_compare_regions,
    ...(chatluna && { price_translation_model: '' }),
    ...settings, ...network, itad_api_base: '', steam_store_base: '',
    instanceId: 'default', timeZone: 'Asia/Shanghai',
    migrationMode: 'none', migrationFile: '', migrationDigest: '',
  }
  return Object.fromEntries(Object.entries(values).map(([name, value]) => {
    const key = name as Key
    const options = choices[key]
    const field = typeof value === 'number' ? schema.number().default(value) :
      typeof value === 'boolean' ? schema.boolean().default(value) :
      secrets.has(key) ? schema.string().role('secret') :
      (options ? schema.union(options) : schema.string()).default(value)
    return [key, describe<S | B | N>(key, field)]
  }))
}
