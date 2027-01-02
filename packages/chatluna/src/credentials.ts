// Entered through the authenticated level-3 WebUI action. Keep keys out of monitor state.
type Data = Record<string, unknown>
type Admin = (user: string, op: string, data: unknown) => Promise<{ result?: unknown, error?: string, version?: string }>
interface Entry { id: string, options: { config?: Data }, spec?: { fiber?: object } }
interface Host {
  fiber?: { entry?: Entry }
  get(name: 'chatluna:config' | 'chatluna_config'): {
    tree?(): Entry[]
    fileStamp(id?: string): string | Promise<string>
    save(input: { id: string, options: { config: Data }, by: string, revision: string }): Promise<void>
  } | undefined
  get(name: 'chatluna:credentials' | 'chatluna_credentials'): {
    available: boolean
    withRewrite(input: { schema: unknown, document: Data, values: Data }, save: (values: Data) => Promise<void>): Promise<void>
  } | undefined
}

export const credentialKeys = ['steam_api_key', 'itad_api_key', 'sgdb_api_key']
const record = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v)

export function credentialAdmin(context: unknown, schema: unknown, admin: Admin): Admin {
  const ctx = context as Host
  return async (user, op, data) => {
    const writing = op === 'ssm.credentials_update'
    if (!writing && op !== 'ssm.settings_get') return admin(user, op, data)
    // Reuse the instance, lifecycle and scope checks without forwarding secrets.
    const current = await admin(user, 'ssm.settings_get', writing ? {} : data)
    if (current.error || !record(current.result)) return current
    try {
      const config = ctx.get('chatluna:config') ?? ctx.get('chatluna_config')
      const vault = ctx.get('chatluna:credentials') ?? ctx.get('chatluna_credentials')
      // rc.16 associates the running fiber with a declaration in the include tree.
      // Never select by package name: multiple instances may belong to different files.
      const fiber = ctx.fiber
      const entry = fiber && (fiber.entry ?? config?.tree?.().find(item => item.spec?.fiber === fiber))
      if (!entry?.id || !config || !vault?.available) return writing ? { error: 'ChatLuna 凭据服务不可用。' } : current
      const revision = await config.fileStamp(entry.id)
      if (!revision || typeof revision !== 'string') throw Error('missing revision')
      const document = entry.options.config ?? {}
      if (!writing) {
        const saved = credentialKeys.filter(k => !!document[k])
        return { ...current, result: { ...current.result, keyEditor: { revision, saved } } }
      }
      if (!record(data) || !record(data.patch) || Object.keys(data).some(k => !['version','revision','patch'].includes(k))) {
        return { error: '密钥请求格式无效。' }
      }
      if (data.version !== current.version || data.revision !== revision) return { error: '配置已变化，请刷新后重新填写密钥。' }
      const patch: Record<string, string> = {}
      for (const [key, value] of Object.entries(data.patch)) {
        if (!credentialKeys.includes(key)) return { error: '不支持此密钥。' }
        // Only an explicit reset sends null. Empty inputs preserve existing bindings.
        if (value === null) { patch[key] = ''; continue }
        if (typeof value !== 'string') return { error: '请输入有效的密钥。' }
        const text = value.trim()
        if (!text) continue
        if (key === 'steam_api_key' && !/^[a-f0-9]{32}$/i.test(text)) {
          return { error: 'Steam Web API Key 应为 32 位十六进制字符。' }
        }
        if (!/^[!-~]{1,512}$/.test(text) || /^\*+$/.test(text)) return { error: '请检查密钥是否包含空格、掩码或其他无效字符。' }
        patch[key] = text
      }
      if (!Object.keys(patch).length) return { result: '密钥没有变化。', version: current.version }
      await vault.withRewrite({ schema, document, values: { ...document, ...patch } }, values => {
        // Fail closed if the host did not recognize a secret field.
        for (const k of Object.keys(patch)) {
          const v = values[k]
          if (patch[k] ? !record(v) || typeof v.$credential !== 'string' : v != null) throw Error('credential binding')
        }
        return config.save({ id: entry.id, by: 'webui:' + user, options: { config: values }, revision })
      })
      return { result: '服务密钥已保存。', version: current.version }
    } catch {
      // Host validation errors may contain sensitive fields.
      return writing ? { error: '密钥保存失败，请刷新后重试或检查 ChatLuna 凭据服务。' } : current
    }
  }
}
