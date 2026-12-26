import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { start } from './worker.mjs'
import { keyOf } from './model.mjs'
import { WATCH_KEY, reconcile } from './watch.mjs'
import { readTurns, targetFor, chooseUnread, enterUnread } from './unread.mjs'

const require=createRequire(import.meta.url)
const B=require('../ui/board-data.js'),T=require('../ui/tree-data.js'),G=require('../ui/group.js')
const src=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const clone=x=>structuredClone(x)
const idFor=(w,n)=>keyOf('agent',w,'session-'+n,'pane-'+n)
const ctx={panel:{surface:'editor',contributionId:'canvas',id:'editor-1'}}
async function fixture(){
  const handlers={},store=new Map(),opened=[],calls=[],posts=[]
  const spaces=['A','B','C','D'].map((name,i)=>({
    hostId:'local',displayName:'工作区 '+name,worktreeId:name,worktreeInstanceId:'instance-'+name,path:'/test/only/'+name,
    repo:i===3?'其他项目':'示例项目',repoId:i===3?'repo-second':'repo-first',isActive:i===3,
    workspaceKind:'git',agents:[],branch:'main',defaultBranch:true
  }))
  const entries=[]
  for(const [i,w] of spaces.entries()){
    for(const n of [[1,4],[2,5],[3],[6]][i]){
      const a={paneKey:'pane-'+n,orcaSessionId:'orca_session_id:session-'+n,state:'working',stateStartedAt:10}
      entries[n]=a;w.agents.push(a)
    }
  }
  const flags={active:{},truncated:false}
  const run=async args=>{
    const cmd=args.slice(0,2).join(' ');calls.push(cmd)
    if(cmd==='worktree ps')return {worktrees:clone(spaces),truncated:flags.truncated}
    if(cmd==='agent list')return {agents:spaces.flatMap(w=>w.agents.map(a=>({kind:'chat',state:a.state,
      hostId:w.hostId,worktreeId:w.worktreeId,paneKey:a.paneKey,orcaSessionId:a.orcaSessionId,
      lastAssistantMessage:'MUST_NOT_LEAK',agent:'Codex',title:'示例'})))}
    if(cmd==='bot list')return {bots:[]}
    if(cmd==='orchestration worker-list')return {workers:[]}
    throw Error('unexpected test operation')
  }
  const tabs={
    list:async()=>spaces.map(w=>{
      const tabs=w.agents.map(a=>{
        const sessionId=a.orcaSessionId.split(':').at(-1),id='agent-session:'+sessionId
        return {type:'agent-session',id,sessionId,isActive:id===flags.active[w.worktreeId]}
      })
      return {worktree:w.worktreeId,tabs,activeTabId:flags.active[w.worktreeId]}
    }),
    activate:async t=>{
      opened.push(t.tabId)
      assert.ok(spaces.find(w=>w.worktreeId===t.wid)?.isActive)
      flags.active[t.wid]=t.tabId
      const result=(await tabs.list()).find(w=>w.worktree===t.wid)
      await flags.onActivate?.(t)
      return result
    }
  }
  const orca={commands:{register:(k,f)=>handlers[k]=f},
    panels:{handle:(k,f)=>handlers[k]=f,post:(k,v)=>posts.push([k,v])},
    host:{call:async (k,v)=>{
      if(k==='workspace.list')return {workspaces:spaces.map(w=>({id:'worktree:'+w.worktreeId,
        kind:'worktree',hostId:w.hostId,path:w.path}))}
      if(k==='workspace.open'){
        if(flags.refuse)return {opened:false}
        for(const w of spaces)w.isActive='worktree:'+w.worktreeId===v.workspaceId
        flags.onOpen?.()
        return {opened:true}
      }
      assert.equal(k,'statusBar.update')
    }},
    storage:{get:async k=>clone(store.get(k)),set:async(k,v)=>store.set(k,clone(v))}}
  start(orca,run,null,null,{tabs})
  const snap=await handlers['map.snapshot']()
  const pin=await handlers['map.watch']({op:'add',rev:snap.desk.rev,id:snap.workspaces[0].project})
  assert.ok(pin.ok)
  const state=()=>store.get(WATCH_KEY)
  const finish=n=>{
    const at=state().pins[0].since+100+n
    Object.assign(entries[n],{state:'done',stateStartedAt:at,mainAgent:{state:'done',stateStartedAt:at,outcome:'success'}})
  }
  const next=(extra={})=>handlers['map.nextUnread'](extra,ctx)
  const data=()=>readTurns(run,{bots:[]},{})
  return {handlers,store,opened,calls,posts,spaces,entries,tabs,flags,snap,finish,next,data,state,host:orca.host}
}
test('Orca binds Option-F1 and Option-F2 natively, retains return fallback and original capabilities',()=>{
  const manifest=JSON.parse(src('orca-plugin.json'))
  const {commands,keybindings,statusBarItems}=manifest.contributes
  assert.deepEqual(commands.map(c=>c.id),['returnToMap','nextUnread'])
  assert.ok([...commands,...keybindings].every(c=>c.when==='workspace'))
  assert.deepEqual(Object.fromEntries(keybindings.map(c=>[c.key,c.command])),
    {'Alt+F1':'returnToMap','Alt+F2':'nextUnread','Mod+Shift+M':'returnToMap'})
  assert.deepEqual(statusBarItems.map(x=>x.command),['returnToMap','nextUnread'])
  assert.deepEqual(manifest.capabilities.map(x=>x.kind),['workspace:read','agent:read','workspace:write','storage:own'])
})
test('next command rotates workspaces and consumes only one confirmed conversation at a time',async()=>{
  const f=await fixture()
  for(let i=1;i<=6;i++)f.finish(i)
  const command=f.handlers.nextUnread
  assert.equal(await command({tabId:'agent-session:session-6'}),undefined)
  assert.equal(f.state().turns[idFor('A',1)].unread,false)
  assert.ok(f.state().turns[idFor('A',4)].unread)
  assert.equal(f.state().turns[idFor('D',6)],undefined)
  for(const remaining of [3,2,1,0])assert.deepEqual(await f.next(),{ok:true,remaining})
  assert.deepEqual(f.opened,[1,2,3,4,5].map(n=>'agent-session:session-'+n))
  assert.equal(await command(),'没有已完成的未读对话')
  assert.equal(f.calls.filter(x=>x==='bot list').length,1)
  assert.ok(!f.calls.some(x=>/open|send|create|switch/.test(x)))
  assert.equal((await f.handlers['map.snapshot']()).desk.unread.length,0)
  assert.doesNotMatch(JSON.stringify([f.state(),f.posts,f.snap]),/session-|pane-|instance-|test\/only|MUST_NOT_LEAK|repo-first/)
})
test('prefer the next workspace, then another chat in the same workspace ahead of the current tab',async()=>{
  const f=await fixture()
  for(const i of [1,2,4])f.finish(i)
  f.spaces[3].isActive=false;f.spaces[0].isActive=true
  f.flags.active.A='agent-session:session-1'
  assert.equal((await f.next()).remaining,2)
  assert.deepEqual(f.opened,['agent-session:session-2'])
  f.spaces[1].isActive=false;f.spaces[0].isActive=true
  assert.equal((await f.next()).remaining,1)
  assert.equal(f.opened[1],'agent-session:session-4')
})
test('a busy keypress, hidden names, an open dialog or a cancelled command cannot advance the queue',async()=>{
  const f=await fixture();f.finish(1);f.finish(2)
  const signal=AbortSignal.abort()
  assert.equal(await f.handlers.nextUnread(null,{signal}),'对话状态已变化，保留未读')
  await f.handlers['map.shortcutState']({masked:true},ctx)
  assert.equal((await f.next()).code,'masked')
  await f.handlers['map.shortcutState']({blocked:true},ctx)
  assert.equal((await f.next()).code,'blocked')
  await f.handlers['map.shortcutState']({masked:false,blocked:false},ctx)
  const [one,two]=await Promise.all([f.next(),f.next()])
  assert.ok(one.ok);assert.equal(two.code,'busy')
  assert.equal(f.opened.length,1)
  assert.equal((await f.handlers['map.watch']({op:'readOne',rev:f.state().rev,id:idFor('B',2)})).code,'invalid')
})
test('newer, running, interrupted and missing turns cannot be consumed using a stale completion',async()=>{
  const f=await fixture();f.finish(1)
  const s=await f.handlers['map.snapshot']({force:true})
  const completed=reconcile(f.state(),s).completed
  assert.equal(completed.length,1)
  assert.equal(s.desk.completed,undefined)
  const a=f.entries[1]
  for(const change of [{state:'working'},{state:'done',interrupted:true},{state:'done',interrupted:false,mainAgent:{state:'done',outcome:'failure'}}]){
    Object.assign(a,change)
    assert.equal((await f.next()).ok,false)
    assert.ok(f.state().turns[idFor('A',1)].unread)
  }
  f.finish(1)
  f.flags.truncated=true
  assert.equal((await f.next()).code,'unavailable')
  assert.ok(f.state().turns[idFor('A',1)].unread)
  assert.equal(f.opened.length,0)
})
test('a closed, duplicate, foreign, ambiguous or displaced tab never falls back to opening a workspace',async()=>{
  const f=await fixture();f.finish(1)
  const data=await f.data(),s=data.model.snapshot,t=reconcile(f.state(),s).completed[0]
  assert.ok(targetFor(t,data))
  for(const mutation of [
    d=>d.inv.worktrees[0].hostId='elsewhere',
    d=>d.inv.worktrees[0].address={environment:'other'},
    d=>d.inv.worktrees[0].worktreeInstanceId='replacement',
    d=>d.inv.worktrees[0].path='/changed',
    d=>d.inv.worktrees[0].agents[0].hasLivePty=true,
    d=>d.inv.worktrees.push(d.inv.worktrees[0]),
    d=>d.local.push(d.local[0]),
    d=>d.local[0].kind='terminal',
    d=>d.local[0].pane='different-pane'
  ]){
    const copy=clone(data);mutation(copy)
    assert.equal(targetFor(t,copy),undefined)
  }
  for(const mutation of [
    s=>s[0].tabs.shift(),s=>s[0].tabs[0].type='terminal',s=>s[0].tabs[0].sessionId='other',
    s=>s[0].tabs.push(s[0].tabs[0]),s=>s.push(s[0]),s=>s[0].worktree='another'
  ]){
    const tabs=await f.tabs.list();mutation(tabs)
    assert.equal(chooseUnread([t],data,tabs),undefined)
  }
  f.tabs.list=async()=>[]
  assert.equal((await f.next()).code,'unavailable')
  assert.equal(f.opened.length,0)
  assert.ok(f.state().turns[t.id].unread)
})
test('a lost reply, switched workspace instance or later completion during navigation keeps the reminder',async()=>{
  for(const mutate of [
    f=>{throw Error('MUST_NOT_LEAK')},
    f=>f.spaces[0].worktreeInstanceId='new',
    f=>f.entries[1].mainAgent.stateStartedAt++,
    f=>f.entries[1].state='working',
    f=>f.store.get(WATCH_KEY).rev++,
    f=>f.tabs.list=async()=>[]
  ]){
    const f=await fixture();f.finish(1)
    f.flags.onActivate=()=>mutate(f)
    const result=await f.next()
    assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/MUST_NOT_LEAK/)
    assert.ok(f.state().turns[idFor('A',1)].unread)
    assert.equal(f.opened.length,1)
  }
})
test('acknowledgement waits for the desktop to report both selected workspace and selected conversation',async()=>{
  const f=await fixture();f.finish(1)
  const data=await f.data(),s=data.model.snapshot,t=reconcile(f.state(),s).completed[0]
  const target=targetFor(t,data)
  let n=0
  const get=f.tabs.list
  f.flags.onActivate=()=>{
    f.tabs.list=async()=>{
      const snapshots=await get()
      if(++n===1)snapshots[0].activeTabId='another'
      return snapshots
    }
  }
  assert.equal(await enterUnread(target,async()=>({worktrees:f.spaces}),f.tabs,{host:f.host}),true)
  assert.equal(n,2)
})
test('a refused workspace switch or replacement between the two selections preserves the unread chat',async()=>{
  for(const change of [f=>{f.flags.refuse=true},f=>{f.flags.onOpen=()=>{f.spaces[0].worktreeInstanceId='replaced'}}]){
    const f=await fixture();f.finish(1);change(f)
    assert.equal((await f.next()).code,'unconfirmed')
    assert.equal(f.opened.length,0)
    assert.ok(f.state().turns[idFor('A',1)].unread)
  }
})
test('running, completed unread, dual and idle cards retain both status signals in tree and overview',async()=>{
  const f=await fixture()
  f.finish(1);f.finish(2);f.finish(5)
  f.entries[6].state='done'
  const s=await f.handlers['map.snapshot']({force:true})
  const tree=T.build(B.init(s,false,G))
  assert.deepEqual(s.workspaces.map(w=>{const n=tree.nodes.get(w.id);return [n.running,n.unread]}),
    [[true,true],[false,true],[true,false],[false,false]])
  for(const file of ['overview.js','tree.js']){
    const body=src('ui/'+file)
    assert.match(body,/map-working/);assert.match(body,/map-unread/);assert.match(body,/已完成未读/)
  }
  assert.match(src('ui/overview.css'),/\.map-working\.map-unread/)
  assert.match(src('ui/overview.js'),/space&&n.running&&isWatched\(n\)/)
})
test('the dedicated right-sidebar opens the board directly, with a distinct native icon and no document requirement',()=>{
  const manifest=JSON.parse(src('orca-plugin.json'))
  const [panel]=manifest.contributes.panels
  assert.equal(panel.id,'map')
  assert.equal(panel.title,'AsterCrew · AI 星图')
  assert.equal(panel.entry,'ui/index.html')
  assert.equal(panel.icon.mode,'stroke')
  assert.equal(panel.icon.viewBox,'0 0 24 24')
  assert.ok(panel.icon.path.startsWith('M')&&!/[<>]/.test(panel.icon.path))
  const body=src('ui/app.js')
  assert.match(body,/let startBoard=editor\|\|sidebar/)
  assert.match(body,/sidebar&&input.desk\?\.pins\?\.length\)resume=\{tab:'desk'\}/)
  assert.match(src('ui/overview.css'),/\.ov-foot \.ov-return\{display:flex/)
})

