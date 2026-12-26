import {validId} from './organization.mjs'
const STORE='dashboard-views.v1'
const validLabel=(x,n)=>typeof x==='string' && x.trim().length>0 && x.length<=n && !/[\x00-\x1f\x7f]/.test(x)
const states=['all','attention','running','error','planned','waiting','progress','unknown','done','snoozed','other']
function validView(v){
  if(!v||!validLabel(v.name,48)||typeof v.id!=='string'||!/^[a-z0-9-]{1,48}$/.test(v.id))return null
  const q=v.q
  if(!q||!['talk','chat','direct','item','branch','terminal'].includes(q.kind) ||
     !states.includes(q.state)||!['map','bars'].includes(q.chart)||
     !Number.isInteger(q.days)||q.days<0||q.days>365||
     ![q.onlyOpen,q.cross,q.byBot].every(x=>typeof x==='boolean')||
     !(['','none'].includes(q.project)||validId(q.project))||
     !(['','direct'].includes(q.bot)||validId(q.bot))||
     !(q.tag===''||validLabel(q.tag,48)) || q.term)return null
  const {kind,state,days,cross,onlyOpen,chart,byBot,bot,project,tag}=q
  return {id:v.id,name:v.name.trim(),q:{kind,state,days,cross,onlyOpen,chart,byBot,bot,project,tag,term:''}}
}
function cleanViews(list){
  if(!Array.isArray(list)||list.length>40)return null
  const out=list.map(validView)
  if(out.some(x=>!x)||new Set(out.map(v=>v.id)).size!==out.length||new Set(out.map(v=>v.name)).size!==out.length)return null
  return out
}
export function attachBoards(orca){
  let saving=false
  async function read(){
    const raw=(await orca.storage.get(STORE))??{rev:0,views:[]}
    const views=cleanViews(raw.views)
    if(!views||!Number.isSafeInteger(raw.rev)||raw.rev<0)throw new Error('unreadable')
    return {rev:raw.rev,views}
  }
  orca.panels.handle('map.views',async()=>{
    try{return {ok:true,...await read()}}catch{return {ok:false,code:'storage'}}
  })
  orca.panels.handle('map.saveViews',async input=>{
    if(saving)return {ok:false,code:'busy'}
    saving=true
    try{
      const old=await read()
      if(input?.rev!==old.rev)return {ok:false,code:'stale',...old}
      const views=cleanViews(input.views)
      if(!views)return {ok:false,code:'invalid'}
      const next={views,rev:old.rev+1}
      await orca.storage.set(STORE,next)
      try{orca.panels.post('map.viewsChanged',{rev:next.rev})}catch{}
      return {ok:true,...next}
    }catch{return {ok:false,code:'storage'}}
    finally{saving=false}
  })
}
