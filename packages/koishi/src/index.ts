import { sharedSchema, descriptions } from '../../runtime/src/schema'
import { resolve } from 'node:path'
import { Schema, type Context } from 'koishi'
import { type Config as Options } from '../../core/src/config'
import { mount, commandSpecs, type ChatSession } from '../../runtime/src/host'
import type { Model, Db } from '../../runtime/src/repository'

export const name = 'steam-status-monitor'
export const inject = ['database']
export const Config = Schema.object({
  deliveryMode: Schema.union(['live', 'observe', 'pilot']).default('live').description('自动投递阶段，observe 仅观察，pilot 限定完整试点群组'),
  pilotTargets: Schema.array(Schema.string()).default([]).description('试点群路由键，取自后台群与玩家页'),
  migrationMode: Schema.union(['none', 'stage', 'activate', 'backup']).default('none'),
  migrationFile: Schema.string().default(''),
  migrationDigest: Schema.string().default(''),
  instanceId: Schema.string().default('default').description('实例标识，启用后不要更改'),
  timeZone: Schema.string().default('Asia/Shanghai').description('统计与静默时区'),
  itad_api_key: Schema.string().role('secret').description('IsThereAnyDeal API Key'),
  itad_api_base: Schema.string().default('').description(descriptions('itad_api_base')),
  steam_store_base: Schema.string().default('').description(descriptions('steam_store_base')),
  steam_api_key: Schema.string().role('secret').description('Steam Web API Key'),
  ...sharedSchema(Schema),
})

export function apply(ctx: Context, config: Partial<Options> = {}) {
  const logger = ctx.logger(name)
  const runtime = mount(config, ctx.model as unknown as Model, ctx.database as unknown as Db,
    () => ctx.bots, message => logger.warn(message), undefined, __dirname, message => logger.debug(message))
  ctx.on('dispose', () => runtime.dispose())
  ctx.middleware(async (session, next) => (await runtime.selection(session as ChatSession, true)) ?? next())
  ctx.command('steam', 'Steam 状态监控')
  for (const cmd of commandSpecs) {
    ctx.command(cmd.path + ' [input:text]', 'Steam ' + cmd.name, { authority: cmd.authority })
      .userFields(['authority'])
      .action(({ session }, input) => runtime.invoke(session, cmd.name, input, true))
  }
  ctx.inject(['console'], child => {
    const consoleService = (child as unknown as { console: unknown }).console as {
      listeners: Record<string, { callback: unknown }>
      addEntry(files: { dev: string, prod: string }): void
      addListener(name: string, fn: (this: Client, op: string, data: unknown) => unknown, options: { authority: number }): void
    }
    type Client = { auth?: { id: number, authority: number, expiredAt: number } }
    function requireAdmin(client: Client) {
      const user = client?.auth
      if (!user?.id || !Number.isFinite(user.authority) || user.authority < 3 || !(user.expiredAt > Date.now()))
        throw new Error('需要登录有效的管理员账号。')
      return user
    }
    consoleService.addEntry({ dev: resolve(__dirname, '../dist/index.js'), prod: resolve(__dirname, '../dist') })
    const adminKey = 'ssm/admin/' + runtime.monitor.deps.config.instanceId
    const statusKey = 'ssm/status/' + runtime.monitor.deps.config.instanceId
    consoleService.addListener(adminKey, function (op, data) {
      const user = requireAdmin(this)
      return runtime.admin(String(user.id), user.authority, op, data)
    }, { authority: 3 })
    consoleService.addListener(statusKey, function () {
      requireAdmin(this)
      return runtime.status()
    }, { authority: 3 })
    for (const key of [adminKey, statusKey]) {
      const listener = consoleService.listeners[key]
      child.on('dispose', () => {
        if (consoleService.listeners[key] === listener) delete consoleService.listeners[key]
      })
    }
  })
}

import { createPilot, type PilotContext, type PilotOptions } from '../../runtime/src/pilot'

export function mountPilot(ctx: Context, options: PilotOptions) {
  const pilot = createPilot(ctx as unknown as PilotContext, options, () => ctx.bots,
    msg => ctx.logger(name).warn(msg), __dirname, true)
  ctx.on('dispose', () => pilot.runtime.dispose())
  return pilot
}

export { createTrial } from '../../runtime/src/trial'

import { createLive, type LiveOptions } from '../../runtime/src/live'

// Host adapters provide an authenticated group verifier. No global command registration.
export function mountLive(ctx:Context, options:LiveOptions) {
  const live=createLive(ctx as unknown as PilotContext,options,()=>ctx.bots,
    msg=>ctx.logger(name).warn(msg),__dirname,true)
  ctx.on('dispose',()=>live.dispose())
  return live
}
