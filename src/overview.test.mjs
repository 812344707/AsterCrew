// Synthetic local fixtures. The tests do not call Orca or create/run any timers.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {start} from './worker.mjs'
import {assemble,keyOf} from './model.mjs'
import {readSchedules} from './schedules.mjs'
import {ORDER_KEY,readOrder,changeOrder} from './project-order.mjs'
import {sample,bot,workspace,agent,router} from './fixtures.mjs'
import {calendar} from './frequency.mjs'

const load=createRequire(import.meta.url)
const B=load('../ui/board-data.js'),T=load('../ui/tree-data.js'),O=load('../ui/overview-data.js'),G=load('../ui/group.js')
const rule=(id,botId,runsIn,extra={})=>({id,bot:{botId,runsIn,resultsTo:'chat'},enabled:true,executionTargetType:'local',rrule:'FREQ=DAILY',prompt:'PRIVATE_CONTENT',...extra})
const past=(automationId,chatSessionId,extra={})=>({automationId,trigger:'scheduled',sessionKind:'chat',status:'completed',chatSessionId,outputSnapshot:{text:'PRIVATE_CONTENT'},...extra})
const timers=(entries,hist=[])=>async args=>{
  assert.equal(args[0],'automations')
  if(args[1]==='list')return {automations:entries}
  assert.equal(args[1],'runs')
  return {runs:hist,nextCursor:null}
}
test('bind exact scheduled destinations, independently prove history, never infer from notification target',async()=>{
  const raw=sample({bots:[bot('A',7),bot('B',2)]})
  raw.schedules=await readSchedules(raw,timers([
    rule('fixed','A','chat'),rule('pause','A','chat:orca_session_id:A1',{enabled:false}),
    rule('new','A','new'),rule('other','B','chat:A2'),
    rule('event','A','chat:A3',{rrule:null,nextRunAt:9,events:[{}]}),
    rule('remote','A','chat:A4',{executionTargetType:'remote'}),
    rule('cron','A','chat:A5',{rrule:'10 9 * * 1-5'}),
    rule('fresh','B','new')
  ],[past('fixed','A0'),past('new','A1'),past('new','A2'),past('new','A3',{trigger:'manual'}),
    past('other','A4'),past('new','A6',{status:'skipped_precheck'}),past('new','B1')]))
  assert.deepEqual(Object.fromEntries(raw.schedules.marks),{A0:'active',A1:'paused',A2:'history',A5:'active'})
  const s=assemble(raw).snapshot
  const markers=s.schedules.chats
  assert.equal(markers[keyOf('chat','A','A2')],'history')
  assert.equal(Object.keys(markers).length,4)
  assert.ok(!/PRIVATE_CONTENT|A0|chat:|botId|outputSnapshot/.test(JSON.stringify(s.schedules)))
  assert.equal(s.schedules.ok,true);assert.equal(s.schedules.partial,false)
})
test('ambiguous bot home, duplicate session IDs, missing and mismatched workspace sessions fail closed',async()=>{
  const a=bot('A',3),b=bot('B',2)
  a.chats[1].home=true;b.chats[1].session='A2'
  const raw=sample({bots:[a,b],agents:[agent('work'),agent('other')]})
  const result=await readSchedules(raw,timers([rule('home','A','chat'),rule('fixed','A','chat:A2'),
    rule('workspace','',null,{bot:null,workspaceId:'w'})],
    [past('workspace','work',{workspaceId:'w'}),past('workspace','other',{workspaceId:'different'}),past('workspace','B0'),past('fixed','A2')]))
  assert.deepEqual([...result.marks],[['work','history']])
})
test('history pagination is bounded, current timers survive unavailable and repeated pages',async()=>{
  const raw=sample({bots:[bot('A',3)]})
  const records={automations:[rule('fixed','A','chat'),rule('new','A','new')]}
  let pages=0
  const result=await readSchedules(raw,async args=>{
    if(args[1]==='list')return records
    pages++
    return {runs:[past('new','A'+pages)],nextCursor:'cursor.abc'}
  })
  assert.equal(result.partial,true);assert.equal(pages,2)
  assert.equal(result.marks.get('A0'),'active')
  assert.equal(result.marks.get('A2'),'history')
  const fail=async args=>{if(args[1]==='list')return records;throw new Error('PRIVATE_CONTENT')}
  const partial=await readSchedules(raw,fail)
  assert.ok(partial.ok&&partial.partial)
  assert.deepEqual([...partial.marks],[['A0','active']])
  const unavailable=await readSchedules(raw,()=>{throw new Error('PRIVATE_CONTENT')})
  assert.equal(unavailable.ok,false);assert.equal(unavailable.marks.size,0)
})
const ids=['A','B','C','D','E'].map(x=>keyOf('project',x))
test('project order requires an exact permutation, preserving nested projects and unavailable slots',()=>{
  const [a,b,c,d,e]=ids
  const old=readOrder({rev:4,ids:[a,b,c,d]})
  const snapshot={projects:[{id:a},{id:b,parent:a},{id:c},{id:e}]}
  assert.deepEqual(changeOrder(old,snapshot,{rev:4,ids:[e,c,a]}).next,{rev:5,ids:[e,b,c,d,a]})
  assert.equal(changeOrder(old,snapshot,{rev:3,ids:[e,c,a]}).code,'stale')
  for(const bad of [[a,c],[a,c,e,d],[a,a,e],[e,c,'none'],['A',c,e],[b,c,e],undefined])
    assert.equal(changeOrder(old,snapshot,{rev:4,ids:bad}).code,'invalid')
  for(const bad of [{rev:0,ids:[a,a]},{rev:-1,ids:[]},{rev:0,ids:['none']}])assert.throws(()=>readOrder(bad))
  assert.equal(O.move(ids,e,-1),ids)
  assert.deepEqual(O.move(ids,e,0),[e,a,b,c,d])
})
function makeHost(storage){
  const {run,calls}=router()
  const handlers={},events=[]
  const local=async args=>{
    const out=await run(args)
    if(args[0]==='worktree')for(const id of ['Q','R'])out.worktrees.push({
      worktreeId:id,repo:id,repoId:'repo-'+id,displayName:'测试项目',workspaceKind:'git',agents:[]})
    return out
  }
  start({panels:{handle:(n,f)=>handlers[n]=f,post:n=>events.push(n)},storage},local)
  return {read:()=>handlers['map.snapshot']({force:true}),write:(rev,ids)=>handlers['map.reorder']({rev,ids}),events,calls}
}
test('order survives a new worker, rejects stale changes, never invokes navigation or writes a project',async()=>{
  const store=new Map(),storage={get:async k=>store.get(k),set:async(k,v)=>store.set(k,v)}
  const host=makeHost(storage),s=await host.read()
  assert.equal(store.size,0)
  const next=s.projects.map(x=>x.id).reverse(),n=host.calls.length
  assert.equal(next.length,3)
  const a=await host.write(0,next)
  assert.ok(a.ok)
  assert.deepEqual(a.snapshot.projectOrder,{available:true,rev:1,ids:next})
  assert.deepEqual(a.snapshot.projects,s.projects);assert.deepEqual(a.snapshot.rows,s.rows)
  assert.equal(host.calls.length,n)
  assert.deepEqual(host.events,['map.changed'])
  assert.deepEqual([...store],[[ORDER_KEY,{rev:1,ids:next}]])
  const second=makeHost(storage)
  assert.deepEqual((await second.read()).projectOrder.ids,next)
  assert.deepEqual(await host.write(0,next),{ok:false,code:'stale'})
  assert.equal((await second.write(1,[...next,'unknown'])).ok,false)
  assert.equal(store.get(ORDER_KEY).rev,1)
})
test('missing, corrupt or read-only settings cannot overwrite the saved order',async()=>{
  for(const broken of ['read','corrupt','write']){
    let writes=0
    const host=makeHost({get:async k=>{
      if(k!==ORDER_KEY)return
      if(broken==='read')throw new Error()
      if(broken==='corrupt')return {ids:['private'],rev:1}
    },set:async()=>{writes++;throw new Error()}})
    const s=await host.read()
    assert.equal(s.projectOrder.available,broken==='write')
    const result=await host.write(0,s.projects.map(p=>p.id).reverse())
    assert.equal(result.ok,false);assert.equal(writes,broken==='write'?1:0)
  }
})

