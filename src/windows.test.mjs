// Offline replay. All identifiers, workspaces, conversations and events in this file are invented.
// No network, real CLI, real filesystem writes, or user storage. Run with Node.js.
import assert from 'node:assert/strict'
import {start} from './worker.mjs'
import {keyOf} from './model.mjs'
import {WATCH_KEY} from './watch.mjs'
import {test} from 'node:test'
import {attachReturn,HOME_KEY} from './return-map.mjs'
import {entryKey,windowFocus} from './window-focus.mjs'
import {listing} from './fixtures.mjs'
import {CANVAS_KEY} from './canvas.mjs'
const context=(surface,contributionId,id)=>({panel:{surface,contributionId,id}})
const large=context('editor','canvas','demo-large')
const small=context('panel','map','demo-small')
const copy=v=>structuredClone(v)
function makeWorld({dual=false,botCount=1,secondChat=false}={}){
 const work=(id,active=false)=>({hostId:'local',displayName:'样板 '+id,worktreeId:id,worktreeInstanceId:'instance-'+id,path:'/demo/nonexistent/'+id,repo:'演示',repoId:'demo',isActive:active,workspaceKind:'git',agents:[],branch:'main',defaultBranch:true})
 const main=work('editorRoot',dual),active=work('active',true),target=work('next')
 const b={id:'demo-bot',name:'样板助手',agent:'Demo'}
 const home={...work('home'),botHome:true,bot:b.name,botOwner:{botId:b.id}}
 const bots=[b,...Array.from({length:botCount-1},(_,i)=>({id:'example'+i,name:'样板助手'+i,agent:'Demo'}))]
 const worktrees=[main,active,target,home]
 const entry=(w,n)=>{
  const m={paneKey:'pane-'+n,orcaSessionId:'orca_session_id:task-'+n,state:'working',stateStartedAt:10}
  w.agents.push(m)
  return m
 }
 const tasks=[entry(target,0),entry(active,1),entry(home,2)]
 if(secondChat)tasks.push(entry(home,3))
 const visits=[],requests=[],notes=[],marks=[],db=new Map(),flags={},h={}
 const setActive=w=>{for(const e of worktrees)e.isActive=e===w||(dual&&e===main)}
 const stats=()=>Object.values(db.get(WATCH_KEY)?.turns||{}).filter(row=>row.unread).length
 const run=async args=>{
  const key=args.slice(0,2).join(' ')
  requests.push(key)
  if(flags.pause===key)await flags.gate
  switch(key){
   case 'worktree ps':return {worktrees:copy(worktrees)}
   case 'agent list':return {agents:worktrees.flatMap(w=>w.agents.map(a=>({hostId:'local',kind:'chat',worktreeId:w.worktreeId,title:'虚构会话',agent:'Demo',...copy(a)})))}
   case 'bot list':return {bots:copy(bots)}
   case 'bot chats':{
    if(args[2]==='open'){
     setActive(home)
     visits.push('bot')
     return {opened:true,focused:true,bot:b.name,chatId:args[3]}
    }
    if(flags.chatsUnavailable)throw Error('offline')
    const first=args.at(-1)===b.name
    const chats=home.agents.map((t,i)=>({id:'chat:'+t.orcaSessionId,home:!i,title:'样板会话 '+i}))
    return {bot:args.at(-1),truncated:flags.partial,chats:first?chats.slice(0,flags.partial?1:chats.length):[]}
   }
   case 'bot item':return {items:[]}
   case 'orchestration worker-list':return {workers:[]}
   case 'automations list':return {automations:[]}
   case 'plugin list':return listing()
   case 'plugin open':{
    assert.deepEqual(args,['plugin','open','812344707.astercrew','--panel','map'])
    visits.push('panel')
    return {pluginKey:args[2],panelId:'map'}
   }
   default:throw Error('unsupported mock')
  }
 }
 const host={
  log:k=>notes.push(k),commands:{register:(k,f)=>h[k]=f},
  storage:{get:async k=>{
   if(k===CANVAS_KEY)await flags.onLayoutRead?.()
   return copy(db.get(k))
  },set:async(k,v)=>{db.set(k,copy(v))}},
  panels:{handle:(k,f)=>h[k]=f,post:()=>{}},
  host:{call:async (k,v)=>{
   if(k==='workspace.readContext'){
    if(flags.noContext)return null
    const current=worktrees.find(w=>w.isActive&&w!==main)
    return {workspaceId:flags.focus||'worktree:'+current.worktreeId}
   }
   if(k==='workspace.list')return {workspaces:worktrees.map(w=>({hostId:'local',id:'worktree:'+w.worktreeId,kind:'worktree',path:w.path}))}
   if(k==='workspace.open'){
    const w=worktrees.find(x=>'worktree:'+x.worktreeId===v.workspaceId)
    if(!w)throw Error('invalid workspace')
    setActive(w)
    flags.onSwitch?.()
    visits.push('workspace')
    return {opened:true}
   }
   if(k==='statusBar.update'){marks.push(v.text);return}
   throw Error('unsupported host')
  }}
 }
 let tick=Date.now(),frequencies=0
 start(host,run,()=>{frequencies++;return null},undefined,{now:()=>tick})
 const event=async(ms=1100)=>{
  tick+=ms
  return h['map.snapshot']({activity:true},small)
 }
 const refresh=()=>h['map.snapshot']({force:true},large)
 const watch=(id,rev,op='add')=>h['map.watch']({op,id,rev},small)
 const targetId=keyOf('space',target.worktreeId,target.worktreeInstanceId)
 const botId=keyOf('bot',b.id)
 const pin=async id=>{
  const s=await refresh()
  const result=await watch(id,s.desk.rev)
  assert(result.ok)
  return result
 }
 const finish=n=>{
  const t=db.get(WATCH_KEY).pins.at(-1).since+100+n
  Object.assign(tasks[n],{state:'done',stateStartedAt:t,mainAgent:{outcome:'success',state:'done',stateStartedAt:t}})
 }
 const read=(ctx=small)=>h['map.nextUnread']({position:{tab:'desk'}},ctx)
 const command=()=>h.nextUnread(null,{})
 const status=(ctx,masked=false,blocked=false)=>h['map.shortcutState']({masked,blocked},ctx)
 const registration=()=>h['map.entry']({},large)
 const openBot=()=>h['map.open']({id:keyOf('chat',b.id,'task-2'),position:{tab:'desk',compact:true}},small)
 return {event,frequencies:()=>frequencies,refresh,pin,watch,finish,read,command,status,registration,openBot,targetId,botId,worktrees,visits,stats,requests,flags,notes,marks,h,db,tasks}
}

