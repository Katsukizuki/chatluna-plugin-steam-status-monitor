import { send } from '@koishijs/client'
import { defineComponent, h, onBeforeUnmount, onMounted, ref } from 'vue'
import { mount } from './panel'

export default function apply(ctx) {
  ctx.page({
    name: 'Steam 状态监控', path: '/steam-monitor', icon: 'chart-bar', authority: 3,
    component: defineComponent({
      setup() {
        const parent = ref(null)
        let dispose
        onMounted(() => { dispose = mount(parent.value, (id, op, data) => send('ssm/admin/' + id, op, data)) })
        onBeforeUnmount(() => dispose?.())
        return () => h('div', { ref: parent, style: { height: '100%', overflow: 'auto' } })
      },
    }),
  })
}
