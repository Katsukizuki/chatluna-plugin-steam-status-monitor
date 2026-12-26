import { intervals, parseAppIds } from './rules'

export const priceRegions = ['CN', 'US', 'JP', 'KR', 'RU', 'UA', 'TR', 'HK', 'TW']
export const currencyRegions: Record<string, string> = { CNY: 'CN', JPY: 'JP', USD: 'US', EUR: 'DE', GBP: 'GB',
  KRW: 'KR', RUB: 'RU', UAH: 'UA', TRY: 'TR', PLN: 'PL', BRL: 'BR', INR: 'IN', HKD: 'HK', TWD: 'TW' }
export const defaults = {
  image_render_style: 'glass', enable_presence_image: true, enable_steam_style: false, detailed_poll_log: true,
  cache_avatar_hours: 24, cache_avatar_frame_hours: 720, cache_cover_vertical_hours: 0, cache_cover_horizontal_hours: 0,
  price_region: 'CN', price_currency: 'CNY', price_compare_regions: 'NONE',
  fixed_poll_interval: 0,
  smart_poll_intervals: intervals.join(','),
  max_group_size: 20, retry_times: 3,
  enable_achievement_poll: true, max_achievement_notifications: 5,
  enable_game_start_notify: true,
  enable_game_end_notify: true,
  enable_network_fluctuation_notify: true,
  enable_user_online_notify: false,
  enable_user_offline_notify: false,
  notify_quiet_hours: '0,0',
  notify_send_text: true,
  game_filter_mode: '全部游戏',
  game_filter_ids: '',
  rank_push_hour: 8, rank_push_minute: 30,
  enable_owned_games_notify: false, notify_send_image: true,
  owned_games_max_per_notify: 5, owned_games_notify_style: 'auto',
  owned_games_auto_compact_threshold: 3, owned_games_compact_page_size: 8,
  owned_games_compact_max_pages: 3, owned_games_compact_cover_concurrency: 4,
  owned_games_poll_interval: 1800, owned_games_include_free: true,
  owned_games_daily_budget: 3000, owned_games_grace_days: 7, owned_games_ignore_appids: '',
}

export type Settings = typeof defaults
export const deployment = {
  steam_api_base: '', sgdb_api_base: '', sgdb_api_key: '', enable_proxy: false, proxy_url: '', ssl_ca_file: '',
  font_download_enabled: true, font_pack_url: '', font_download_timeout_sec: 600,
  qq_official_secret: '', qq_official_appid: '',
}
// Deployment fields stay in the host, never in settings overrides or the panel RPC.
export const advancedDefaults = {
  steam_api_base:'', steam_store_base:'', itad_api_base:'', sgdb_api_base:'',
  enable_proxy:false, proxy_url:'', ssl_ca_file:'', font_download_enabled:true,
  font_pack_url:'',font_download_timeout_sec:600, qq_official_secret:'',qq_official_appid:'',price_translation_model:'',
}
export type Config = Settings & typeof deployment & {
  itad_api_key: string, itad_api_base: string, steam_store_base: string, price_translation_model: string
  deliveryMode: 'live' | 'observe' | 'pilot'
  pilotTargets: string[]
  migrationMode: 'none' | 'stage' | 'activate' | 'backup'
  migrationFile: string
  migrationDigest: string
  instanceId: string, steam_api_key: string, timeZone: string, admins: string[]
}

export const ranges: Partial<Record<keyof Settings, number[]>> = {
  cache_avatar_hours: [0, 87600], cache_avatar_frame_hours: [0, 87600],
  cache_cover_vertical_hours: [0, 87600], cache_cover_horizontal_hours: [0, 87600],
  owned_games_max_per_notify: [1, 20], owned_games_auto_compact_threshold: [1, 20],
  owned_games_compact_page_size: [1, 20], owned_games_compact_max_pages: [1, 10],
  owned_games_compact_cover_concurrency: [1, 8],
  max_achievement_notifications: [1, 40], max_group_size: [1, 5000], fixed_poll_interval: [0, 86400], retry_times: [0, 5],
  rank_push_hour: [0, 23], rank_push_minute: [0, 59], owned_games_poll_interval: [600, 604800],
  owned_games_daily_budget: [50, 100000], owned_games_grace_days: [0, 365],
}

export class UserError extends Error {}

export function setting(key: string, value: unknown): Partial<Settings> {
  if (!Object.hasOwn(defaults, key)) throw new UserError('不支持该参数，密钥只允许从宿主配置。')
  const field = key as keyof Settings
  if (value === null || !['string', 'number', 'boolean'].includes(typeof value)) throw new UserError('配置值类型无效。')
  const text = String(value).trim()
  let result: string | boolean | number = text
  if (typeof defaults[field] === 'boolean') {
    if (/^(true|1|on|yes|开启|启用)$/i.test(text)) result = true
    else if (/^(false|0|off|no|关闭|禁用)$/i.test(text)) result = false
    else throw new UserError('布尔值无效。')
  } else if (typeof defaults[field] === 'number') {
    const [min, max] = ranges[field]!
    if (!/^\d+$/.test(text) || +text < min || +text > max) throw new UserError('请填写 ' + min + ' 至 ' + max + ' 的整数。')
    result = +text
  } else if (key === 'notify_quiet_hours') {
    const parts = text.split(/[\s,，、;；]+/)
    if (parts.length !== 2 || parts.some(n => !/^\d+$/.test(n) || +n > 23)) throw new UserError('请填写两个 0–23 整点。')
    result = parts.map(Number).join(',')
  } else if (key === 'smart_poll_intervals') {
    const parts = text.split(/[,，]/).map(x => x.trim())
    if (parts.length !== 6 || parts.some(x => !/^\d+$/.test(x) || +x < 1 || +x > 1440)) throw new UserError('请填写 6 个 1–1440 的分钟数。')
    result = parts.map(Number).join(',')
  } else if (key === 'price_region' || key === 'price_currency' || key === 'price_compare_regions') {
    const choices = key === 'price_currency' ? Object.keys(currencyRegions) :
      [...priceRegions, key === 'price_region' ? '' : 'NONE']
    result = text.toUpperCase()
    if (!choices.includes(result)) throw new UserError('不支持此地区或货币。')
  } else if (key === 'image_render_style') {
    if (['glass', '毛玻璃', '极光', '玻璃'].includes(text.toLowerCase())) result = 'glass'
    else if (['classic', '经典', '原版'].includes(text.toLowerCase())) result = 'classic'
    else throw new UserError('请选择 glass 或 classic。')
  } else if (key === 'owned_games_notify_style') {
    if (!['auto', 'detailed', 'compact'].includes(text)) throw new UserError('入库模式需为 auto、detailed 或 compact。')
  } else if (key === 'game_filter_mode') {
    if (!['全部游戏', '白名单', '黑名单'].includes(text)) throw new UserError('游戏过滤模式无效。')
  } else {
    const [valid, invalid] = parseAppIds(text)
    if (invalid.length) throw new UserError('请输入有效的游戏 AppID。')
    result = valid.join(',')
  }
  return { [key]: result }
}