test('two active windows: leave the map in place and acknowledge only an explicitly confirmed Bot conversation',async()=>{
 for(const i of [0,1,2]){
  const w=makeWorld({dual:true})
  await w.pin([w.targetId,keyOf('space','active','instance-active'),w.botId][i])
  w.finish(i)
  const message=await w.command()
  if(i===2)assert.equal(message,undefined)
  else assert.match(message,/工作区.*手动选择对话.*保留/)
  assert.deepEqual(w.visits,[i===2?'bot':'workspace'])
  assert.equal(w.worktrees[0].isActive,true)
  assert.equal(w.stats(),i===2?0:1)
  if(i===2)assert.equal(await w.command(),'没有已完成的未读对话')
 }
})
test('two active windows: sidebar restoration only follows a confirmed Bot focus',async()=>{
 const w=makeWorld({dual:true})
 await w.refresh()
 assert.equal((await w.openBot()).code,'chat')
 assert.deepEqual(w.visits,['bot','panel'])
 assert.equal((await w.h['map.entry']({},small)).resume.tab,'desk')
})
test('unknown, switched or duplicate focused identities cannot consume or select a turn',async()=>{
 for(const issue of ['not-listed','inactive','foreign','duplicate','no-context','archived','shared-path']){
  const w=makeWorld({dual:true})
  await w.pin(w.targetId)
  w.finish(0)
  if(issue==='not-listed')w.flags.focus='absent'
  if(issue==='inactive')w.flags.focus='next'
  if(issue==='foreign')w.worktrees[0].hostId='remote'
  if(issue==='duplicate')w.worktrees.push({...w.worktrees[0]})
  if(issue==='archived')w.worktrees[0].isArchived=true
  if(issue==='shared-path')w.worktrees[0].path=w.worktrees[1].path
  if(issue==='no-context')w.flags.noContext=true
  assert.equal((await w.read()).code,'focus',issue)
  assert.deepEqual(w.visits,[])
  assert.equal(w.stats(),1)
 }
})
test('dual focus needs an exact editor entry and keeps the companion window stable across selection',async()=>{
 const w=makeWorld({dual:true})
 const [editor,chat]=w.worktrees
 const inv={worktrees:w.worktrees}
 const known=entryKey(editor)
 assert.equal((await windowFocus(inv,undefined,known)).ambiguous,true)
 assert.equal((await windowFocus(inv,undefined,known,{confirm:true})).current,chat)
 assert.equal((await windowFocus(inv,undefined,'unknown')).ambiguous,true)
 assert.equal((await windowFocus(inv,{call:async()=>({workspaceId:'wrong'})},known)).ambiguous,true)
 const handlers={},storage=new Map()
 const attach=locate=>attachReturn({
  storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v)},
  panels:{handle:(k,v)=>handlers[k]=v}
 },async()=>inv,locate)
 const register=()=>handlers['map.entry']({path:'untrusted'},large)
 attach(async()=>true)
 assert.equal((await register()).ok,false)
 const home=attach(async p=>p===editor.path)
 assert.equal((await register()).ok,true)
 assert.equal(home.mapKey,known)
 assert.equal(storage.get(HOME_KEY),known)
 attach(async p=>p===editor.path)
 assert.equal((await register()).ok,true)
 editor.worktreeInstanceId='replaced'
 assert.equal((await register()).ok,false)
 assert.equal(storage.get(HOME_KEY),known)
})
test('two windows: changes to the other active instance invalidate confirmation and keep the unread reminder',async()=>{
 const w=makeWorld({dual:true})
 await w.pin(w.targetId)
 w.finish(0)
 w.flags.onSwitch=()=>{w.worktrees[0].worktreeInstanceId='replaced'}
 assert.equal((await w.read()).code,'unconfirmed')
 assert.deepEqual(w.visits,['workspace'])
 assert.equal(w.stats(),1)
})
test('mask and dialog ownership survive another window reporting focus; close releases only its own guard',async()=>{
 const w=makeWorld()
 await w.pin(w.targetId);w.finish(0)
 await w.status(large,true)
 await w.status(small)
 assert.match(await w.command(),/显示名称/)
 assert.equal((await w.read(small)).code,'masked')
 await w.status(small,false,true)
 await w.h['map.shortcutState']({closed:true},large)
 assert.match(await w.command(),/关闭地图弹窗/)
 assert.equal((await w.read(small)).code,'blocked')
 await w.status(large)
 assert.match(await w.command(),/关闭地图弹窗/)
 assert.deepEqual(w.visits,[])
 await w.h['map.shortcutState']({closed:true},small)
 assert.match(await w.command(),/手动选择对话/)
 assert.deepEqual(w.visits,['workspace'])
 assert.equal(w.stats(),1)
})
test('a temporary missing Bot inventory during F2 preserves read timestamps for both read and unread turns',async()=>{
 for(const ack of [false,true]){
  const w=makeWorld()
  await w.pin(w.botId);w.finish(2)
  const s=await w.refresh()
  if(ack)assert.ok((await w.watch(w.botId,s.desk.rev,'read')).ok)
  const turns=copy(w.db.get(WATCH_KEY).turns)
  w.flags.chatsUnavailable=true
  assert.ok((await w.refresh()).warnings.length)
  assert.equal((await w.read()).code,'partial')
  assert.deepEqual(w.db.get(WATCH_KEY).turns,turns)
  w.flags.chatsUnavailable=false
  const restored=await w.refresh()
  assert.equal(restored.desk.unread.length,ack?0:1)
  assert.deepEqual(w.visits,[])
  w.tasks[2].mainAgent.stateStartedAt++
  assert.equal((await w.refresh()).desk.unread.length,1)
 }
})
test('29 Bots: stable activity reads only worktrees and agents, clocks and explicit refresh remain independent',async()=>{
 const w=makeWorld({botCount:29})
 await w.pin(w.targetId)
 assert.equal(w.requests.length,63)
 w.finish(0)
 w.requests.length=0
 const quick=await w.event()
 assert.deepEqual(quick.desk.unread,[w.targetId])
 assert.deepEqual(w.requests.sort(),['agent list','worktree ps'])
 assert.equal(w.frequencies(),1)
 w.requests.length=0
 await w.event(31000)
 assert.equal(w.frequencies(),2)
 assert.equal(w.requests.length,2)
 w.requests.length=0
 await w.event(31000)
 assert.equal(w.requests.length,62)
 assert.ok(!w.requests.includes('automations list'))
 w.requests.length=0
 await w.refresh()
 assert.equal(w.requests.length,63)
 w.requests.length=0
 w.tasks[2].paneKey='new-pane'
 await w.event()
 assert.equal(w.requests.filter(k=>k==='bot chats').length,29)
})
test('a slow full inventory cannot delay a hot command or restore an old reminder',async()=>{
 const w=makeWorld({botCount:4})
 await w.pin(w.botId)
 let release
 w.flags.pause='bot item'
 w.flags.gate=new Promise(r=>{release=r})
 const pending=w.refresh()
 await new Promise(r=>setImmediate(r))
 w.finish(2)
 let timer
 try{
  const stalled=new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('command waited for Bot catalog')),1500)})
  assert.equal(await Promise.race([w.command(),stalled]),undefined)
  assert.equal(w.stats(),0)
 }finally{clearTimeout(timer);release()}
 const after=await pending
 assert.equal(after.desk.unread.length,0)
 assert.equal(after.rows.find(r=>r.bot===w.botId).turn.phase,'done')
 assert.deepEqual(w.visits,['bot'])
})
test('exact focused ids and opaque workspace ids resolve only through an unambiguous local host list',async()=>{
 const {worktrees}=makeWorld({dual:true})
 const inv={worktrees},[editor,chat]=worktrees
 chat.identity={key:'opaque-key'}
 const row={id:'opaque-id',path:chat.path,kind:'worktree',hostId:'local'}
 const focus=async(id,rows,truncated=false)=>windowFocus(inv,{call:async k=>k==='workspace.readContext'?
  {workspaceId:id}:{workspaces:rows,truncated}},entryKey(editor))
 assert.equal((await focus('opaque-key')).current,chat)
 assert.equal((await focus(row.id,[row])).current,chat)
 for(const rows of [[],[row,row],[row,{...row,id:'else'}],[{...row,kind:'folder'}],[{...row,hostId:'ssh:remote'}]]){
  assert.equal((await focus(row.id,rows)).ambiguous,true)
 }
 assert.equal((await focus(row.id,[row],true)).ambiguous,true)
 assert.equal((await focus(null,[row])).ambiguous,true)
 editor.isActive=false
 assert.equal((await windowFocus(inv,null,entryKey(editor))).current,chat)
})
test('guard the foreground editor when a public workspace open cannot be addressed to the other window',async()=>{
 const w=makeWorld({dual:true})
 await w.pin(w.targetId)
 w.finish(0)
 await w.h['map.shortcutState']({focused:true},large)
 assert.match(await w.command(),/Orca 窗口/)
 assert.deepEqual(w.visits,[])
 assert.equal(w.stats(),1)
 await w.h['map.shortcutState']({focused:false},large)
 assert.match(await w.command(),/手动选择对话/)
 assert.deepEqual(w.visits,['workspace'])
 assert.equal(w.stats(),1)
})
test('a modal pauses its caller and the native command, without suppressing an explicit click in a different panel',async()=>{
 const w=makeWorld()
 await w.pin(w.botId);w.finish(2)
 const second=context('panel','map','demo-other')
 await w.status(small,false,true)
 await w.status(second)
 assert.match(await w.command(),/关闭地图弹窗/)
 assert.equal((await w.read(small)).code,'blocked')
 assert.equal((await w.read(second)).ok,true)
 assert.equal(w.stats(),0)
})
test('repeated partial Bot reads preserve separate read and unread cursors until both sessions return',async()=>{
 const w=makeWorld({secondChat:true})
 await w.pin(w.botId);w.finish(2);w.finish(3)
 assert.equal((await w.read()).remaining,1)
 const before=copy(w.db.get(WATCH_KEY).turns)
 assert.equal(Object.keys(before).length,2)
 w.flags.partial=true
 assert.ok((await w.refresh()).warnings.length)
 for(let i=0;i<3;i++){
  assert.equal((await w.read()).code,'partial')
  assert.deepEqual(w.db.get(WATCH_KEY).turns,before)
 }
 w.flags.partial=false
 w.requests.length=0
 await w.event(1200)
 assert.equal(w.requests.length,2)
 const s=await w.event(8100)
 assert.equal(s.desk.unreadRows.length,1)
 assert.equal(w.stats(),1)
 assert.deepEqual(w.visits,['bot','panel'])
})
test('concurrent manual refreshes queued behind a live read perform exactly one full collection',async()=>{
 const w=makeWorld({botCount:29})
 await w.refresh()
 let release
 w.requests.length=0
 w.flags.pause='agent list'
 w.flags.gate=new Promise(r=>{release=r})
 const fast=w.event(),a=w.refresh(),b=w.refresh()
 await new Promise(r=>setImmediate(r))
 assert.equal(w.requests.length,2)
 release()
 const [,first,second]=await Promise.all([fast,a,b])
 assert.equal(first,second)
 assert.equal(w.requests.length,65)
 assert.equal(w.requests.filter(c=>c==='bot chats').length,29)
})
test('late storage reads cannot republish an old state and a second window can edit the canvas immediately after F2',async()=>{
 const w=makeWorld({dual:true})
 await w.pin(w.botId)
 let release,seen
 const entered=new Promise(r=>{seen=r}),gate=new Promise(r=>{release=r})
 w.flags.onLayoutRead=()=>{seen();return gate}
 const pending=w.refresh()
 await entered
 w.finish(2)
 try{assert.equal(await w.command(),undefined)}finally{release()}
 const s=await pending
 assert.deepEqual(s.desk.unread,[])
 assert.equal(s.rows.find(r=>r.bot===w.botId).turn.phase,'done')
 w.tasks[2].mainAgent.stateStartedAt++
 assert.equal(await w.command(),undefined)
 const update=await w.h['map.layout']({op:'scope',scope:'projects',rev:s.layout.rev},large)
 assert.equal(update.ok,true)
 assert.equal(update.layout.scope.editor,'projects')
 assert.equal(w.stats(),0)
})
