import { createElement,useEffect,useRef } from 'react'
import { callAction } from '@chatluna/ui-client/client'
import { mount } from './panel'
function Page(){
  const parent=useRef(null)
  useEffect(()=>mount(parent.current,(_,op,data)=>callAction('ssm.live.admin',{op,data}),true),[])
  return createElement('div',{ref:parent,style:{height:'100%',overflow:'auto'}})
}
export default function apply(ctx){
  ctx.slots.route({path:'/steam-monitor',page:async()=>Page,title:'Steam 监控',icon:'activity',group:'capabilities',order:30})
}
