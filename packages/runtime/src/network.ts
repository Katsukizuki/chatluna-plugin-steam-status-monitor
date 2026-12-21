import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { rootCertificates, createSecureContext } from 'node:tls'
import { UserError, type Config } from '../../core/src/config'

export async function bytes(response: Response, max: number) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel()
    throw new Error('invalid response')
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > max) throw new Error('response too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function transport(c: Config) {
  let ca: string[] | undefined
  let proxy: URL | undefined
  try {
    if (c.ssl_ca_file) {
      const pem = readFileSync(c.ssl_ca_file, 'utf8')
      if (!pem.includes('-----BEGIN CERTIFICATE-----')) throw new Error()
      new X509Certificate(pem)
      createSecureContext({ ca: pem })
      ca = [...rootCertificates, pem]
    }
    if (c.enable_proxy) {
      proxy = new URL(c.proxy_url)
      if (!proxy.hostname || proxy.search || proxy.hash || !['', '/'].includes(proxy.pathname)) throw new Error()
    }
  } catch { throw new UserError('代理或 CA 文件无效。') }

  async function create() {
    const { Agent, ProxyAgent, buildConnector } = await import('undici')
    if (!proxy) return new Agent({ connect: { ca } })
    if (!proxy.protocol.startsWith('socks5'))
      return new ProxyAgent({ uri: proxy.href, requestTls: { ca }, proxyTls: { ca } })
    const { SocksClient } = await import('socks')
    const connector = buildConnector({ ca })
    const socks = { type: 5 as const, host: proxy.hostname, port: Number(proxy.port || 1080),
      userId: decodeURIComponent(proxy.username), password: decodeURIComponent(proxy.password) }
    return new Agent({ connect(options, done) {
      if (options.protocol !== 'https:') return done(new Error('HTTPS required'), null)
      SocksClient.createConnection({ command: 'connect', proxy: socks, timeout: 8000,
        destination: { host: options.hostname, port: Number(options.port || 443) } })
        .then(({ socket }) => connector({ ...options, httpSocket: socket }, done), err => done(err, null))
    } })
  }
  let agent: ReturnType<typeof create> | undefined
  const request: typeof fetch = async (url, init) => {
    if (!ca && !proxy) return fetch(url, init)
    const dispatcher = await (agent ??= create())
    return fetch(url, { ...init, dispatcher } as RequestInit)
  }
  return { request, async close() { await agent?.then(x => x.destroy(), () => {}) } }
}
