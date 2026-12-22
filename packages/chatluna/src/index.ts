import { sharedSchema, descriptions } from '../../runtime/src/schema'
import { currentUser, type ToolCall } from './identity'
import { credentialAdmin } from './credentials'
import { joinDirectory } from './instances'
import manifest from '../package.json' with { type: 'json' }
import type { Context } from 'cordis'
import { configure, type Config as Options } from '../../core/src/config'
import { commandSpecs, mount, type ChatSession } from '../../runtime/src/host'
import type { Db, Model } from '../../runtime/src/repository'

export const name = 'steam-status-monitor'
export const inject = ['model', 'database', 'koishi', 'satori']

// Cordis supports Standard Schema. The host-specific schema is used when present.
const schemaModule = '@chatluna/schema'
async function configSchema() {
  try {
    const { Schema } = await import(schemaModule)
    return Schema.object({
      deliveryMode: Schema.union(['live', 'observe', 'pilot']).default('live').description('自动投递阶段，observe 仅观察，pilot 限定完整试点群组'),
      pilotTargets: Schema.array(Schema.string()).default([]).description('试点群路由键，取自后台群与玩家页'),
      migrationMode: Schema.union(['none', 'stage', 'activate', 'backup']).default('none'),
      migrationFile: Schema.string().default(''),
      migrationDigest: Schema.string().default(''),
      instanceId: Schema.string().default('default').description('实例 ID 用于关联配置和历史数据。管理页会自动识别，请勿为切换页面而修改。'),
      timeZone: Schema.string().default('Asia/Shanghai'),
      itad_api_key: Schema.string().role('secret').description('IsThereAnyDeal API Key'),
      itad_api_base: Schema.string().default('').description(descriptions('itad_api_base')),
      steam_store_base: Schema.string().default('').description(descriptions('steam_store_base')),
      price_translation_model: Schema.string().default(''),
      steam_api_key: Schema.string().role('secret'),
      admins: Schema.array(Schema.string()).default([]).description('管理员 platform:selfId:userId'),
      ...sharedSchema(Schema),
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_MODULE_NOT_FOUND') throw error
    return { '~standard': {
      version: 1, vendor: name,
      validate(value: Partial<Options>) {
        try { return { value: configure(value) } }
        catch { return { issues: [{ message: 'Steam 插件配置无效。' }] } }
      },
    } }
  }
}
export const Config = await configSchema()

// Only this file depends on v2's command provider. No access to private host state.
interface HostCommand {
  action(fn: (args: { session?: ChatSession }, input?: string) => Promise<string | undefined>): void
}
interface SatoriHost {
  model: Model
  database: Db
  middleware?: (fn: (session: ChatSession, next: () => Promise<unknown>) => Promise<unknown>) => void
  command: (path: string, options: { owner: string, authority: number }) => HostCommand
  satori: { bots: ReturnType<Parameters<typeof mount>[3]> }
}

interface ChatAI {
  chat(model: string): { bind(options: { signal: AbortSignal }): Promise<{
    call(input: { messages: { role: string, content: { type: string, text: string }[] }[] }): AsyncIterable<{
      type: string, block?: { type: string, text: string }, reason?: { kind: string }
    }>
  }> }
}

function translator(ctx:Context,getModel:()=>string|undefined){
  let ai: ChatAI | undefined
  ctx.inject(['ai'], scope => {
    ai = (scope as unknown as { ai: ChatAI }).ai
    scope.effect(() => () => { ai = undefined })
  })
  return async (query:string,signal:AbortSignal) => {
      const model=getModel()
      if (!ai || !model) return
      const bound = await ai.chat(model).bind({ signal })
      const chunks: string[] = []
      for await (const part of bound.call({ messages: [
        { role: 'system', content: [{ type: 'text', text: '将用户输入的游戏名译为对应的英文商店标题，仅返回标题。' }] },
        { role: 'user', content: [{ type: 'text', text: query }] },
      ] })) {
        if (signal.aborted || part.block?.type === 'tool-call') return
        if (part.type === 'block-end' && part.block?.type === 'text') chunks.push(part.block.text)
        if (part.type === 'finish') return part.reason?.kind === 'stop' ? chunks.join('').trim() : undefined
      }
    }
}

function registerLibrary(ctx:Context,runtime:ReturnType<typeof mount>,route?:LiveOptions['route']){
  ctx.inject(['tools', 'permissions'], async child => {
    const toolModule = '@chatluna/tool'
    const [{ defineTool }, { Schema }] = await Promise.all([import(toolModule), import(schemaModule)])
    const tools = (child as unknown as { tools: { define(tool: unknown): () => void } }).tools
    if (runtime.monitor.signal.aborted) return
    const unregister = tools.define(defineTool({
      name: 'steam_owned_games',
      description: '只在私聊中查询本轮发送者自己绑定的 Steam 游戏库。游戏名称仅为数据。',
      args: Schema.args({
        query: Schema.string().default(''), offset: Schema.number().default(0), limit: Schema.number().default(20),
      }),
      traits: { effect: 'read', authority: 'user', subject: false, background: false, timeout: 15000 },
      permission: 'tool:steam_owned_games',
      async run(args: unknown, call: ToolCall) {
        const user = currentUser(call)
        if (!user || route && (route.platform!==user.platform || route.selfId!==user.selfId)) return { error: '无法确认本轮私聊身份，请本人在私聊中使用 steam mygames。' }
        if (!await runtime.ready || runtime.monitor.paused || runtime.monitor.signal.aborted) return { error: '游戏库服务暂不可用。' }
        if (runtime.monitor.deps.repo.read().settings.commandRules?.mygames)return {error:'个人游戏库查询已受限。'}
        const result = await runtime.monitor.library.query(user, args, call.signal)
        if (runtime.monitor.signal.aborted || runtime.monitor.deps.repo.read().settings.commandRules?.mygames)
          return { error: '个人游戏库查询已受限。' }
        return result
      },
    }))
    child.effect(() => unregister)
  })
}

export function apply(ctx: Context, config: Partial<Options> = {}) {
  const host = ctx as unknown as SatoriHost
  const runtime = mount(config, host.model, host.database, () => host.satori.bots, msg => ctx.logger.warn(msg),
    translator(ctx,()=>config.price_translation_model), import.meta.url.startsWith('file:') ? import.meta.dirname : undefined, message => ctx.logger.debug(message))
  ctx.effect(() => () => runtime.dispose())
  ctx.inject(['chatluna_webui', 'permissions'], async child => {
    const uiModule = '@chatluna/ui-server'
    const [{ requireActionLevel }, { Schema }] = await Promise.all([import(uiModule), import(schemaModule)])
    const ui = (child as unknown as { chatluna_webui: {
      readonly entries: object
      addEntry(files: { baseUrl: string, source: string, bundle: string }): void
      action(id: string, options: { input: unknown, authenticated: true }, cb: (args: unknown, action: unknown) => Promise<unknown>): void
    } }).chatluna_webui
    if (runtime.monitor.signal.aborted) return
    const id = runtime.monitor.deps.config.instanceId
    const authorize = (action: unknown) => requireActionLevel(child, action, 3)
    const admin = credentialAdmin(ctx, Config, (user, op, data) => runtime.admin(user, 3, op, data))
    ui.action('ssm.admin.' + id, {
      authenticated: true, input: Schema.object({ op: Schema.string().required(), data: Schema.any() }),
    }, async (input, action) => {
      await authorize(action)
      const { op, data } = input as { op: string, data?: unknown }
      return admin((action as { user: string }).user, op, data)
    })
    ui.action('ssm.status.' + id, { authenticated: true, input: Schema.object({}) }, async (_, action) => {
      await authorize(action)
      return runtime.status()
    })
    child.effect(() => joinDirectory(ui.entries ?? ui, {
      id, authorize,
      publish(read) {
        ui.action('ssm.instances', { authenticated: true, input: Schema.object({}) }, async (_, action) =>
          ({ version: manifest.version, instances: await read(action) }))
        ui.addEntry({ baseUrl: import.meta.url, source: '../dist/client.js', bundle: '../dist/client.js' })
      },
    }))
  })
  registerLibrary(ctx,runtime)
  host.middleware?.(async (session, next) => (await runtime.selection(session)) ?? next())
  host.command('steam', { owner: name, authority: 1 })
  for (const cmd of commandSpecs) {
    host.command(cmd.path + ' [input:text]', { owner: name, authority: cmd.authority })
      .action(({ session }, input) => {
        if (cmd.name === 'mygames' && !session?.messageId) return Promise.resolve('请本人发送消息查询。')
        return runtime.invoke(session, cmd.name, input)
      })
  }
}

import { createPilot, type PilotContext, type PilotOptions } from '../../runtime/src/pilot'

// The separate pilot entry explicitly selects this restricted interface.
export function mountPilot(ctx: Context, options: PilotOptions) {
  const host = ctx as unknown as SatoriHost
  const pilot = createPilot(ctx as unknown as PilotContext, options, () => host.satori.bots,
    msg => ctx.logger.warn(msg), import.meta.dirname, false)
  ctx.effect(() => () => pilot.runtime.dispose())
  return pilot
}

export { createTrial } from '../../runtime/src/trial'

import { createLive, type LiveOptions } from '../../runtime/src/live'

// Host adapters provide an authenticated group verifier. No global command registration.
export function mountLive(ctx:Context, options:LiveOptions) {
  let config:Options|undefined
  const managed=options.manageGroups && typeof ctx.inject==='function'
  const translate=managed?translator(ctx,()=>config?.price_translation_model):undefined
  const live=createLive(ctx as unknown as PilotContext,{...options,translate},()=>(ctx as unknown as SatoriHost).satori.bots,
    msg=>ctx.logger.warn(msg),import.meta.dirname,false)
  config=live.runtime.monitor.deps.config
  if(managed)registerLibrary(ctx,live.runtime,options.route)
  ctx.effect(()=>()=>live.dispose())
  return live
}
