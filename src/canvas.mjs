// Move locked drawings and their cards with one write, so a failed or interrupted
// save can never leave a moved frame and the old positions inside it.
import {createRequire} from 'node:module'
import {readLayout,changeLayout,LAYOUT_KEY,maxPoints} from './layout.mjs'
import {readDrawings,changeDrawing,DRAWING_KEY,scopes,shape,allowedCard,validGroups,references} from './drawings.mjs'
import {validId} from './organization.mjs'
const G=createRequire(import.meta.url)('../ui/drawing-group.js')
export const CANVAS_KEY='map-canvas.v2'
const invalid={code:'invalid'}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const pair=p=>p===null||Array.isArray(p)&&p.length===2&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e6)
const rounded=p=>p&&p.map(x=>Math.round(x*10)/10)
export function changeGroup(data,layout,input,snapshot){
  const {id,scope,rev,value,points}=input
  if(!scopes.includes(scope)||!validId(id)||!Array.isArray(points))return invalid
  if(rev!==data.rev)return {code:'stale',data,layout}
  const old=data.items.find(s=>s.id===id),next=value===null?null:shape(value)
  if(value!==null&&(!next||next.id!==id||next.kind!=='box')||old&&old.kind!=='box'||G.owner(data.items,id))return invalid
  const group=old?.lock||next?.lock
  if(!group||group.cards.length!==points.length)return invalid
  if(next?.lock&&layout.groups[scope].some(g=>g.members.some(id=>group.cards.includes(id))))return {code:'grouped'}
  const moving=!!(old?.lock&&next?.lock)
  const dx=moving?next.a.x-old.a.x:0,dy=moving?next.a.y-old.a.y:0
  if(moving&&!equal(G.translate(old,dx,dy),next))return invalid
  if(next?.frame&&!next.frame.cards.every(c=>allowedCard(snapshot,scope,c)))return {code:'missing'}
  const target={...layout[scope]}
  let edited=false
  for(const [i,row] of points.entries()){
    if(!row||row.id!==group.cards[i]||!pair(row.before)||!pair(row.after))return invalid
    const {id:card,before,after}=row
    if(!equal(target[card]||null,before))return {code:'stale',data,layout}
    if(next?.lock&&!after)return invalid
    if(!moving&&after&&before&&!equal(before,after))return invalid
    if(!next?.lock&&after&&!before)return invalid
    if(moving&&(!before||!equal(rounded([before[0]+dx,before[1]+dy]),after)))return invalid
    if(next?.lock&&!allowedCard(snapshot,scope,card))return {code:'missing'}
    if(equal(before,after))continue
    if(after&&!allowedCard(snapshot,scope,card))return {code:'missing'}
    edited=true
    if(after)target[card]=rounded(after)
    else delete target[card]
  }
  if(Object.keys(target).length>maxPoints)return {code:'limit'}
  const items=[]
  for(const item of data.items){
    if(item.id===id){if(next)items.push(next);continue}
    if(!moving||!group.marks.includes(item.id)){items.push(item);continue}
    const shifted=shape(G.translate(item,dx,dy))
    if(!shifted)return invalid
    items.push(shifted)
  }
  if(!old&&next)items.push(next)
  if(items.length>200||references(items)>2400)return {code:'limit'}
  if(!validGroups(items))return {code:'locked'}
  return {next:{rev:data.rev+1,items},moved:edited?{...layout,rev:layout.rev+1,[scope]:target}:null}
}

