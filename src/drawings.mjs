// Drawing coordinates are separate from the map layout and from all Orca ownership data.
import {validId} from './organization.mjs'
import {eligibleTalk} from './groups.mjs'
export const DRAWING_KEY='map-drawings.v1.'
export const scopes=['all','projects','bots']
const maxItems=200
const kinds=['arrow','line','box','text']
const colors=['violet','teal','amber','rose','slate']
const coordinate=v=>Number.isFinite(v)&&Math.abs(v)<=1e6
function point(p,attached){
  if(!p||typeof p!=='object'||Array.isArray(p))return
  if(Object.hasOwn(p,'card')){
    if(attached&&(validId(p.card)||p.card==='none'))return {card:p.card}
    return
  }
  if(coordinate(p.x)&&coordinate(p.y))return {x:Math.round(p.x*10)/10,y:Math.round(p.y*10)/10}
}
export function shape(v){
  if(!v||!validId(v.id)||!kinds.includes(v.kind)||!colors.includes(v.color)||typeof v.dash!=='boolean')return
  const text=v.kind==='text',box=v.kind==='box'
  if(typeof v.label!=='string'||v.label.length>(text?120:36)||
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v.label)||
    (text?!v.label.trim()||v.label.split('\n').length>8:v.label.includes('\n')))return
  const a=point(v.a,!box&&!text),b=point(v.b,!box&&!text)
  if(!a||!b||a.card&&a.card===b.card)return
  if(!a.card&&!b.card&&(box||text?a.x===b.x||a.y===b.y:a.x===b.x&&a.y===b.y))return
  const entry={id:v.id,kind:v.kind,color:v.color,dash:v.dash,label:v.label,a,b}
  if(text){
    if(![16,22,30].includes(v.size)||b.x-a.x<50||b.y-a.y<32||b.x-a.x>380||b.y-a.y>2500)return
    entry.size=v.size
  }
  if(v.lock!==undefined){
    const {cards,marks}=v.lock||{}
    const ids=(arr,allowNone)=>Array.isArray(arr)&&arr.length<=200&&new Set(arr).size===arr.length&&
      arr.every(id=>validId(id)||allowNone&&id==='none')
    if(!box||v.frame!==undefined||!ids(cards,true)||!ids(marks,false)||
      !cards.length&&!marks.length||marks.includes(entry.id))return
    entry.lock={cards:cards.slice(),marks:marks.slice()}
  }
  if(v.frame!==undefined){
    const {cards,pad}=v.frame||{}
    if(!box||!Array.isArray(cards)||!cards.length||cards.length>200||new Set(cards).size!==cards.length||
      !cards.every(id=>validId(id)||id==='none')||!Array.isArray(pad)||pad.length!==4||
      !pad.every(x=>coordinate(x)&&x>=0))return
    entry.frame={cards:cards.slice(),pad:pad.map(x=>Math.round(x*10)/10)}
  }
  return entry
}
export function readDrawings(raw){
  if(raw==null)return {rev:0,items:[]}
  if(!Number.isSafeInteger(raw.rev)||raw.rev<0||raw.rev>=Number.MAX_SAFE_INTEGER||
    !Array.isArray(raw.items)||raw.items.length>maxItems)throw Error('drawing_unavailable')
  const items=raw.items.map(shape)
  if(items.some(x=>!x)||new Set(items.map(x=>x.id)).size!==items.length)throw Error('drawing_unavailable')
  if(references(items)>2400||!validGroups(items))throw Error('drawing_unavailable')
  return {rev:raw.rev,items}
}
export function allowedCard(snapshot,scope,id){
  if(!snapshot)return false
  if(id==='none')return scope!=='bots'&&snapshot.workspaces.some(w=>!w.project||w.project==='none')
  if((snapshot.layout?.[scope]?.[id]||snapshot.layout?.groups?.[scope]?.some(g=>g.members.includes(id)))&&
    snapshot.rows?.some(r=>r.id===id&&eligibleTalk(r,scope)))return true
  return scope!=='projects'&&snapshot.bots.some(b=>b.id===id)||
    scope!=='bots'&&(snapshot.projects.some(p=>p.id===id)||snapshot.workspaces.some(w=>w.id===id))
}
// A card or mark can be part of at most one locked frame in a mode.
export function validGroups(items){
  const cards=new Set(),marks=new Set(),index=new Map(items.map(s=>[s.id,s]))
  for(const {lock} of items)if(lock){
    for(const id of lock.cards){
      if(cards.has(id))return false
      cards.add(id)
    }
    for(const id of lock.marks){
      const member=index.get(id)
      if(marks.has(id)||!member||member.lock)return false
      if([member.a.card,member.b.card,...(member.frame?.cards||[])].some(c=>c&&!lock.cards.includes(c)))return false
      marks.add(id)
    }
  }
  return true
}
export const references=items=>items.reduce((n,s)=>n+(s.frame?.cards.length||0)+(s.lock?.cards.length||0),0)
export function changeDrawing(data,input,snapshot){
  if(!input||!scopes.includes(input.scope)||!validId(input.id)||!['put','remove'].includes(input.op))return {code:'invalid'}
  if(input.rev!==data.rev)return {code:'stale',data}
  const items=data.items.slice(),at=items.findIndex(x=>x.id===input.id)
  if(items.some(s=>s.lock?.marks.includes(input.id)))return {code:'locked'}
  if(input.op==='remove'){
    if(at<0)return {code:'missing'}
    items.splice(at,1)
  }else{
    const entry=shape(input.value)
    if(!entry||entry.id!==input.id)return {code:'invalid'}
    const old=items[at]
    if((entry.lock||old?.lock)&&(!entry.lock||!old?.lock||
      JSON.stringify([old.lock,old.a,old.b])!==JSON.stringify([entry.lock,entry.a,entry.b])))return {code:'locked'}
    for(const p of [entry.a,entry.b])if(p.card&&!allowedCard(snapshot,input.scope,p.card))return {code:'missing'}
    if(entry.frame&&!entry.frame.cards.every(id=>allowedCard(snapshot,input.scope,id)))return {code:'missing'}
    if(at>=0)items[at]=entry
    else{
      if(items.length>=maxItems)return {code:'limit'}
      items.push(entry)
    }
  }
  if(references(items)>2400)return {code:'limit'}
  return {next:{rev:data.rev+1,items}}
}
