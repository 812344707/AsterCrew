// Overview groups own only an ordered list of opaque references and a position.
// Never write a conversation title, a route or a copy of a workspace into storage.
import {validId} from './organization.mjs'

const coordinate=n=>Number.isFinite(n)&&Math.abs(n)<=1e6
const round=n=>Math.round(n*10)/10
const tones=['violet','teal','amber','rose','slate']
const nameKey=s=>s.normalize('NFKC').toLowerCase()
export function readGroup(g){
  if(!g||!validId(g.id)||!tones.includes(g.color)||!coordinate(g.x)||!coordinate(g.y)||
    (g.collapsed!==undefined&&typeof g.collapsed!=='boolean')||
    typeof g.name!=='string'||!g.name.trim()||g.name.length>48||
    /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(g.name)||
    !Array.isArray(g.members)||!g.members.length||g.members.length>200||
    !g.members.every(validId)||new Set(g.members).size!==g.members.length)return
  return {id:g.id,name:g.name.trim(),color:g.color,x:round(g.x),y:round(g.y),members:g.members.slice(),...(g.collapsed?{collapsed:true}:{})}
}

export function readGroups(value){
  if(!Array.isArray(value)||value.length>100)throw Error('groups_unavailable')
  const ids=new Set(),names=new Set(),members=new Set()
  return value.map(raw=>{
    const g=readGroup(raw)
    if(!g||ids.has(g.id)||names.has(nameKey(g.name)))throw Error('groups_unavailable')
    ids.add(g.id);names.add(nameKey(g.name))
    for(const id of g.members){
      if(members.has(id)||members.size>=2400)throw Error('groups_unavailable')
      members.add(id)
    }
    return g
  })
}

export const eligibleTalk=(row,scope)=>!row.archived&&(
  row.kind==='chat'&&scope!=='projects'||row.kind==='direct'&&scope!=='bots')
export function memberIds(snapshot,scope){
  const ids=new Set()
  if(scope!=='projects')for(const bot of snapshot?.bots||[])ids.add(bot.id)
  if(scope!=='bots'){
    for(const w of snapshot?.workspaces||[])ids.add(w.id)
    for(const p of snapshot?.projects||[])ids.add(p.id)
  }
  for(const row of snapshot?.rows||[])if(eligibleTalk(row,scope))ids.add(row.id)
  return ids
}

export function changeGroups(data,snapshot,input){
  const {scope,id,value,before}=input
  const list=data.groups[scope],current=list.find(g=>g.id===id)
  if(!validId(id)||!snapshot||before!==null&&(!readGroup(before)||before.id!==id))return {code:'invalid'}
  // An editor may have stayed open while another window saved a new membership.
  if(JSON.stringify(current||null)!==JSON.stringify(before===null?null:readGroup(before)))return {code:'stale',layout:data}
  let items
  if(value===null){
    if(!current)return {code:'missing'}
    items=list.filter(g=>g!==current)
  }else{
    const group=readGroup(value)
    if(!group||group.id!==id)return {code:'invalid'}
    const known=memberIds(snapshot,scope)
    if(group.members.some(k=>!known.has(k)&&!current?.members.includes(k)))return {code:'missing'}
    if(list.some(g=>g!==current&&nameKey(g.name)===nameKey(group.name)))return {code:'name'}
    const used=new Set(list.filter(g=>g!==current).flatMap(g=>g.members))
    if(group.members.some(k=>used.has(k)))return {code:'taken'}
    if(list.length>=100&&!current||used.size+group.members.length>2400)return {code:'limit'}
    items=current?list.map(g=>g===current?group:g):list.concat(group)
  }
  return {next:{...data,rev:data.rev+1,groups:{...data.groups,[scope]:items}}}
}