export function attachCanvas(orca,getSnapshot){
  let chain=Promise.resolve()
  const run=f=>(chain=chain.then(f,f))
  const storage=orca.storage
  // Keep 0.10.0 keys intact. A scope is imported on its first edit only.
  async function open(){
    const item=await storage.get(CANVAS_KEY)
    if(item==null)return {layout:readLayout(await storage.get(LAYOUT_KEY)),drawings:{}}
    if(!item.layout||!item.drawings||typeof item.drawings!=='object'||Array.isArray(item.drawings))throw Error('canvas_unavailable')
    const drawings={}
    for(const key of scopes)if(Object.hasOwn(item.drawings,key)){
      if(!item.drawings[key])throw Error('canvas_unavailable')
      drawings[key]=readDrawings(item.drawings[key])
    }
    return {layout:readLayout(item.layout),drawings}
  }
  async function mode(doc,scope){
    return doc.drawings[scope]||readDrawings(await storage.get(DRAWING_KEY+scope))
  }
  function handle(name,exec){
    orca.panels.handle('map.'+name,(input,ctx)=>run(async()=>{
      const panel=ctx?.panel
      const surface=panel?.surface==='panel'&&panel.contributionId==='map'?'panel':
        panel?.surface==='editor'&&panel.contributionId==='canvas'?'editor':null
      if(!surface||!input)return {ok:false,code:'invalid'}
      try{return await exec(input,surface,await open())}
      catch{return {ok:false,code:'storage'}}
    }))
  }
  function publishLayout(layout){
    if(getSnapshot())getSnapshot().layout=layout
    try{orca.panels.post('map.layoutChanged',layout)}catch{}
  }
  handle('layout',async(input,surface,doc)=>{
    const snapshot=getSnapshot()
    if(!snapshot)return {ok:false,code:'invalid'}
    const patch=changeLayout(doc.layout,snapshot,input,surface)
    if(!patch.next)return {ok:false,...patch}
    if(['move','reset','group','regroup','hideTalk'].includes(input.op)){
      const {scope}=input,{items}=await mode(doc,scope)
      if(input.op==='group'&&input.value?.members.some(id=>G.owner(items,id,'cards')))return {ok:false,code:'locked',layout:doc.layout}
      if(input.op==='regroup'){
        const ids=[...input.points.map(p=>p.id),...input.changes.flatMap(c=>c.value?.members||[])]
        if(ids.some(id=>G.owner(items,id,'cards')))return {ok:false,code:'locked',layout:doc.layout}
      }
      if((input.op==='move'||input.op==='hideTalk')&&G.owner(items,input.id,'cards'))return {ok:false,code:'locked',layout:doc.layout}
      if(input.op==='reset')for(const g of doc.layout.groups[scope])for(const id of g.members){
        if(doc.layout[scope][id])patch.next[scope][id]=doc.layout[scope][id]
      }
      if(input.op==='reset')for(const s of items)for(const id of s.lock?.cards||[]){
        if(doc.layout[scope][id])patch.next[scope][id]=doc.layout[scope][id]
      }
    }
    await storage.set(CANVAS_KEY,{...doc,layout:patch.next})
    publishLayout(patch.next)
    return {ok:true,layout:patch.next}
  })
  handle('drawings',async(input,surface,doc)=>{
    const {scope,op}=input
    if(!scopes.includes(scope))return {ok:false,code:'invalid'}
    const data=await mode(doc,scope)
    if(op==='read')return {ok:true,data,...(data.items.some(s=>s.lock?.cards.length)?{layout:doc.layout}:{})}
    const snapshot=getSnapshot()
    const visible=snapshot&&{...snapshot,layout:doc.layout}
    const patch=op==='group'?changeGroup(data,doc.layout,input,visible):changeDrawing(data,input,visible)
    if(!patch.next)return {ok:false,...patch}
    doc.drawings[scope]=patch.next
    if(patch.moved)doc.layout=patch.moved
    await storage.set(CANVAS_KEY,doc)
    if(patch.moved)publishLayout(doc.layout)
    try{orca.panels.post('map.drawingsChanged',{scope,rev:patch.next.rev})}catch{}
    return {ok:true,data:patch.next,...(op==='group'?{layout:doc.layout}:{})}
  })
  return ()=>run(async()=>{
    try{return (await open()).layout}catch{return {...readLayout(),unavailable:true}}
  })
}
