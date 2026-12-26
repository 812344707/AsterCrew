import {listing} from './fixtures.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {allowedBot,navigate,resolveWorkspace,sid} from './cli.mjs'
import {route,target,hostRow,router} from './fixtures.mjs'
import {start} from './worker.mjs'

test('Bot chat navigation rechecks exact Bot ID and open chat before requesting focus',async()=>{
  const {run,calls}=router()
  assert.deepEqual(await navigate(route,null,run),{ok:true,code:'chat'})
  assert.deepEqual(calls.at(-1),['bot','chats','open',route.chat,'--bot',route.name,'--focus'])
  assert.equal(calls.length,3)
  assert.equal(sid(route.chat),'A0')
  assert.equal(allowedBot({id:3,name:'--on'}),false)
  assert.equal(allowedBot({id:3,name:'unsafe\narg'}),false)
})
test('no open command when identity is stale, Bot ambiguous, or chat closed',async()=>{
  for(const [change,opts] of [[{botId:'x'},{}],[{chat:'chat:Z'},{}],[{},{sameName:true}],[{},{closed:true}]]){
    const {run,calls}=router(opts)
    assert.deepEqual(await navigate({...route,...change},null,run),{ok:false,code:'expired'})
    assert.ok(!calls.some(a=>a.includes('open')))
  }
  assert.equal((await navigate(null,null,router().run)).ok,false)
  assert.equal((await navigate(route,null,router({noFocus:true}).run)).code,'not_focused')
})
test('workspace discovery never crosses host, instance or ambiguous identity boundaries',async()=>{
  const alt={...hostRow,id:'different'}
  assert.equal(resolveWorkspace(target,[hostRow,alt]),hostRow.id)
  assert.equal(resolveWorkspace(target,[{...hostRow,hostId:'remote'}]),null)
  assert.equal(resolveWorkspace(target,[{...hostRow,kind:'folder'}]),null)
  assert.equal(resolveWorkspace(target,[{...hostRow,id:'w'},hostRow]),null)
  assert.equal(resolveWorkspace(target,[{...hostRow,path:'/other'},alt]),null)
  assert.equal(resolveWorkspace(target,[alt,{...hostRow,id:'other2'}]),null)
  assert.equal(resolveWorkspace(target,[alt]),alt.id)
  const hit=await navigate(target,{call:()=>assert.fail('stale path')},router({moved:true}).run)
  assert.equal(hit.code,'expired')
})
test('prefer an exact live terminal, report a workspace fallback explicitly when it disappears',async()=>{
  const seen=[]
  const host={call:async (key,input)=>{
    seen.push([key,input])
    if(key==='workspace.list')return {workspaces:[hostRow],truncated:false}
    if(key==='workspace.open')return {opened:true}
    assert.fail('unexpected host operation')
  }}
  const terminal={...target,kind:'terminal',terminal:'term_D',session:'D'}
  const fresh=router()
  assert.equal((await navigate(terminal,host,fresh.run)).code,'terminal')
  assert.deepEqual(fresh.calls.at(-1),['terminal','switch','--terminal','term_D'])
  assert.equal(seen.length,0)
  const stale=router()
  assert.equal((await navigate({...terminal,session:'new-session'},host,stale.run)).code,'workspace')
  assert.ok(!stale.calls.some(a=>a[0]==='terminal'))
  assert.deepEqual(seen.at(-1),['workspace.open',{workspaceId:hostRow.id}])
  assert.equal((await navigate(terminal,host,router({noFocus:true}).run)).code,'workspace')
  assert.equal((await navigate(target,{call:async()=>({truncated:true,workspaces:[hostRow]})},fresh.run)).code,'expired')
})
test('a nested terminal focus result takes precedence over an unconfirmed request',async()=>{
  const terminal={...target,kind:'terminal',terminal:'term_D',session:'D'}
  for(const confirmed of [true,false]){
    const base=router()
    const run=async args=>args[0]==='terminal'?{focus:{navigated:confirmed},navigated:!confirmed}:base.run(args)
    const host={call:async k=>k==='workspace.list'?{workspaces:[hostRow]}:{opened:true}}
    assert.equal((await navigate(terminal,host,run)).code,confirmed?'terminal':'workspace')
  }
})
function mock(run,overrides={}){
  const events=[],handlers={},saved=new Map()
  const storage={get:async key=>saved.get(key),set:async (key,v)=>saved.set(key,v),...overrides}
  start({panels:{handle:(name,f)=>handlers[name]=f,post:(...args)=>events.push(args)},storage},run)
  return {events,saved,call:(name,payload={},ctx)=>handlers['map.'+name](payload,ctx)}
}
test('panel RPC single-flights duplicate refreshes and permits no caller-supplied command or path',async()=>{
  const {run,calls}=router()
  const {call}=mock(run)
  const [s,a]=await Promise.all([call('snapshot'),call('snapshot',{force:true})])
  assert.equal(await call('snapshot'),s)
  assert.equal(a,s)
  assert.deepEqual(calls.filter(a=>a[1]==='list').map(a=>a[0]).sort(),['agent','automations','bot'])
  const before=calls.length
  assert.equal((await call('open',{id:'../open'})).ok,false)
  assert.equal((await call('open',{id:'a'.repeat(24),route})).ok,false)
  assert.equal(calls.length,before)
  const reply=await call('open',{id:s.rows[0].id,args:['send','ignored']})
  assert.ok(reply.ok)
  assert.ok(!calls.some(a=>a.includes('send')))
})
test('only existing chats and projects can be assigned, stored data contains opaque IDs only',async()=>{
  const {call,saved,events}=mock(router().run)
  const s=await call('snapshot')
  const id=s.rows[0].id,project=s.projects[0].id
  assert.equal((await call('assign',{id:s.rows[1].id,project})).ok,false)
  assert.equal((await call('assign',{id,project:'f'.repeat(24)})).ok,false)
  assert.equal(saved.size,0)
  const assigned=await call('assign',{id,project})
  assert.ok(assigned.snapshot.rows[0].manual)
  assert.equal(assigned.snapshot.rows[0].project,project)
  assert.deepEqual([...saved.values()],[{[id]:project}])
  assert.deepEqual(events,[['map.changed',{}]])
  assert.equal((await call('snapshot',{force:true})).rows[0].project,project)
  const reset=await call('assign',{id,project:''})
  assert.equal(reset.snapshot.rows[0].manual,false)
  assert.deepEqual([...saved.values()],[{}])
})
test('unreadable settings never cause a blind overwrite',async()=>{
  let writes=0
  const {call}=mock(router().run,{get:async()=>{throw new Error('private')},set:async()=>writes++})
  const s=await call('snapshot')
  assert.ok(s.warnings.includes('无法读取手动归类'))
  assert.deepEqual(await call('assign',{id:s.rows[0].id,project:s.projects[0].id}),{ok:false})
  assert.equal(writes,0)
})

