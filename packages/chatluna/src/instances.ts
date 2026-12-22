// The WebUI service is proxied separately for each Cordis scope. Its public
// entry table is shared only by scopes attached to the same WebUI.
export interface Member {
  id: string
  authorize(action: unknown): Promise<void>
  publish(read: (action: unknown) => Promise<string[]>): void
}
const key = Symbol.for('steam-status-monitor.webui.directories.v1')
type Directories = WeakMap<object, Set<Member>>
const directories = (globalThis as typeof globalThis & { [key]?: Directories })[key] ??= new WeakMap()

export function joinDirectory(service: object, member: Member) {
  const members = directories.get(service) ?? new Set<Member>()
  if ([...members].some(m => m.id === member.id)) throw Error('该实例已注册管理页面。')
  const publish = (owner: Member) => owner.publish(async action => {
    // Check each scope independently. Do not disclose configuration, status,
    // or even the name of an instance belonging to a different permission scope.
    const allowed: Member[] = []
    let denied: unknown
    for (const m of [...members]) {
      try { await m.authorize(action) }
      catch (error) { denied = error; continue }
      allowed.push(m)
    }
    if (!allowed.length && denied) throw denied
    return allowed.filter(m => members.has(m)).map(m => m.id).sort()
  })
  if (!members.size) publish(member)
  members.add(member)
  directories.set(service, members)
  return () => {
    const owner = members.values().next().value
    if (!members.delete(member)) return
    const next = members.values().next().value
    // Entry and action disposers are owned by the registering Cordis scope.
    // Transfer both together if that scope unloads before its siblings.
    if (!next) directories.delete(service)
    else if (owner === member) publish(next)
  }
}