export function configure(raw: Partial<Config> = {}): Config {
  const deliveryMode = raw.deliveryMode ?? 'live'
  if (!['live', 'observe', 'pilot'].includes(deliveryMode)) throw new UserError('投递阶段无效。')
  const pilotTargets = raw.pilotTargets ?? []
  if (!Array.isArray(pilotTargets)) throw new UserError('试点范围需为数组。')
  for (const key of pilotTargets) {
    try {
      if (typeof key !== 'string') throw Error()
      const parts = JSON.parse(key)
      if (!Array.isArray(parts) || parts.length !== 4 || parts.some((part, i) =>
        typeof part !== 'string' || (!part && i !== 2)) || key !== JSON.stringify(parts)) throw Error()
    } catch { throw new UserError('试点目标必须为后台提供的完整路由键。') }
  }
  const migrationMode = raw.migrationMode || 'none'
  if (!['none', 'stage', 'activate', 'backup'].includes(migrationMode)) throw new UserError('迁移模式无效。')
  const base = (url: string | undefined, fallback: string) => {
    if (!url?.trim()) return fallback
    const target = new URL(url)
    if (target.protocol !== 'https:' || target.username || target.password || target.search || target.hash)
      throw new UserError('接口地址仅允许不带凭据、参数或片段的 HTTPS 地址。')
    return target.href.replace(/\/+$/, '')
  }
  for (const key of Object.keys(deployment) as (keyof typeof deployment)[]) {
    if (raw[key] !== undefined && typeof raw[key] !== typeof deployment[key]) throw new UserError('宿主部署参数类型错误。')
  }
  const fontTimeout = raw.font_download_timeout_sec ?? 600
  if (!Number.isInteger(fontTimeout) || fontTimeout < 1 || fontTimeout > 3600) throw new UserError('字体超时需为 1–3600 秒。')
  if (raw.enable_proxy && !/^https?:\/\/|^socks5h?:\/\//i.test(raw.proxy_url || '')) throw new UserError('代理地址无效。')
  if (raw.qq_official_secret && !/^\S{8,256}$/.test(raw.qq_official_secret)) throw new UserError('QQ 应用密钥格式无效。')
  if (raw.qq_official_appid && !/^\d{5,20}$/.test(raw.qq_official_appid)) throw new UserError('QQ 应用 ID 无效。')
  const cfg: Config = { ...defaults, ...deployment, deliveryMode, pilotTargets: [...new Set(pilotTargets)],
    steam_api_base: base(raw.steam_api_base, 'https://api.steampowered.com'),
    sgdb_api_base: base(raw.sgdb_api_base, 'https://www.steamgriddb.com/api/v2'),
    sgdb_api_key: raw.sgdb_api_key?.trim() || '', enable_proxy: raw.enable_proxy === true,
    proxy_url: raw.proxy_url?.trim() || '', ssl_ca_file: raw.ssl_ca_file?.trim() || '',
    font_download_enabled: raw.font_download_enabled ?? deployment.font_download_enabled, font_download_timeout_sec: fontTimeout,
    font_pack_url: base(raw.font_pack_url, ''), qq_official_secret: raw.qq_official_secret?.trim() || '',
    qq_official_appid: raw.qq_official_appid || '', itad_api_key: raw.itad_api_key?.trim() || '',
    itad_api_base: base(raw.itad_api_base, 'https://api.isthereanydeal.com'),
    steam_store_base: base(raw.steam_store_base, 'https://store.steampowered.com'),
    price_translation_model: raw.price_translation_model?.trim() || '', migrationMode, migrationFile: raw.migrationFile || '', migrationDigest: raw.migrationDigest || '', instanceId: raw.instanceId ?? 'default', steam_api_key: raw.steam_api_key?.trim() ?? '',
    timeZone: raw.timeZone ?? 'Asia/Shanghai', admins: raw.admins ?? [] }
  if (!/^[A-Za-z0-9_-]{1,48}$/.test(cfg.instanceId)) throw new UserError('instanceId 无效。')
  if (!Array.isArray(cfg.admins) || cfg.admins.some(x => typeof x !== 'string')) throw new UserError('管理员列表格式无效。')
  for (const key of Object.keys(defaults) as (keyof Settings)[]) {
    if (raw[key] !== undefined) Object.assign(cfg, setting(key, raw[key]))
  }
  return cfg
}