function example(){
  const agentList=[agent('A','main'),agent('B','main'),agent('C','child'),agent('D','child2')]
  const main=workspace('main'),child=workspace('child'),side=workspace('side'),second=workspace('child2','Q')
  child.parent='main';child.parentInstance=main.instance
  side.parent='main';side.parentInstance=main.instance
  main.agents=[{pane:'pane-B',session:'B',parentPane:'pane-A'}]
  second.agents=[{pane:'pane-D',session:'D',parentPane:'pane-A'}]
  const frequency={ok:true,days:calendar(Date.now()),records:new Map(
    ['A','B','C','D','W0','W1'].map((s,i)=>[s,{daily:[[29,6-i,7]],undated:0}]))}
  const {snapshot:s}=assemble(sample({bots:[bot('W',2)],spaces:[main,child,side,second,workspace('third','R')],
    agents:agentList,frequency,schedules:{ok:true,partial:false,marks:new Map([['A','history'],['B','active'],['C','paused'],['W0','active']])}}))
  const [p,q,r]=s.projects
  q.parent=p.id
  return {s,p,q,r,tree:T.build(B.init(s,false,G),7,true)}
}
test('every workspace hierarchy step consumes one column, rolling up talks without showing talk or Bot nodes',()=>{
  const {tree,s,r,p,q}=example()
  const plan=O.layout(tree,T,{full:true,ids:[r.id,p.id]})
  assert.ok(plan.boxes.every(b=>!['talk','bot'].includes(b.n.kind)))
  assert.deepEqual(plan.bands.map(x=>x.n.id),[r.id,p.id])
  assert.equal(plan.byId.get(q.id).level,1)
  assert.equal(tree.root.entries.length,4);assert.equal(tree.root.total,18)
  assert.equal(tree.nodes.get(p.id).total,18)
  assert.equal(plan.boxes.length,s.projects.length+s.workspaces.length)
  assert.equal(plan.edges.length,plan.boxes.length-plan.bands.length)
  for(const e of plan.edges){
    assert.equal(e.a.level+1,e.b.level)
    assert.equal(e.b.n.parent,e.a.n.id)
    assert.ok(e.b.x>e.a.x+e.a.width)
    assert.deepEqual(T.weight(e.b.n,plan.high),{stroke:e.stroke,type:e.type})
  }
  const spaceOf=name=>plan.byId.get(s.workspaces.find(w=>w.title.includes(name)).id)
  assert.equal(spaceOf('child').parent,spaceOf('main'))
  assert.equal(spaceOf('main').n.total,15)
  assert.equal(spaceOf('main').n.timer,'active')
  assert.equal(spaceOf('child').n.timer,'paused')
  assert.equal(spaceOf('child2').parent.n.id,q.id)
  assert.equal(T.build(B.init(s,false,G)).root.total,tree.root.total)
})
test('timers, search, compact rows, explicit expansion and scrolling preserve frequency and never overlap',()=>{
  const {tree,p}=example()
  const all=O.layout(tree,T,{full:true})
  const small=O.layout(tree,T,{height:110,width:392})
  assert.equal(small.bands.length,2)
  assert.equal(small.rows,2)
  const timer=O.layout(tree,T,{timed:true})
  assert.deepEqual(timer.boxes.filter(b=>b.n.kind==='space').map(b=>b.n.timer).sort(),['active','paused'])
  const focus=O.layout(tree,T,{query:'child2'})
  assert.equal(focus.bands.length,1);assert.equal(focus.bands[0].n.id,p.id)
  const open=O.layout(tree,T,{height:110,expanded:new Set([p.id])})
  assert.ok(open.boxes.length>small.boxes.length)
  for(const view of [all,small,timer,focus,open]){
    for(const e of view.edges)assert.equal(e.stroke,all.byId.get(e.b.n.id).edge.stroke)
    for(const col of view.columns){
      for(let top=0;top<view.totalHeight;top+=40){
        const y=col.map(b=>O.position(b,top,110,view.step))
        for(let i=1;i<y.length;i++)assert.ok(y[i]-y[i-1]>view.cardHeight)
      }
    }
  }
})

