import { randomUUID } from 'node:crypto'
import { UserError } from '../../core/src/config'
import { isPlatformAccount, targets, userKey, type State } from '../../core/src/state'
import { resolveId } from './steam'
import type { Monitor } from './monitor'
import type { Params } from './statistics'

type Entry = { index:number, sid:string, user:string, nickname:string } | { index:number, error:string }
function field(raw:unknown, limit:number) {
  if (raw==null) return ''
  if (typeof raw!=='string'||raw.length>limit||/[\u0000-\u001f]/.test(raw)) throw new UserError('输入格式或长度无效。')
  return raw.trim()
}

// Resolve vanity URLs before taking the repository write lock. Only the Steam API
// receives the vanity slug. Do not fetch user-supplied links.
export async function resolvePlayers(m:Monitor, op:string, p:Params):Promise<Entry[]> {
  const rawValues = op==='groups_import_batch' ? p.ids : [{sid:p.sid,user:p.user,nickname:p.nickname}]
  if(!Array.isArray(rawValues)||!rawValues.length||rawValues.length>100)throw new UserError('请提交 1–100 项。')
  const values:unknown[]=rawValues
  const signal=AbortSignal.any([m.serviceSignal,AbortSignal.timeout(15000)])
  const pending=new Map<string,Promise<string>>()
  const result:Entry[]=[]
  let next=0
  async function worker(){
    while(next<values.length){
      const index=next++, raw=values[index]
      try {
        const item=typeof raw==='string'?{sid:raw}:raw
        if(!item||typeof item!=='object'||Array.isArray(item))throw new UserError('格式无效。')
        const row=item as Params
        const input=field(row.sid,512),account=field(row.user,128),nickname=field(row.nickname,64)
        const user=account==='-'?'':account
        if(user && !isPlatformAccount(user))throw new UserError('账号格式无效。')
        if(!pending.has(input))pending.set(input,resolveId(input,m.deps.steam,signal))
        const sid=await pending.get(input)!
        if(!/^\d{17}$/.test(sid))throw new UserError('未能解析 SteamID64。')
        result[index]={index,sid,user,nickname}
      } catch(err) {
        result[index]={index,error:err instanceof UserError?err.message:'解析失败，请检查资料链接或稍后重试。'}
      }
    }
  }
  await Promise.all([worker(),worker(),worker()])
  return result
}

export function addPlayers(s:State,key:string,rows:Entry[],max:number,linkOnly:boolean) {
  const target=s.target[key]
  let count=Object.values(s.watch).filter(w=>w.primary===key).length
  return rows.map(row=>{
    if('error' in row)return row
    const {index,sid,user,nickname}=row
    const linked=!!s.watch[sid], identity=user && userKey(target,user)
    const old=identity?s.binding[identity]:undefined
    if(targets(s,sid).includes(key))return {index,error:'已订阅。'}
    if(!linked && linkOnly)return {index,error:'请先添加主监控。'}
    if(!linked && count>=max)return {index,error:'已达群上限。'}
    if(identity && !target.verified)return {index,error:'请先核验目标群，再添加账号绑定。'}
    if(old && old.sid!==sid)return {index,error:'账号已绑定其他玩家，请先核对。'}
    if(linked){
      ;(s.link[sid]??=[]).push(key)
    }else{
      s.watch[sid]={primary:key,next:0,version:randomUUID()}
      count++
    }
    if(identity && !old)s.binding[identity]={sid,nickname:nickname||'*',verified:false}
    if(nickname && !identity && !s.remark[sid])s.remark[sid]=nickname
    return {index,sid,type:(linked?'联动':'主监控')+(identity&&!old?' · 绑定待核验':'')}
  })
}