const mapPanel={panel:{surface:'panel',contributionId:'map'}}
async function sidebarCase({context=mapPanel,change,reply,openPanel}={}){
  const {run}=router()
  let focusCalls=0,checks=0
  const panelCalls=[]
  const {call,saved}=mock(async args=>{
    if(args[0]==='plugin'&&args[1]==='list')return listing()
    if(args[0]==='plugin'){
      panelCalls.push(args)
      return openPanel?.()??{pluginKey:'812344707.astercrew',panelId:'map'}
    }
    if(args[2]==='open'){
      focusCalls++
      return reply?reply():{bot:route.name,chatId:route.chat,title:null,focused:true}
    }
    const result=await run(args)
    if(focusCalls&&args[0]==='worktree'){
      const [bot,project]=result.worktrees
      bot.isActive=true
      checks++
      change?.(bot,project,result,checks)
    }
    return result
  })
  const snapshot=await call('snapshot')
  const id=snapshot.rows.find(row=>row.kind==='chat').id
  const result=await call('open',{id,position:{tab:'desk',y:500},sidebar:true},context)
  const {resume}=await call('entry',{},mapPanel)
  return {result,focusCalls,checks,panelCalls,resume,saved}
}
test('only the real map panel may restore itself, even if another frame claims to be the sidebar',async()=>{
  for(const context of [{},{panel:{surface:'editor',contributionId:'canvas'}},
    {panel:{surface:'panel',contributionId:'canvas'}},{panel:{surface:'editor',contributionId:'map'}}]){
    const f=await sidebarCase({context})
    assert.ok(f.result.ok)
    assert.equal(f.checks,0)
    assert.deepEqual(f.panelCalls,[])
    assert.equal(f.resume,undefined)
  }
})
test('failed and unconfirmed chat opens never switch panels or leave a stale scroll location',async()=>{
  for(const reply of [()=>({opened:false}),()=>({focused:false}),()=>({opened:true}),()=>{throw Error('failed')} ]){
    const f=await sidebarCase({reply})
    assert.equal(f.focusCalls,1)
    assert.equal(f.checks,0)
    assert.equal(f.panelCalls.length,0)
    assert.equal(f.resume,undefined)
  }
})
test('sidebar restoration waits for the local Bot to become active, never resends the chat or the panel action',async()=>{
  const f=await sidebarCase({change:(bot,project,inventory,n)=>{
    bot.isActive=n>1;project.isActive=n===1
    delete bot.botOwner
  }})
  assert.equal(f.checks,2)
  assert.equal(f.focusCalls,1)
  assert.deepEqual(f.panelCalls,[['plugin','open','812344707.astercrew','--panel','map']])
  assert.equal(f.resume.y,500)
  assert.equal(f.saved.size,0)
})
test('sidebar restoration skips unverified, foreign and ambiguous destinations without reopening a chat',async()=>{
  for(const change of [
    w=>w.hostId='elsewhere',w=>w.address={environment:'remote'},w=>w.isArchived=true,w=>w.worktreeId='',
    w=>w.bot='changed',w=>w.botOwner={botId:'replacement'},(w,p)=>p.isActive=true,
    (w,p,inv)=>inv.truncated=true,(w,p)=>{w.isActive=false;p.isActive=true}
  ]){
    const f=await sidebarCase({change})
    assert.equal(f.result.code,'chat')
    assert.equal(f.focusCalls,1)
    assert.equal(f.panelCalls.length,0)
    assert.equal(f.resume,undefined)
  }
})
test('a panel failure cannot turn a successful chat visit into a second navigation',async()=>{
  for(const openPanel of [()=>({pluginKey:'other',panelId:'map'}),()=>{throw Error('unavailable')}]){
    const f=await sidebarCase({openPanel})
    assert.equal(f.focusCalls,1)
    assert.deepEqual(f.result,{ok:true,code:'chat'})
    assert.equal(f.panelCalls.length,1)
  }
})