test('one click targets an exact workspace, hiding conversations and manually assigned Bot chats',()=>{
  const {s}=example()
  const talk=s.rows.find(r=>r.kind==='chat')
  const child=s.rows.find(r=>r.id===keyOf('agent','main','B','pane-B'))
  const owner=s.workspaces.find(w=>w.members.includes(child.id))
  talk.project=owner.project;talk.manual=true
  const tree=T.build(B.init(s,false,G),7,true)
  for(const w of s.workspaces)assert.equal(tree.nodes.get(w.id).workspaceId,w.id)
  assert.ok(!tree.nodes.has(child.id))
  assert.ok(!tree.nodes.has(talk.id))
  assert.ok(tree.projects.every(p=>!p.workspaceId))
  const masked=T.build(B.init(s,true,G),7,true)
  assert.ok([...masked.nodes.values()].every(n=>!n.workspaceId))
})
test('a workspace-only shortcut never invokes a terminal or opens a chat when a destination changes',async()=>{
  const {run,calls}=router()
  const handlers={},opened=[]
  const host={call:async (k,args)=>{
    if(k==='workspace.list')return {workspaces:[{id:'worktree:w',path:'/test/only/w',kind:'worktree',hostId:'local'}],truncated:false}
    assert.equal(k,'workspace.open')
    opened.push(args.workspaceId)
    return {opened:true}
  }}
  start({panels:{handle:(k,f)=>handlers[k]=f,post:()=>{}},storage:{get:async()=>undefined},host},run)
  const s=await handlers['map.snapshot']()
  const request=id=>handlers['map.open']({id,workspaceOnly:true})
  const chat=s.rows.find(x=>x.action==='chat'),terminal=s.rows.find(x=>x.action==='terminal')
  assert.ok(chat&&terminal)
  const before=calls.length
  for(const id of [chat.id,terminal.id,s.projects[0].id])assert.equal((await request(id)).code,'expired')
  assert.equal(calls.length,before)
  const tree=T.build(B.init(s,false,G))
  assert.ok(!tree.nodes.has(terminal.id)&&!tree.nodes.has(chat.id))
  assert.equal(tree.nodes.get(s.workspaces[0].id).workspaceId,s.workspaces[0].id)
  const [one,two]=await Promise.all([request(s.workspaces[0].id),request(s.workspaces[0].id)])
  assert.equal(one.code,'workspace');assert.equal(two.ok,false)
  assert.deepEqual(opened,['worktree:w'])
  assert.deepEqual(calls.slice(before),[['worktree','ps','--limit','10000']])
})
