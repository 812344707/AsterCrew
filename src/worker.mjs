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
import { collector, liveInventory, sameMembership } from './collect.mjs'
import { windowFocus } from './window-focus.mjs'
import { assemble } from './model.mjs'
import { ORG_KEY, readOrg, annotate, changeOrg, validId as valid } from './organization.mjs'

const STORE = 'chat-projects.v1'
const readAssignments = x => Object.fromEntries(Object.entries(x || {}).filter(([k,v])=>valid(k)&&valid(v)))

export function start(orca, run=cli, activity=run===cli?readFrequency:null, schedules=readSchedules, options={}) {
  attachBoards(orca)
  const watch=createWatch(orca)
  const read=collector(run)
  let last, pending, raw, assignments={}, assignmentsAvailable=true, writing=false, opening=false
  let org={}, orgAvailable=true, order=null
  const layout=attachCanvas(orca,()=>last?.snapshot)
  const home=attachReturn(orca,run,undefined,()=>writing||opening)
  let visited=[],navigation,turnRevision=0
  const guards=new Map(),focusedEditors=new Set()
  const caller=ctx=>ctx?.panel&&JSON.stringify([ctx.panel.surface,ctx.panel.contributionId,ctx.panel.id])
  function guard(ctx){
    const key=caller(ctx)
    if([...guards.values()].includes('masked'))return 'masked'
    if(key?guards.has(key):guards.size)return 'blocked'
  }
  const messages={empty:'没有已完成的未读对话',busy:'正在切换，请稍候',masked:'已暂停跳转，请先显示名称',
    blocked:'请先关闭地图弹窗',storage:'未能核实书签和未读状态',expired:'对话状态已变化，保留未读',
    partial:'部分 Bot 对话暂时无法核实，已保留记录，请刷新后重试',
    focus:'请先点一下要处理对话的 Orca 窗口，再按 ⌥F2。未读已保留',
    unavailable:'未能定位对话，保留未读',unconfirmed:'未确认工作区或对话已打开，保留未读',changed:'已进入对话，未读状态待核实'}
  const failed=code=>({ok:false,code,message:messages[code]})
  async function nextUnread(input,ctx){
    if(opening||writing||home.bringing)return failed('busy')
    const origin=input?.position?ctx:null
    const canJump=()=>!guard(origin)
    if(!canJump())return failed(guard(origin))
    writing=opening=true
    let changed=false,entered=false,restorePanel,unlock,liveModel
    try{
      // Ask a focused editor for its current scroll/zoom, even for a command
      // invoked outside the webview. The worker never accepts a target from it.
      if(!input?.position)try{orca.panels.post('map.beforeNext',{})}catch{}
      if(!raw)await refresh()
      if(!orgAvailable)return failed('storage')
      // Expedite a hot shortcut even during a slow full scan. Collectors may
      // finish reading in parallel, but can't publish over this acknowledgement.
      navigation=new Promise(resolve=>{unlock=resolve})
      const data=await readTurns(run,raw,org,assembleCurrent)
      turnRevision++
      const s=data.model.snapshot
      const check=await watch.sync(s)
      if(!check.ok)return failed('storage')
      // Keep a usable snapshot for canvas edits even when the map is open
      // in a second window and a jump just changed the read cursor.
      liveModel=data.model
      liveModel.snapshot.desk=check.view
      changed=last?.snapshot.desk?.rev!==check.view.rev
      if(!check.completed.length)return failed(raw.botsIncomplete?'partial':check.view.unread.length?'expired':'empty')
      const mapKey=home.mapKey
      data.focus=await windowFocus(data.inv,orca.host,mapKey)
      if(data.focus.ambiguous)return failed('focus')
      // Do not replace an independent editor window with a chat. The
      // public API cannot direct a jump into a different desktop window.
      if(data.focus.others?.length&&(origin?.panel?.surface==='editor'||focusedEditors.size)&&
        (!data.focus.map||data.focus.current===data.focus.map))return failed('focus')
      const target=chooseUnread(check.completed,data,visited)
      const allowed=()=>canJump()&&!ctx?.signal?.aborted
      if(!target)return failed(data.focus.others?.length?'focus':raw.botsIncomplete?'partial':'unavailable')
      if(!allowed())return failed('expired')
      if(input?.position)home.leave(input,ctx)
      restorePanel=home.prepareBot(input,ctx,target)
      const destination=await enterUnread(target,run,{host:orca.host,allowed,mapKey,initial:data.focus})
      if(!destination||!allowed())return failed('unconfirmed')
      entered=true
      visited=visited.filter(k=>k!==target.spaceId).concat(target.spaceId).slice(-1200)
      if(destination==='workspace'){
        return {ok:true,code:'workspace',message:'已定位工作区，请手动选择对话。未读提醒已保留。'}
      }
      const ack=await watch.sync(s,{op:'readOne',rev:check.view.rev,id:target.id,spaceId:target.spaceId,at:target.at})
      if(!ack.ok||ack.completed.some(t=>t.id===target.id))return failed('changed')
      liveModel.snapshot.desk=ack.view
      changed=true
      return {ok:true,remaining:ack.completed.length}
    }catch{return failed(entered?'changed':'unavailable')}
    finally{
      if(changed&&liveModel&&last){
        liveModel.snapshot.layout=last.snapshot.layout
        last=liveModel
        readAt=-Infinity
      }
      if(unlock){navigation=null;unlock()}
      if(restorePanel)await restorePanel(entered)
      writing=opening=false
      if(changed){
        try{orca.panels.post('map.changed',{})}catch{}
      }
    }
  }
  orca.commands?.register('nextUnread',async (_,ctx)=>{
    const result=await nextUnread(null,ctx)
    if(result.code!=='busy')return result.message
  })
  orca.panels.handle('map.nextUnread',(input,ctx)=>nextUnread(input,ctx))
  orca.panels.handle('map.showEditor',(_,ctx)=>guard(ctx)==='masked'?failed('masked'):home.showEditor(ctx))
  orca.panels.handle('map.shortcutState',(input,ctx)=>{
    const key=caller(ctx)
    if(!key)return {ok:false,code:'invalid'}
    if(ctx.panel.surface==='editor'&&input?.focused===true&&!input.closed)focusedEditors.add(key)
    else focusedEditors.delete(key)
    const reason=input?.masked===true?'masked':input?.blocked===true?'blocked':null
    if(reason&&!input?.closed)guards.set(key,reason)
    else guards.delete(key)
    if(!guard(ctx)&&!input?.closed&&input?.position)home.leave(input,ctx)
    return {ok:true}
  })
  const assembleCurrent=(sample=raw)=>showOrder(annotate(assemble(sample,assignments),org,orgAvailable),order)
  async function withWatch(sample){
    const model=assembleCurrent(sample)
    model.snapshot.desk=(await watch.sync(model.snapshot)).view
    model.snapshot.layout=await layout()
    return model
  }
  async function broadcast(){
    last=await withWatch()
    try{orca.panels.post('map.changed',{})}catch{ /* Refresh on focus still works. */ }
    return {ok:true,snapshot:last.snapshot}
  }
  // These clocks are checked on demand. No background polling. The manual
  // refresh action always bypasses all three budgets.
  let fullAt=0,frequencyAt=0,schedulesAt=0,readAt=0,pendingFull=false
  const now=options.now||Date.now
  async function refresh(force=true){
    if(pending){
      if(!force||pendingFull)return pending
      await pending.catch(()=>{})
      return refresh(true)
    }
    pendingFull=force||!raw
    pending=(async()=>{
      let generation=turnRevision
      const previous=raw
      let sample,changed=false
      const ttl=previous?.botsIncomplete?8000:60000
      if(!force&&previous&&!previous.spacesTruncated&&now()-fullAt<ttl&&now()>=fullAt){
        try{
          const {spaces,agents}=await liveInventory(run)
          if(sameMembership(previous,{spaces,agents}))
            sample={...previous,spaces,agents,warnings:previous.warnings.slice()}
        }catch{} // If a source went away, take the full partial-data path.
      }
      const full=!sample
      if(full){
        sample=await read()
        changed=!sameMembership(previous,sample)||previous?.botsIncomplete||
          JSON.stringify(previous?.bots.map(b=>[b.id,b.chats.map(c=>c.session)]))!==
          JSON.stringify(sample.bots.map(b=>[b.id,b.chats.map(c=>c.session)]))
      }
      const count=force||changed||now()-frequencyAt>=30000
      const timers=force||changed||now()-schedulesAt>=180000
      const [frequency,schedule]=await Promise.all([
        count?activity?.(sample):previous?.frequency,timers?schedules?.(sample,run):previous?.schedules])
      sample.frequency=frequency
      sample.schedules=schedule
      const [saved,settings,sortOrder]=await Promise.allSettled([
        Promise.resolve().then(()=>orca.storage.get(STORE)).then(readAssignments),
        Promise.resolve().then(()=>orca.storage.get(ORG_KEY)).then(readOrg),
        Promise.resolve().then(()=>orca.storage.get(ORDER_KEY)).then(readOrder)
      ])
      assignmentsAvailable=saved.status==='fulfilled'
      if(assignmentsAvailable)assignments=saved.value
      else if(!sample.warnings.includes('无法读取手动归类'))sample.warnings.push('无法读取手动归类')
      orgAvailable=settings.status==='fulfilled'
      if(orgAvailable)org=settings.value
      order=sortOrder.status==='fulfilled'?sortOrder.value:null
      // Retest after asynchronous storage reads too. A shortcut can finish
      // while either the CLI inventory or the canvas state is being read.
      let model
      do{
        while(navigation||generation!==turnRevision){
          if(navigation){await navigation;continue}
          generation=turnRevision
          const {spaces,agents}=await liveInventory(run)
          if(!sameMembership(sample,{spaces,agents})){
            const warning='工作区清单有变化，请刷新核对'
            if(!sample.warnings.includes(warning))sample.warnings.push(warning)
            sample.botsIncomplete=true
          }
          Object.assign(sample,{spaces,agents})
        }
        model=await withWatch(sample)
      }while(navigation||generation!==turnRevision)
      raw=sample
      last=model
      readAt=now()
      if(full)fullAt=now()
      if(count)frequencyAt=now()
      if(timers)schedulesAt=now()
      return last.snapshot
    })()
    try{return await pending}finally{pending=null;pendingFull=false}
  }
  orca.panels.handle('map.snapshot',async input=>{
    if(pending)return refresh(!!input?.force)
    if(last && (writing || (!input?.force && now()>=readAt&&now()-readAt<(input?.activity?650:4000))))return last.snapshot
    return refresh(!!input?.force)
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
