// The worker and both views use the same tree, including standalone Bot bookmarks.
import { createRequire } from 'node:module'
import { validId } from './organization.mjs'
const load=createRequire(import.meta.url)
const B=load('../ui/board-data.js'),G=load('../ui/group.js')
const T=load('../ui/tree-data.js'),O=load('../ui/overview-data.js')
export const WATCH_KEY='map-tracked-branches.v1'
const safeTime=t=>Number.isSafeInteger(t)&&t>=0
const validAnchor=id=>validId(id)||id==='none'||
  typeof id==='string'&&/^b-(?:none|[a-f0-9]{24})-[a-f0-9]{24}$/.test(id)
const maxPins=1200
const phases=new Set(['working','done','unknown','other'])
export function readWatch(data){
  if(data==null)return {rev:0,pins:[],turns:{}}
  const {rev,pins,turns}=data
  if(!safeTime(rev)||!Array.isArray(pins)||pins.length>maxPins||
    !pins.every(p=>validAnchor(p?.id)&&safeTime(p.since))||new Set(pins.map(p=>p.id)).size!==pins.length||
    !turns||typeof turns!=='object'||Array.isArray(turns)||Object.keys(turns).length>2400||
    !Object.entries(turns).every(([id,v])=>validId(id)&&phases.has(v?.phase)&&
      safeTime(v.at)&&typeof v.unread==='boolean'))throw new Error('watch_unavailable')
  return {rev,pins:pins.map(({id,since})=>({id,since})),turns}
}
const serialize=o=>JSON.stringify(o)
const view=state=>({available:true,rev:state.rev,pins:state.pins.map(p=>p.id),
  unread:Object.keys(state.turns).filter(k=>state.turns[k].unread)})
