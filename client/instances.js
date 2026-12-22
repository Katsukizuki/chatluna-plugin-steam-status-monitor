const valid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(id)
const param = 'instance'

// Neither URL nor storage is an authority. Resolve both against the authenticated
// directory on every refresh. Only a successful page load updates the preference.
export function instancePicker(select, info, discover) {
  const key = 'steam-status-monitor:instance:' + location.pathname
  let ids = [], version = ''
  const saved = () => {
    try { return localStorage.getItem(key) } catch { return null }
  }
  function describe(id) {
    info.textContent = version ? 'v' + version + (id ? ' · 当前实例 ' + id : ' · ' + ids.length + ' 个可用实例') : ''
    select.title = id
  }
  function render(id) {
    select.replaceChildren()
    if (!id) select.add(new Option(ids.length ? '请选择实例' : '暂无可用实例', ''))
    for (const item of ids) select.add(new Option(item, item))
    select.value = id
    describe(id)
  }
  return {
    lock(busy) { select.disabled = busy || !ids.length || (ids.length === 1 && !!select.value) },
    async refresh(current) {
      ids = []
      version = ''
      render('')
      select.options[0].textContent = '正在识别…'
      let result
      try { result = await discover() }
      catch (error) {
        render('')
        throw Error(connectionError(error, true))
      }
      if (!Array.isArray(result?.instances) || !result.instances.every(valid) || typeof result.version !== 'string') {
        render('')
        throw Error('实例列表格式异常，请检查插件版本并刷新。')
      }
      version = result.version
      ids = [...new Set(result.instances)].sort()
      const links = new URLSearchParams(location.search).getAll(param)
      const remembered = saved()
      const requested = current || (links.length ? (links.length === 1 ? links[0] : '') : remembered)
      let id = ids.includes(requested) ? requested : ''
      let message = ''
      if (!ids.length) message = '没有可用实例。请确认插件已启用并有管理权限，然后点击刷新。'
      else if (!id && (current || links.length)) message = '指定的实例不可用，请重新选择实例。'
      else if (!id) {
        if (ids.length === 1) id = ids[0]
        if (remembered) message = '上次使用的实例已不可用。' + (id ? '已连接唯一可用实例 ' + id + '。' : '请重新选择实例。')
        else if (!id) message = '检测到多个实例，请选择要管理的实例。'
      }
      render(id)
      return { id, message }
    },
    select(id) {
      if (!ids.includes(id)) throw Error('请选择列表中的有效实例。')
      render(id)
    },
    remember(id) {
      try { localStorage.setItem(key, id) } catch { /* Storage may be disabled. */ }
      try {
        const url = new URL(location.href)
        if (!url.searchParams.has(param)) return
        url.searchParams.set(param, id)
        history.replaceState(history.state, '', url)
      } catch { /* Embedded WebViews may disallow URL updates. */ }
    },
  }
}

export function connectionError(error, discovery = false) {
  const detail = [error?.code, error?.status, error?.message, error].join(' ')
  if (/401|unauthenticated|unauthorized|未登录/i.test(detail)) return '登录已失效，请重新登录 ChatLuna 后刷新。'
  if (/403|forbidden|permissionLevel|权限不足/i.test(detail)) return '访问被拒绝，请使用具备 3 级管理权限的账号登录。'
  if (discovery) return '无法获取实例列表。请确认已登录、具有 3 级权限且插件已更新并启用，然后点击刷新。'
  if (/404|no such action|not_found|当前实例暂不可用/i.test(detail)) return '实例已停用或暂不可用，请点击刷新重新获取实例列表。'
  return '管理服务请求失败，请检查网络、登录状态和实例权限后重试。'
}
