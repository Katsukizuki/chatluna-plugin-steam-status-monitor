import { createElement, useEffect, useRef } from 'react'
import { callAction } from '@chatluna/ui-client/client'
import { mount } from './panel'

function SteamPage() {
  const parent = useRef(null)
  useEffect(() => mount(parent.current, (id, op, data) => callAction('ssm.admin.' + id, { op, data }),
    false, () => callAction('ssm.instances', {})), [])
  return createElement('div', { ref: parent, style: { height: '100%', overflow: 'auto' } })
}
export default function apply(ctx) {
  ctx.slots.route({ path: '/steam-monitor', page: async () => SteamPage, title: 'Steam 状态监控',
    icon: 'activity', group: 'capabilities', order: 30 })
}