async function botFixture(){
  const agent={paneKey:'test-pane',orcaSessionId:'orca_session_id:bot-1',state:'done',stateStartedAt:180}
  const w={hostId:'local',worktreeId:'home-1',path:'/synthetic/home',botHome:true,bot:'示例助手',
    botOwner:{botId:'mock-1'},agents:[agent]}
  const b={id:'mock-1',name:w.bot,chats:[{id:'chat:orca_session_id:bot-1',session:'bot-1',home:true}],items:[]}
  const snapshots=[{worktree:w.worktreeId,tabs:[{type:'agent-session',id:'agent-session:bot-1',sessionId:'bot-1'}]}]
  const tabs={list:async()=>snapshots,activate:async()=>assert.fail('Bot activation must verify the specific chat')}
  const flags={closed:false,focus:true}
  const opened=[]
  const run=async args=>{
    switch(args.slice(0,2).join(' ')){
      case 'worktree ps':return {worktrees:[w]}
      case 'agent list':return {agents:[{...agent,worktreeId:w.worktreeId,kind:'chat',hostId:'local'}]}
      case 'bot list':return {bots:[{...b}]}
      case 'bot chats':
        if(args[2]!=='open')return {bot:b.name,chats:b.chats.map(c=>({...c,closed:flags.closed}))}
        opened.push(args)
        if(!flags.focus)return {opened:true,focused:false}
        w.isActive=true
        snapshots[0].activeTabId=snapshots[0].tabs[0].id
        snapshots[0].tabs[0].isActive=true
        return {opened:true,focused:true}
      default:assert.fail('unknown command')
    }
  }
  const data=await readTurns(run,{bots:[b]}, {})
  const turn={id:keyOf('chat',b.id,'bot-1'),spaceId:keyOf('bot',b.id),at:180}
  return {w,agent,b,tabs,run,flags,opened,data,turn,snapshots}
}
test('next unread targets the exact local marked Bot session and confirms activation without a workspace fallback',async()=>{
  const f=await botFixture()
  const t=chooseUnread([f.turn],f.data,f.snapshots)
  assert.equal(t.kind,'chat')
  assert.ok(await enterUnread(t,f.run,f.tabs,{}))
  assert.deepEqual(f.opened,[['bot','chats','open','chat:orca_session_id:bot-1','--bot','示例助手','--focus']])
})
test('skip Bot sessions when owner, instance, pane, time or active tab cannot be corroborated',async()=>{
  for(const mut of [
    f=>f.w.botOwner.botId='another',f=>f.w.hostId='remote',f=>f.agent.state='working',
    f=>f.agent.stateStartedAt++,f=>f.agent.paneKey='changed',f=>f.w.isArchived=true,
    f=>f.snapshots[0].tabs[0].sessionId='unrelated',f=>f.turn.spaceId=keyOf('bot','other'),
    f=>f.data.local.push({...f.data.local[0]})]){
    const f=await botFixture()
    mut(f)
    assert.equal(chooseUnread([f.turn],f.data,f.snapshots),undefined)
    assert.equal(f.opened.length,0)
  }
})
test('a closed, changed or unconfirmed Bot target never consumes an unread turn',async()=>{
  for(const issue of ['closed','changed','focus','masked']){
    const f=await botFixture()
    const t=targetFor(f.turn,f.data)
    if(issue==='closed')f.flags.closed=true
    if(issue==='changed')f.w.worktreeInstanceId='different'
    if(issue==='focus')f.flags.focus=false
    assert.equal(await enterUnread(t,f.run,f.tabs,{allowed:()=>issue!=='masked'}),false)
    assert.equal(f.opened.length,issue==='focus'?1:0)
  }
})