test('an early panel remount can recover the selected row before the Bot focus reply arrives',async()=>{
  const {run}=router()
  let entries=0,early,panels=0
  const {call}=mock(async args=>{
    if(args[2]==='open'){
      entries++
      // Opening the Bot can reconstruct the sidebar before the CLI returns.
      early=await call('entry',{},mapPanel)
      return {bot:route.name,chatId:route.chat,title:null,focused:true}
    }
    if(args[0]==='plugin'&&args[1]==='list')return listing()
    if(args[0]==='plugin'){
      panels++
      return {pluginKey:'812344707.astercrew',panelId:'map'}
    }
    const result=await run(args)
    if(args[0]==='worktree')result.worktrees[0].isActive=true
    return result
  })
  const s=await call('snapshot')
  const id=s.rows.find(r=>r.kind==='chat').id
  const position={tab:'desk',compact:true,anchor:s.bots[0].id,anchorY:137,y:1001}
  assert.deepEqual(await call('open',{id,position},mapPanel),{ok:true,code:'chat'})
  for(const k of Object.keys(position))assert.equal(early.resume[k],position[k])
  assert.equal(entries,1)
  assert.equal(panels,1)
  assert.equal((await call('entry',{},mapPanel)).resume,undefined)
})
test('a Bot conversation in an ordinary workspace requires one exact active session match',async()=>{
  for(const sessions of [['orca_session_id:A0'],['A1'],['A0','A0']]){
    const f=await sidebarCase({change:w=>{
      delete w.botHome
      delete w.bot
      w.agents=sessions.map(orcaSessionId=>({orcaSessionId}))
    }})
    const owned=sessions.length===1&&sid(sessions[0])==='A0'
    assert.equal(f.focusCalls,1)
    assert.equal(f.panelCalls.length,owned?1:0)
    assert.equal(f.resume?.tab,owned?'desk':undefined)
  }
})

test('return only opens this release from the local folder or its declared GitHub owner',async()=>{
  const {installedKey}=await import('./return-map.mjs')
  const key=inv=>installedKey(async args=>{
    assert.deepEqual(args,['plugin','list'])
    return inv
  })
  const [main]=listing().plugins,[local]=listing('local').plugins
  assert.equal(await key(listing()),'812344707.astercrew')
  assert.equal(await key(listing('local')),'local.astercrew')
  assert.equal(await key({plugins:[main, {...local,status:'disabled'}]}),main.pluginKey)
  for(const inventory of [null,{},listing('other'),{...listing(),truncated:true},
    {plugins:[main,local]},{plugins:[main,main]},{plugins:[null]},
    ...[{name:'other'},{version:'0.1.0'},{status:'disabled'},{needsReconsent:true},
       {publisher:'invalid'},{pluginKey:'local.other'}].map(p=>({plugins:[{...main,...p}]}))]){
    assert.equal(await key(inventory),undefined)
  }
})
test('a folder install can return to its own panel without borrowing a catalog key',async()=>{
  const {attachReturn}=await import('./return-map.mjs')
  const calls=[]
  let command,inv=listing('local')
  const host={storage:{get:()=>null},panels:{handle(){},post(){}},commands:{register:(id,f)=>{command=f}}}
  attachReturn(host,async args=>{
    if(args[1]==='list')return inv
    calls.push(args)
    return {pluginKey:'local.astercrew',panelId:'map'}
  })
  await command()
  assert.deepEqual(calls,[['plugin','open','local.astercrew','--panel','map']])
  inv=listing('unrelated')
  assert.ok(await command())
  assert.equal(calls.length,1)
})
