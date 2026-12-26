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
  const flags={truncated:false}
  const activate=w=>{for(const other of spaces)other.isActive=other===w}
  const run=async args=>{
    const cmd=args.slice(0,2).join(' ');calls.push(cmd)
    if(cmd==='worktree ps'){
      flags.beforeCheck?.()
      return {worktrees:clone(spaces),truncated:flags.truncated}
    }
    if(cmd==='agent list')return {agents:spaces.flatMap(w=>w.agents.map(a=>({kind:a.hasLivePty?'terminal':'chat',state:a.state,
      hostId:w.hostId,worktreeId:w.worktreeId,paneKey:a.paneKey,orcaSessionId:a.orcaSessionId,
      lastAssistantMessage:'MUST_NOT_LEAK',agent:'Codex',title:'示例'})))}
    if(cmd==='bot list')return {bots:[]}
    if(cmd==='orchestration worker-list')return {workers:[]}
    throw Error('unexpected test operation')
  }
  const orca={commands:{register:(k,f)=>handlers[k]=f},
    panels:{handle:(k,f)=>handlers[k]=f,post:(k,v)=>posts.push([k,v])},
    host:{call:async (k,v)=>{
      if(k==='workspace.list'){
        const workspaces=spaces.map(w=>({id:'worktree:'+w.worktreeId,
          kind:'worktree',hostId:w.hostId,path:w.path}))
        flags.onList?.(workspaces)
        return {workspaces,truncated:flags.truncateHost}
      }
      if(k==='workspace.open'){
        if(flags.refuse)return {opened:false}
        opened.push(v.workspaceId)
        activate(spaces.find(w=>'worktree:'+w.worktreeId===v.workspaceId))
        flags.onOpen?.()
        return {opened:true}
      }
      assert.equal(k,'statusBar.update')
    }},
    storage:{get:async k=>clone(store.get(k)),set:async(k,v)=>store.set(k,clone(v))}}
  start(orca,run,null,null)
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
  return {handlers,store,opened,calls,posts,spaces,entries,flags,snap,finish,next,data,state,host:orca.host}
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
test('workspace-only navigation rotates by owner, never marks a conversation read and ignores caller input',async()=>{
  const f=await fixture()
  for(let i=1;i<=6;i++)f.finish(i)
  const command=f.handlers.nextUnread
  const msg=await command({workspaceId:'worktree:D',terminal:'term_untrusted'})
  assert.match(msg,/工作区.*手动选择对话.*保留/)
  assert.equal(f.state().turns[idFor('D',6)],undefined)
  for(let i=0;i<3;i++)assert.deepEqual(await f.next({id:idFor('D',6)}),{ok:true,code:'workspace',message:msg})
  assert.deepEqual(f.opened,['worktree:A','worktree:B','worktree:C','worktree:A'])
  assert.equal(f.calls.filter(x=>x==='bot list').length,1)
  const snap=await f.handlers['map.snapshot']()
  assert.equal(snap.desk.unread.length,3)
  assert.equal(snap.desk.unreadRows.length,5)
  assert.ok(!f.calls.some(x=>/open|send|create|switch/.test(x)))
  assert.doesNotMatch(JSON.stringify([f.state(),f.posts,f.snap,msg]),/session-|pane-|instance-|test\/only|MUST_NOT_LEAK|repo-first/)
  const all=await f.handlers['map.watch']({op:'readAll',rev:snap.desk.rev})
  assert.equal(all.ok,true)
  assert.equal(await command(),'没有已完成的未读对话')
})
test('a single active workspace remains unread even after repeated successful opens',async()=>{
  const f=await fixture()
  f.finish(1);f.finish(4)
  for(let i=0;i<2;i++)assert.equal((await f.next()).code,'workspace')
  assert.deepEqual(f.opened,['worktree:A','worktree:A'])
  assert.ok(f.state().turns[idFor('A',1)].unread)
  assert.ok(f.state().turns[idFor('A',4)].unread)
})
test('live terminals remain outside the conversation queue',async()=>{
  const f=await fixture()
  Object.assign(f.entries[1],{hasLivePty:true,address:'term_example'})
  f.finish(1)
  assert.equal((await f.next()).code,'empty')
  assert.ok(!f.calls.includes('terminal switch'))
  assert.equal(f.opened.length,0)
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
test('reject a closed, foreign, ambiguous or displaced target before opening its workspace',async()=>{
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
  let checks=0
  f.flags.beforeCheck=()=>{if(++checks===2)f.spaces[0].agents.shift()}
  assert.equal((await f.next()).ok,false)
  assert.equal(f.opened.length,0)
  assert.ok(f.state().turns[t.id].unread)
})
test('workspace resolution requires a complete, unambiguous host list and a fresh turn before opening',async()=>{
  for(const change of [
    (f,l)=>l.push(l[0]),(f,l)=>l[0].hostId='remote',(f,l)=>l[0].path='/changed',
    f=>f.flags.truncateHost=true,f=>f.spaces[0].worktreeInstanceId='replaced',
    f=>f.entries[1].state='working',f=>f.entries[1].mainAgent.stateStartedAt++
  ]){
    const f=await fixture();f.finish(1)
    f.flags.onList=list=>change(f,list)
    assert.equal((await f.next()).code,'unconfirmed')
    assert.equal(f.opened.length,0)
    assert.ok(f.state().turns[idFor('A',1)].unread)
  }
})
test('a lost reply, change of instance, turn or workspace during navigation keeps the reminder',async()=>{
  for(const mutate of [
    f=>{throw Error('MUST_NOT_LEAK')},
    f=>f.spaces[0].worktreeInstanceId='new',
    f=>f.entries[1].mainAgent.stateStartedAt++,
    f=>f.entries[1].state='working',
    f=>f.spaces[0].agents.shift()
  ]){
    const f=await fixture();f.finish(1)
    f.flags.onOpen=()=>mutate(f)
    const result=await f.next()
    assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/MUST_NOT_LEAK/)
    assert.ok(f.state().turns[idFor('A',1)].unread)
    assert.equal(f.opened.length,1)
  }
})
test('wait for the desktop to confirm the active workspace without repeating the request',async()=>{
  const f=await fixture();f.finish(1)
  let n=0
  f.flags.onOpen=()=>{
    f.spaces[0].isActive=false
    f.flags.beforeCheck=()=>{if(++n===2)f.spaces[0].isActive=true}
  }
  assert.equal((await f.next()).code,'workspace')
  assert.equal(n,2)
  assert.equal(f.opened.length,1)
})
test('a refused workspace switch preserves the unread chat',async()=>{
  const f=await fixture();f.finish(1);f.flags.refuse=true
  assert.equal((await f.next()).code,'unconfirmed')
  assert.equal(f.opened.length,0)
  assert.ok(f.state().turns[idFor('A',1)].unread)
})
test('a command cancelled between host resolution and opening performs no write',async()=>{
  const f=await fixture();f.finish(1)
  const job=new AbortController()
  f.flags.onList=()=>job.abort()
  assert.equal((await f.handlers['map.nextUnread']({}, {signal:job.signal})).ok,false)
  assert.equal(f.opened.length,0)
  assert.ok(f.state().turns[idFor('A',1)].unread)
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
  const flags={closed:false,focus:true}
  const opened=[]
  const run=async args=>{
    switch(args.slice(0,2).join(' ')){
      case 'worktree ps':return {worktrees:[w]}
      case 'agent list':return {agents:w.agents.map(a=>({...a,worktreeId:w.worktreeId,kind:'chat',hostId:'local'}))}
      case 'orchestration worker-list':return {workers:[]}
      case 'bot item':return {botId:b.id,items:[]}
      case 'bot list':return {bots:[{...b}]}
      case 'bot chats':
        if(args[2]!=='open')return {bot:b.name,chats:b.chats.map(c=>({...c,closed:flags.closed}))}
        opened.push(args)
        if(!flags.focus)return {bot:b.name,chatId:args[3],title:null,focused:false}
        w.isActive=true
        flags.onFocus?.()
        return flags.response??{bot:b.name,chatId:args[3],title:'MUST_NOT_LEAK',focused:true}
      default:assert.fail('unknown command')
    }
  }
  const data=await readTurns(run,{bots:[b]}, {})
  const turn={id:keyOf('chat',b.id,'bot-1'),spaceId:keyOf('bot',b.id),at:180}
  return {w,agent,b,run,flags,opened,data,turn}
}
test('next unread targets the exact local marked Bot session and confirms activation without a workspace fallback',async()=>{
  const f=await botFixture()
  const t=chooseUnread([f.turn],f.data)
  assert.equal(t.kind,'chat')
  assert.equal(await enterUnread(t,f.run,{}),'chat')
  assert.deepEqual(f.opened,[['bot','chats','open','chat:orca_session_id:bot-1','--bot','示例助手','--focus']])
})
test('skip Bot sessions when owner, instance, pane, time or open session cannot be corroborated',async()=>{
  for(const mut of [
    f=>f.w.botOwner.botId='another',f=>f.w.hostId='remote',f=>f.agent.state='working',
    f=>f.agent.stateStartedAt++,f=>f.agent.paneKey='changed',f=>f.w.isArchived=true,
    f=>f.agent.orcaSessionId='unrelated',f=>f.turn.spaceId=keyOf('bot','other'),
    f=>f.data.local.push({...f.data.local[0]})]){
    const f=await botFixture()
    mut(f)
    assert.equal(chooseUnread([f.turn],f.data),undefined)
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
    assert.equal(await enterUnread(t,f.run,{allowed:()=>issue!=='masked'}),false)
    assert.equal(f.opened.length,issue==='focus'?1:0)
  }
})

test('Bot focus must positively confirm opening and selecting the verified chat',async()=>{
  const right={bot:'示例助手',chatId:'chat:orca_session_id:bot-1',title:null,focused:true}
  for(const response of [{opened:true},{focused:true},{...right,focused:false},{...right,bot:'其他助手'},
    {...right,chatId:'other'},{...right,chatId:null},{...right,focused:undefined}]){
    const f=await botFixture()
    f.flags.response=response
    assert.equal(await enterUnread(targetFor(f.turn,f.data),f.run,{}),false)
    assert.equal(f.opened.length,1)
  }
})
test('a new Bot turn invalidates the shortcut both before focus and after confirmation',async()=>{
  for(const before of [true,false]){
    const f=await botFixture()
    const change=()=>f.agent.stateStartedAt++
    if(!before)f.flags.onFocus=change
    const run=async args=>{
      const result=await f.run(args)
      if(before&&args.join(' ').startsWith('bot chats --bot'))change()
      return result
    }
    assert.equal(await enterUnread(targetFor(f.turn,f.data),run,{}),false)
    assert.equal(f.opened.length,before?0:1)
  }
})
test('unread navigation uses public workspace operations and local CLI helpers only',()=>{
  const code=src('src/unread.mjs')
  assert.deepEqual([...code.matchAll(/^import .+ from '([^']+)'/gm)].map(x=>x[1]),[
    'node:timers/promises','./cli.mjs','./collect.mjs','./model.mjs','./organization.mjs','./window-focus.mjs'])
  assert.doesNotMatch(code,/\b(?:require|import)\s*\(|createRequire|process\./)
  assert.deepEqual([...code.matchAll(/host\.call\('([^']+)'/g)].map(x=>x[1]),['workspace.list','workspace.open'])
  assert.match(src('ui/board.js'),/result\?\.message/)
})

async function watchedBot(){
  const f=await botFixture()
  const {w,b}=f
  w.agents.push({...f.agent,paneKey:'second-pane',orcaSessionId:'orca_session_id:bot-2'})
  b.chats.push({id:'chat:orca_session_id:bot-2',session:'bot-2',home:false})
  const handlers={},store=new Map()
  const host={call:async k=>assert.equal(k,'statusBar.update')}
  start({host,commands:{register:(k,fn)=>handlers[k]=fn},
    panels:{handle:(k,fn)=>handlers[k]=fn,post(){}},
    storage:{get:async k=>clone(store.get(k)),set:async (k,v)=>store.set(k,clone(v))}},f.run,null,null)
  const snap=await handlers['map.snapshot']()
  const added=await handlers['map.watch']({op:'add',rev:snap.desk.rev,id:snap.bots[0].id})
  assert.equal(added.ok,true)
  const state=()=>store.get(WATCH_KEY)
  w.agents.forEach((agent,i)=>{agent.stateStartedAt=state().pins[0].since+100+i})
  const next=()=>handlers['map.nextUnread']({},ctx)
  return {...f,handlers,state,next,second:keyOf('chat',b.id,'bot-2')}
}
test('the public Bot command acknowledges one confirmed turn, keeping its unread sibling intact',async()=>{
  const f=await watchedBot()
  assert.equal(await f.handlers.nextUnread(),undefined)
  assert.equal(f.state().turns[f.turn.id].unread,false)
  assert.equal(f.state().turns[f.second].unread,true)
  assert.deepEqual(await f.next(),{ok:true,remaining:0})
  assert.deepEqual(f.opened.map(a=>a[3]),f.b.chats.map(c=>c.id))
  assert.equal(await f.handlers.nextUnread(),'没有已完成的未读对话')
  assert.doesNotMatch(JSON.stringify(f.state()),/test-pane|bot-1|bot-2|synthetic|MUST_NOT_LEAK/)
})
test('unconfirmed Bot focus, stale storage and a later completion never clear either chat',async()=>{
  for(const change of [
    f=>{f.flags.focus=false}, f=>{f.flags.response={focused:true}},
    f=>{f.flags.response={bot:f.b.name,chatId:f.b.chats[1].id,focused:true}},
    f=>{f.flags.onFocus=()=>f.state().rev++},
    f=>{f.flags.onFocus=()=>f.agent.stateStartedAt++},
    f=>{f.flags.onFocus=()=>f.agent.state='working'}
  ]){
    const f=await watchedBot()
    change(f)
    assert.equal((await f.next()).ok,false)
    assert.equal(f.opened.length,1)
    assert.ok(f.state().turns[f.turn.id].unread)
    assert.ok(f.state().turns[f.second].unread)
  }
})
