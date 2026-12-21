// Reference settings adapter for managed hosts and the native transaction tests.
import { Schema } from '@chatluna/schema'

import { liveDefaults, liveKeys, applyNative, nativeValues } from './p13-settings.ts'
import { credentialAdmin, credentialKeys as secrets } from '../packages/chatluna/src/credentials.ts'
import { advancedDefaults, ranges, priceRegions, currencyRegions } from '../packages/core/src/config'
import labels from '../client/labels.json'

// Adapter factory for host integrations. No implicit bootstrap, files or routes.
export const name = 'steam-monitor-settings'
export const usage='Steam 状态监控 · 仅限已授权群。这里设置默认值，修改某一项后，该项会采用新值。群内指令与「能力 → Steam 监控」可单独覆盖。群、玩家和排行订阅请在「能力 → Steam 监控」管理。'

const sections = [
  ['图片与消息', ['image_render_style','notify_send_image','notify_send_text','enable_presence_image','enable_steam_style','notify_quiet_hours']],
  ['状态通知', ['enable_game_start_notify','enable_game_end_notify','enable_user_online_notify','enable_user_offline_notify','enable_network_fluctuation_notify']],
  ['监控与过滤', ['fixed_poll_interval','smart_poll_intervals','retry_times','max_group_size','detailed_poll_log','game_filter_mode','game_filter_ids']],
  ['成就与每日排行', ['enable_achievement_poll','max_achievement_notifications','rank_push_hour','rank_push_minute']],
  ['游戏库与入库通知', ['enable_owned_games_notify','owned_games_notify_style','owned_games_poll_interval','owned_games_include_free','owned_games_auto_compact_threshold',
    'owned_games_max_per_notify','owned_games_compact_page_size','owned_games_compact_max_pages','owned_games_compact_cover_concurrency',
    'owned_games_daily_budget','owned_games_grace_days','owned_games_ignore_appids']],
  ['商店与查价', ['price_region','price_compare_regions','price_currency']],
  ['高级接口与网络', ['steam_api_base','steam_store_base','itad_api_base','sgdb_api_base','enable_proxy','proxy_url','ssl_ca_file','price_translation_model']],
  ['字体与 QQ 官方应用', ['font_download_enabled','font_pack_url','font_download_timeout_sec','qq_official_appid','qq_official_secret']],
  ['图片缓存', ['cache_avatar_hours','cache_avatar_frame_hours','cache_cover_vertical_hours','cache_cover_horizontal_hours']],
]
const notes={
  price_translation_model:'可选，填写 ChatLuna 模型标识。查价翻译只发送游戏名。',
  qq_official_appid:'须与宿主已接入的 QQ 官方机器人一致。',
  steam_api_base:'留空使用官方地址。仅填写可信的 HTTPS 服务，接口会收到对应密钥。',
  itad_api_base:'留空使用官方地址。仅填写可信的 HTTPS 服务，接口会收到对应密钥。',
  sgdb_api_base:'留空使用官方地址。仅填写可信的 HTTPS 服务，接口会收到对应密钥。',
  ssl_ca_file:'服务器上的 PEM 证书路径，留空使用系统信任列表。',
  proxy_url:'启用代理后生效，支持 HTTP、HTTPS 和 SOCKS5。',
  image_render_style:'玻璃主题使用竖版封面和模糊背景。经典主题可切换至 Steam 好友列表样式。',
  enable_presence_image:'仅在玻璃主题开启上线或下线通知时生效。',
  notify_send_text:'关闭后，自动推送出图失败时也不补发文字。',
  notify_quiet_hours:'北京时间，输入两个整点并用逗号分隔。22,7 表示夜间静默，0,0 表示全天允许。',
  fixed_poll_interval:'0 启用智能轮询。固定模式按整分钟调度，建议使用 60 的倍数。',
  smart_poll_intervals:'依次填写游戏中、在线或刚离线、离线 3 小时内、1 天内、2 天内和更久的间隔，用逗号分隔。',
  game_filter_ids:'填入以逗号分隔的 AppID。留空时不过滤。',
  rank_push_hour:'使用北京时间。排行订阅由「能力 → Steam 监控」管理。',
  owned_games_ignore_appids:'多个 AppID 用逗号分隔。',
  owned_games_include_free:'切换后将静默重建游戏库基线。',
  price_compare_regions:'选择一个额外对比地区。主区不变。',
}
const enums={
  image_render_style:{glass:'玻璃',classic:'经典'},
  owned_games_notify_style:{compact:'合并',detailed:'逐款',auto:'自动'},
  game_filter_mode:['全部游戏','白名单','黑名单'],
  price_region:['',...priceRegions],price_compare_regions:['NONE',...priceRegions],price_currency:Object.keys(currencyRegions),
}
function field(key){
  const value=liveDefaults[key]??advancedDefaults[key]
  let s
  if (enums[key]) {
    const choices=enums[key]
    const pairs=Array.isArray(choices)?choices.map(v=>[v,v==='NONE'?'不对比':v||'按货币选择']):Object.entries(choices)
    s=Schema.union(pairs.map(([v,label])=>Schema.const(v).description(label)))
  } else if (typeof value==='boolean') s=Schema.boolean()
  else if (typeof value==='number') {
    const [lo,hi]=key==='font_download_timeout_sec'?[1,3600]:ranges[key]
    s=Schema.number().min(lo).max(hi).step(1)
  } else s=Schema.string()
  if (key==='notify_quiet_hours') s=s.pattern(/^\s*(?:[01]?\d|2[0-3])[\s,，、;；]+(?:[01]?\d|2[0-3])\s*$/)
  if (key==='smart_poll_intervals') s=s.pattern(/^\s*[1-9]\d{0,3}(?:\s*[,，]\s*[1-9]\d{0,3}){5}\s*$/)
  if (key==='game_filter_ids'||key==='owned_games_ignore_appids') s=s.pattern(/^[\d\s,，]*$/)
  if(['qq_official_secret','proxy_url'].includes(key))s=s.role('secret').label(labels[key])
  else s=s.default(value).label(labels[key])
  const description=notes[key]||(key.startsWith('cache_')?'0 表示仅在容量不足或清理缓存时失效。':'')
  return description?s.description(description):s
}
const groups=sections.map(([name,keys])=>Schema.object(Object.fromEntries(keys.map(k=>[k,field(k)]))).description(name))
groups.push(Schema.object(Object.fromEntries(secrets.map(k=>[k,Schema.string().role('secret').label(labels[k]).description(
  k==='steam_api_key'?'留空沿用服务器已保存的 Steam 密钥。':'可选，留空时不启用对应服务。'
)]))).description('服务密钥'))
export const Config=Schema.intersect(groups)
const credentials=c=>secrets.map(k=>(c[k]||'').trim())
function validate(input) {
  const [key]=credentials(input)
  if (key&&!/^[a-f0-9]{32}$/i.test(key)) throw Error('Steam Web API Key 应为 32 位十六进制字符。')
  return nativeValues(input)
}
export function apply(ctx, config={}) {
  const [steamKey]=credentials(config)
  const initial=validate(config)
  return {
    steamKey,count:liveKeys.length+secrets.length+Object.keys(advancedDefaults).length,
    admin:handler=>credentialAdmin(ctx,Config,handler),
    async connect(runtime,publish,serverKey) {
      const m=runtime.monitor
      m.deps.log=message=>ctx.logger.debug(message)
      function save(raw, values) {
        const [steam, itad, sgdb]=credentials(raw)
        const publishHost = runtime.prepareHost({ ...advancedDefaults, ...raw, steam_api_key: steam || serverKey,
          itad_api_key: itad, sgdb_api_key: sgdb })
        return applyNative(m, values, publishHost)
      }
      const ready=runtime.ready.then(async ok=>{
        if (!ok||m.paused) return false
        await save(config,initial)
        return true
      })
      // Compare endpoints against the preceding committed configuration, even
      // when two update events arrive while the first journal is still pending.
      let updates=Promise.resolve()
      ctx.on('internal/update',async input=>{
        const next={...input}
        const changed=validate(next)
        const update=updates.then(async()=>{
          if(!await ready) throw Error('监控服务尚未就绪。')
          await save(next,changed)
          publish()
        })
        updates=update.catch(()=>{})
        return update
      })
      return ready
    },
  }
}