const outage=()=>({available:false,rev:0,pins:[],unread:[],unreadRows:[]})
export function reconcile(state,snapshot,change=null,now=Date.now()){
  if(change&&change.rev!==state.rev)return {code:'stale'}
  const tree=T.build(B.init(snapshot,false,G),7,true,{bots:true})
  const ownerOf=new Map()
  for(const n of tree.nodes.values()){
    if(n.kind==='space'||n.kind==='bot')for(const e of n.ownEntries)ownerOf.set(e.id,n)
  }
  const knownRows=new Set(snapshot.rows.map(r=>r.id))
  const normalized=new Map()
  let migrated=false
  for(const p of state.pins){
    if(tree.nodes.has(p.id)&&p.id!=='all'){
      const prev=normalized.get(p.id)
      normalized.set(p.id,prev?Math.min(prev,p.since):p.since)
    }else if(ownerOf.get(p.id)?.kind==='space'){
      const sid=ownerOf.get(p.id).id,prev=normalized.get(sid)
      normalized.set(sid,prev?Math.min(prev,p.since):p.since)
      migrated=true
    }else if(p.id.startsWith('b-')||knownRows.has(p.id)){
      migrated=true
    }else{
      const prev=normalized.get(p.id)
      normalized.set(p.id,prev?Math.min(prev,p.since):p.since)
    }
  }
  let pins=migrated||normalized.size!==state.pins.length?
    [...normalized.entries()].map(([id,since])=>({id,since})):state.pins
  if(!change&&!pins.length&&!migrated)return {state,completed:[],view:{available:true,rev:state.rev,pins:[],unread:[],unreadRows:[]}}
  if(change){
    const {op,id}=change
    if(op==='add'||op==='ensure'){
      const node=tree.nodes.get(id)
      if(!validAnchor(id)||id==='all'||!node||(op==='ensure'&&node.kind!=='space'))return {code:'invalid'}
      const covered=op==='ensure'&&tree.path(node).some(a=>pins.some(p=>p.id===a.id))
      if(!covered){
        if(pins.some(p=>p.id===id))return {code:'invalid'}
        if(pins.length>=maxPins)return {code:'limit'}
        pins=pins.concat({id,since:now})
      }
    }else if(op==='remove'){
      if(!pins.some(p=>p.id===id))return {code:'invalid'}
      pins=pins.filter(p=>p.id!==id)
    }else if(op==='read'){
      const space=tree.nodes.get(id)
      if(!validId(id)||!['space','bot'].includes(space?.kind)||!space.ownEntries.some(e=>state.turns[e.id]?.unread))return {code:'invalid'}
    }else if(op==='readOne'){
      const turn=state.turns[id]
      if(!validId(id)||!turn?.unread||turn.phase!=='done'||turn.at!==change.at||
        ownerOf.get(id)?.id!==change.spaceId)return {code:'stale'}
    }else if(op!=='readAll'&&op!=='readPinned')return {code:'invalid'}
  }
  const scope=O.selection(tree,pins.map(p=>p.id))
  const added=new Map(pins.map(p=>[p.id,p.since]))
  const turns={},completed=[]
  for(const r of snapshot.rows){
    const space=ownerOf.get(r.id)
    if(!space||!scope.has(space.id))continue
    const since=Math.min(...tree.path(space).map(a=>added.get(a.id)??Infinity))
    if(!Number.isFinite(since))continue
    const old=state.turns[r.id]
    let phase=phases.has(r.turn?.phase)?r.turn.phase:'unknown'
    let at=safeTime(r.turn?.at)?r.turn.at:0
    // An unavailable source or a late snapshot cannot consume a completion.
    if(old&&(phase==='unknown'||(at&&old.at>at))){
      phase=old.phase;at=old.at
    }
    const fresh=phase==='done'&&(at?at>since&&at>(old?.at||0)&&at<=now+60000:old?.phase==='working')
    const current=phase==='done'&&r.turn?.phase==='done'&&at===(r.turn.at||0)
    const clear=change?.op==='readAll'||(change?.op==='readPinned'&&added.has(space.id))||
      (change?.op==='read'&&change.id===space.id)||
      (change?.op==='readOne'&&change.id===r.id&&current&&!fresh)
    turns[r.id]={phase,at:at||old?.at||0,unread:!!(fresh||(!clear&&old?.unread))}
    // A rerun, interrupted turn or late inventory must not be an F2 destination.
    if(current&&turns[r.id].unread)completed.push({id:r.id,spaceId:space.id,at:turns[r.id].at})
  }
  // Keep state during incomplete inventories, without displaying or exposing missing nodes.
  // On an intentional removal, keep only the union of the remaining paths.
  if(pins.length&&change?.op!=='remove'&&(snapshot.warnings?.length||pins.some(p=>!tree.nodes.has(p.id)))){
    for(const [id,v] of Object.entries(state.turns)){
      if(!turns[id]&&!knownRows.has(id)&&Object.keys(turns).length<2400)turns[id]=v
    }
  }
  const dirty=pins!==state.pins||Object.keys(turns).length!==Object.keys(state.turns).length||
    Object.keys(turns).some(id=>serialize(turns[id])!==serialize(state.turns[id]))
  const next=dirty?{rev:state.rev+1,pins,turns}:state
  // Only expose the same opaque IDs already present in the visible rows.
  // Separate an owner's reminder from the specific chats that produced it.
  const unreadRows=Object.keys(next.turns).filter(id=>next.turns[id].unread&&scope.has(ownerOf.get(id)?.id))
  const unread=[...new Set(unreadRows.map(id=>ownerOf.get(id).id))]
  return {state:next,completed,view:{available:true,rev:next.rev,pins:next.pins.map(p=>p.id),unread,unreadRows}}
}

export function createWatch(orca){
  let shown=null,chain=Promise.resolve()
  function updateBar(v){
    const on=v.unread.length>0
    if(shown===on||!orca.commands?.register)return
    shown=on
    const params={id:'back',icon:on?'check':'branch',tone:on?'success':'neutral',
      text:on?'返回地图 · 新完成':'返回地图',
      tooltip:(on?'工作区有新完成提醒，':'')+'返回 AsterCrew 星图  ⌥F1 或 ⇧⌘M'}
    try{Promise.resolve(orca.host.call('statusBar.update',params)).catch(()=>{shown=null})}catch{shown=null}
  }
  function queue(task){
    chain=chain.then(task,task)
    return chain
  }
  if(orca.commands?.register)queue(async()=>{
    try{updateBar(view(readWatch(await orca.storage.get(WATCH_KEY))))}catch{}
  })
  const sync=(snapshot,change=null)=>queue(async()=>{
    try{
      const old=readWatch(await orca.storage.get(WATCH_KEY))
      const result=reconcile(old,snapshot,change)
      if(result.code)return {ok:false,code:result.code}
      if(old!==result.state)await orca.storage.set(WATCH_KEY,result.state)
      updateBar(result.view)
      return {ok:true,view:result.view,completed:result.completed}
    }catch{return {ok:false,code:'storage',view:outage()}}
  })
  return {sync}
}
