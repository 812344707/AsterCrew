// Store opaque owner IDs and world coordinates only. The three maps are independent.
import { validId } from './organization.mjs'
import { readGroups, changeGroups, memberIds, eligibleTalk } from './groups.mjs'
export const LAYOUT_KEY='map-positions.v1'
const scopes=['all','projects','bots']
const modes=['hierarchy','compact']
const anchor=id=>id==='all'||id==='none'||validId(id)
const coordinate=x=>Number.isFinite(x)&&Math.abs(x)<=1e6
export const maxPoints=2400
const fresh=()=>({rev:0,all:{},projects:{},bots:{},groups:{all:[],projects:[],bots:[]},
  desk:{editor:'hierarchy',panel:'compact'},scope:{editor:'all',panel:'all'}})
export function readLayout(value){
  const data=fresh()
  if(value==null)return data
  const bad=()=>{throw Error('layout_unavailable')}
  if(!Number.isSafeInteger(value.rev)||value.rev<0||value.rev>=Number.MAX_SAFE_INTEGER)bad()
  data.rev=value.rev
  for(const surface of ['panel','editor']){
    if(!modes.includes(value.desk?.[surface])||!scopes.includes(value.scope?.[surface]))bad()
    data.desk[surface]=value.desk[surface]
    data.scope[surface]=value.scope[surface]
  }
  for(const scope of scopes){
    if(value.groups!==undefined)data.groups[scope]=readGroups(value.groups?.[scope])
    const points=value[scope]
    if(!points||typeof points!=='object'||Array.isArray(points)||Object.keys(points).length>maxPoints)bad()
    for(const [id,pair] of Object.entries(points)){
      if(!anchor(id)||!Array.isArray(pair)||pair.length!==2||!coordinate(pair[0])||!coordinate(pair[1]))bad()
      data[scope][id]=[pair[0],pair[1]]
    }
  }
  return data
}
const point=p=>p===null||Array.isArray(p)&&p.length===2&&coordinate(p[0])&&coordinate(p[1])
const hasTalk=(snapshot,scope,id)=>snapshot.rows?.some(r=>r.id===id&&eligibleTalk(r,scope))
// Releasing a member and placing it on the canvas (or transferring to a
// second group) must succeed or fail as one edit, including during undo.
function regroup(data,snapshot,{scope,changes,points}){
  const invalid={code:'invalid'}
  if(!snapshot||!Array.isArray(changes)||!changes.length||changes.length>2||
    !Array.isArray(points)||points.length>2)return invalid
  const touched=new Set(),changed=new Set()
  let next=data
  for(const change of changes){
    if(!change||touched.has(change.id))return invalid
    touched.add(change.id)
    const {id,before,value}=change
    const result=changeGroups(next,snapshot,{scope,id,before,value})
    if(!result.next)return result.code==='stale'?{code:'stale',layout:data}:result
    // Each member left in this set either joined or left the grouped set.
    // A direct transfer appears twice and must not change its saved position.
    for(const member of [...(before?.members||[]),...(value?.members||[])]){
      if(changed.has(member))changed.delete(member)
      else changed.add(member)
    }
    next=result.next
  }
  const positions={...data[scope]}
  const known=memberIds(snapshot,scope)
  for(const p of points){
    if(!p||!changed.delete(p.id)||!validId(p.id)||!point(p.before)||!point(p.after))return invalid
    if(!known.has(p.id))return {code:'missing'}
    if(JSON.stringify(p.before)!==JSON.stringify(positions[p.id]||null))return {code:'stale',layout:data}
    if(p.after===null)delete positions[p.id]
    else positions[p.id]=p.after.map(v=>Math.round(v*10)/10)
  }
  if(Object.keys(positions).length>maxPoints)return {code:'limit'}
  return {next:{...next,rev:data.rev+1,[scope]:positions}}
}
export function changeLayout(data,snapshot,input,surface){
  if(!['editor','panel'].includes(surface)||!input)return {code:'invalid'}
  if(input.rev!==data.rev)return {code:'stale',layout:data}
  const {op,scope,id,x,y,mode}=input
  const next={...data,rev:data.rev+1}
  if(op==='desk'&&modes.includes(mode))next.desk={...data.desk,[surface]:mode}
  else if(!scopes.includes(scope))return {code:'invalid'}
  else if(op==='group')return changeGroups(data,snapshot,input)
  else if(op==='regroup')return regroup(data,snapshot,input)
  else if(op==='hideTalk'){
    if(!validId(id)||!data[scope][id]||!hasTalk(snapshot,scope,id))return {code:'missing'}
    if(data.groups[scope].some(g=>g.members.includes(id)))return {code:'grouped'}
    next[scope]={...data[scope]}
    delete next[scope][id]
  }else if(op==='scope')next.scope={...data.scope,[surface]:scope}
  else if(op==='reset')next[scope]={}
  else if(op==='move'&&anchor(id)&&coordinate(x)&&coordinate(y)){
    if(data.groups[scope].some(g=>g.members.includes(id)))return {code:'grouped'}
    const has=list=>list?.some(n=>n.id===id)
    // Older maps may still store an 'all' point. Leave it inert on read.
    const allowed=(data[scope][id]&&hasTalk(snapshot,scope,id))||(scope!=='projects'&&has(snapshot.bots))||
      (scope!=='bots'&&(has(snapshot.projects)||has(snapshot.workspaces)||id==='none'&&snapshot.workspaces.some(w=>!w.project)))
    if(!allowed)return {code:'invalid'}
    const points=data[scope]
    if(!Object.hasOwn(points,id)&&Object.keys(points).length>=maxPoints)return {code:'limit'}
    next[scope]={...points,[id]:[Math.round(x*10)/10,Math.round(y*10)/10]}
  }else return {code:'invalid'}
  return {next}
}
