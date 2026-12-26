import { parseCreate, prepareCreate, createdId } from './create.mjs'
import { attachBoards } from './boards.mjs'
import { attachCanvas } from './canvas.mjs'
import { eligibleTalk } from './groups.mjs'
import { createWatch } from './watch.mjs'
import { readTurns, chooseUnread, enterUnread } from './unread.mjs'
import { attachReturn } from './return-map.mjs'
import { readFrequency } from './frequency.mjs'
import { readSchedules } from './schedules.mjs'
import { ORDER_KEY, readOrder, showOrder, changeOrder } from './project-order.mjs'
import { cli, navigate } from './cli.mjs'
import { collector } from './collect.mjs'
import { assemble } from './model.mjs'
import { ORG_KEY, readOrg, annotate, changeOrg, validId as valid } from './organization.mjs'

const STORE = 'chat-projects.v1'
const readAssignments = x => Object.fromEntries(Object.entries(x || {}).filter(([k,v])=>valid(k)&&valid(v)))

export function start(orca, run=cli, activity=run===cli?readFrequency:null, schedules=readSchedules) {
  attachBoards(orca)
  const watch=createWatch(orca)
  const read=collector(run)
  let last, pending, raw, assignments={}, assignmentsAvailable=true, writing=false, opening=false
  let org={}, orgAvailable=true, order=null
  const layout=attachCanvas(orca,()=>last?.snapshot)
  const home=attachReturn(orca,run,undefined,()=>writing||opening)
  let visited=[],masked=false,blocked=false
  const messages={empty:'没有已完成的未读对话',busy:'正在切换，请稍候',masked:'已暂停跳转，请先显示名称',
    blocked:'请先关闭地图弹窗',storage:'未能核实书签和未读状态',expired:'对话状态已变化，保留未读',
    unavailable:'未能定位对话，保留未读',unconfirmed:'未确认对话已打开，保留未读',changed:'已进入对话，未读状态待核实'}
  const failed=code=>({ok:false,code,message:messages[code]})
  const canJump=()=>!masked&&!blocked
  async function nextUnread(input,ctx){
    if(opening||writing||home.bringing)return failed('busy')
    if(!canJump())return failed(masked?'masked':'blocked')
    writing=opening=true
    let changed=false,entered=false,restorePanel
    try{
      // Ask a focused editor for its current scroll/zoom, even for a command
      // invoked outside the webview. The worker never accepts a target from it.
      if(!input?.position)try{orca.panels.post('map.beforeNext',{})}catch{}
      if(pending)await pending
      if(!raw)await refresh()
      if(!orgAvailable)return failed('storage')
      const data=await readTurns(run,raw,org)
      const s=data.model.snapshot
      const check=await watch.sync(s)
      if(!check.ok)return failed('storage')
      changed=last?.snapshot.desk?.rev!==check.view.rev
      if(!check.completed.length)return failed(check.view.unread.length?'expired':'empty')
      const target=chooseUnread(check.completed,data,visited)
      const allowed=()=>canJump()&&!ctx?.signal?.aborted
      if(!target)return failed('unavailable')
      if(!allowed())return failed('expired')
      if(input?.position)home.leave(input,ctx)
      restorePanel=home.prepareBot(input,ctx,target)
      const destination=await enterUnread(target,run,{host:orca.host,allowed})
      if(!destination||!allowed())return failed('unconfirmed')
      entered=true
      visited=visited.filter(k=>k!==target.spaceId).concat(target.spaceId).slice(-1200)
      if(destination==='workspace'){
        return {ok:true,code:'workspace',message:'已定位工作区，请手动选择对话。未读提醒已保留。'}
      }
      const ack=await watch.sync(s,{op:'readOne',rev:check.view.rev,id:target.id,spaceId:target.spaceId,at:target.at})
      if(!ack.ok||ack.completed.some(t=>t.id===target.id))return failed('changed')
      changed=true
      return {ok:true,remaining:ack.completed.length}
    }catch{return failed(entered?'changed':'unavailable')}
    finally{
      if(restorePanel)await restorePanel(entered)
      writing=opening=false
      if(changed){
        last=null
        try{orca.panels.post('map.changed',{})}catch{}
      }
    }
  }
  orca.commands?.register('nextUnread',async (_,ctx)=>{
    const result=await nextUnread(null,ctx)
    if(result.code!=='busy')return result.message
  })
  orca.panels.handle('map.nextUnread',(input,ctx)=>nextUnread(input,ctx))
  orca.panels.handle('map.showEditor',(_,ctx)=>masked?failed('masked'):home.showEditor(ctx))
  orca.panels.handle('map.shortcutState',(input,ctx)=>{
    masked=input?.masked===true
    blocked=input?.blocked===true
    if(!masked&&input?.position)home.leave(input,ctx)
    return {ok:true}
  })
  const assembleCurrent=()=>showOrder(annotate(assemble(raw,assignments),org,orgAvailable),order)
  async function withWatch(){
    const model=assembleCurrent()
    model.snapshot.desk=(await watch.sync(model.snapshot)).view
    model.snapshot.layout=await layout()
    return model
  }
  async function broadcast(){
    last=await withWatch()
    try{orca.panels.post('map.changed',{})}catch{ /* Refresh on focus still works. */ }
    return {ok:true,snapshot:last.snapshot}
  }
  async function refresh(){
    if (pending) return pending
    pending=(async()=>{
      const sample=await read()
      const [frequency,timers]=await Promise.all([activity?.(sample),schedules?.(sample,run)])
      sample.frequency=frequency
      sample.schedules=timers
      try {assignments=readAssignments(await orca.storage.get(STORE));assignmentsAvailable=true}
      catch {assignmentsAvailable=false;sample.warnings.push('无法读取手动归类')}
      try {org=readOrg(await orca.storage.get(ORG_KEY));orgAvailable=true}
      catch {orgAvailable=false}
      try {order=readOrder(await orca.storage.get(ORDER_KEY))}
      catch {order=null}
      raw=sample
      last=await withWatch()
      return last.snapshot
    })()
    try{return await pending}finally{pending=null}
  }
  orca.panels.handle('map.snapshot',async input=>{
    if(pending)return pending
    if(last && (writing || (!input?.force && Date.now()-last.snapshot.at<4000))) return last.snapshot
    return refresh()
  })
  orca.panels.handle('map.watch',async input=>{
    if(writing)return {ok:false,code:'busy'}
    if(!input||!Number.isSafeInteger(input.rev)||!['add','remove','read','readAll','readPinned'].includes(input.op))
      return {ok:false,code:'invalid'}
    writing=true
    try{
      if(pending)await pending
      if(!last)await refresh()
      const s=last.snapshot
      if(!s.desk?.available||!orgAvailable)return {ok:false,code:'storage'}
      const reply=await watch.sync(s,input)
      if(!reply.ok)return {ok:false,code:reply.code}
      last.snapshot={...s,desk:reply.view}
      try{orca.panels.post('map.changed',{})}catch{}
      return {ok:true,snapshot:last.snapshot}
    }catch{return {ok:false,code:'storage'}}
    finally{writing=false}
  })
  orca.panels.handle('map.createWorkspace',async (input,ctx)=>{
    const options=parseCreate(input)
    if(!options)return {ok:false,code:'invalid'}
    if(writing||opening)return {ok:false,code:'busy'}
    writing=true
    opening=true
    let attempted=false,created=false,notified=false
    function notify(){
      notified=true
      try{orca.panels.post('map.changed',{})}catch{}
    }
    try{
      if(pending)await pending
      if(!last)await refresh()
      const target=last.createTargets.get(options.targetId)
      if(!target)return {ok:false,code:'expired'}
      const plan=await prepareCreate(run,target,options)
      if(!plan?.args)return {ok:false,code:plan?.code||'expired'}
      attempted=true
      const result=await run(plan.args)
      if(!result||result.created===false)return {ok:false,code:'uncertain'}
      created=true
      await refresh()
      const id=createdId(result,plan.before,target,options.name,raw,last)
      if(!id)return {ok:false,code:'unlocated',snapshot:last.snapshot}
      let pinned=false,opened=false
      if(options.pin&&last.snapshot.desk.available&&orgAvailable){
        const pin=await watch.sync(last.snapshot,{op:input.position?.compact===true?'add':'ensure',id,rev:last.snapshot.desk.rev})
        if(pin.ok){last.snapshot={...last.snapshot,desk:pin.view};pinned=true}
      }
      notify()
      if(options.open){
        home.leave(input,ctx)
        try{opened=(await navigate(last.routes.get(id),orca.host,run)).ok}catch{}
      }
      return {ok:true,id,pinned,opened,snapshot:last.snapshot}
    }catch{
      // A lost CLI reply may still have created the checkout. Never retry a write.
      return {ok:false,code:created?'unlocated':attempted?'uncertain':'expired'}
    }finally{
      writing=false
      opening=false
      if(attempted&&!notified)notify()
    }
  })
  orca.panels.handle('map.open',async (input,ctx)=>{
    if(opening || !valid(input?.id)) return {ok:false,code:'invalid'}
    opening=true
    let restorePanel,result
    try {
      if(!last)await refresh()
      const route=last?.routes.get(input.id)
      // A workspace card cannot silently turn into a chat/terminal action on refresh.
      if(input.workspaceOnly&&route?.kind!=='workspace')return {ok:false,code:'expired'}
      if(input.talkOnly){
        const row=last?.snapshot.rows.find(r=>r.id===input.id)
        const map=last?.snapshot.layout
        const shown=row&&Object.entries(map?.groups||{}).some(([scope,list])=>
          eligibleTalk(row,scope)&&(map[scope]?.[input.id]||list.some(g=>g.members.includes(input.id))))
        if(!shown||!route||row.action!==route.kind)return {ok:false,code:'expired'}
      }
      if(route)home.leave(input,ctx)
      restorePanel=home.prepareBot(input,ctx,route)
      result=await navigate(route,orca.host,run)
      return result
    }
    catch{return {ok:false,code:'failed'}}
    finally{
      if(restorePanel)await restorePanel(result?.ok&&result.code==='chat')
      opening=false
    }
  })
  orca.panels.handle('map.reorder',async input=>{
    if(writing)return {ok:false,code:'busy'}
    writing=true
    try{
      if(pending)await pending
      if(!last)await refresh()
      if(!order||!orgAvailable)return {ok:false,code:'storage'}
      const current=readOrder(await orca.storage.get(ORDER_KEY))
      const patch=changeOrder(current,last.snapshot,input)
      if(!patch.next)return {ok:false,code:patch.code}
      await orca.storage.set(ORDER_KEY,patch.next)
      order=patch.next
      return await broadcast()
    }catch{return {ok:false,code:'storage'}}
    finally{writing=false}
  })
  orca.panels.handle('map.assign',async input=>{
    const {id, project}=input || {}
    if (writing || !assignmentsAvailable || !valid(id) || (project!=='' && !valid(project))) return {ok:false}
    writing=true
    try {
      if(pending) await pending
      if(!last)await refresh()
      if(!assignmentsAvailable || !last || !last.snapshot.rows.some(x=>x.id===id && x.kind==='chat')) return {ok:false}
      if(project && !last.snapshot.projects.some(p=>p.id===project)) return {ok:false}
      const next={...assignments}
      if(project) next[id]=project
      else delete next[id]
      await orca.storage.set(STORE,next)
      assignments=next
      return await broadcast()
    } catch{return {ok:false}}
    finally{writing=false}
  })
  orca.panels.handle('map.organize',async input=>{
    if(writing)return {ok:false,code:'busy'}
    writing=true
    try{
      if(pending)await pending
      if(!last)await refresh()
      if(!orgAvailable)return {ok:false,code:'storage'}
      const current=readOrg(await orca.storage.get(ORG_KEY))
      const patch=changeOrg(current,last.snapshot,input)
      if(!patch.next)return {ok:false,code:patch.code}
      await orca.storage.set(ORG_KEY,patch.next)
      org=patch.next
      return await broadcast()
    }catch{return {ok:false,code:'storage'}}
    finally{writing=false}
  })
}

export default function activate(orca){ start(orca) }
