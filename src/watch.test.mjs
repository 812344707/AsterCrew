import {listing} from './fixtures.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {assemble,keyOf} from './model.mjs'
import {agent,bot,workspace,sample,router} from './fixtures.mjs'
import {start} from './worker.mjs'
import {readWatch,reconcile,WATCH_KEY} from './watch.mjs'
import {attachReturn,HOME_KEY,locationOf} from './return-map.mjs'
const load=createRequire(import.meta.url)
const B=load('../ui/board-data.js'),G=load('../ui/group.js')
const T=load('../ui/tree-data.js'),O=load('../ui/overview-data.js')
const makeTree=s=>T.build(B.init(s,false,G),7,true)
function fixture(){
  const a=workspace(),b=workspace('b'),d=workspace('d'),c=workspace('c')
  b.parent=a.wid;b.parentInstance=a.instance
  d.parent=b.wid;d.parentInstance=b.instance
  const agents=['root','child','next','side','neighbour','extra','leaf'].map((id,i)=>
    agent(id,i===4?'c':i===5?'b':i===6?'d':'w'))
  a.agents=agents.slice(0,4).map((r,i)=>({pane:r.pane,session:r.session,turn:500,state:'done',
    parentPane:i===1?agents[0].pane:i===2?agents[1].pane:''}))
  const s=assemble(sample({spaces:[a,b,d,c],agents})).snapshot
  const all=s.rows.filter(x=>x.kind==='direct')
  const [root,child,next,side,neighbour,extra,leaf]=all
  const [w,sub,grand,other]=s.workspaces
  return {s,p:s.projects[0],w,sub,grand,other,root,child,next,side,neighbour,extra,leaf}
}
function pin(s,row,state=readWatch(),now=1000){
  return reconcile(state,s,{op:'add',id:row.id,rev:state.rev},now).state
}
test('selecting any workspace branch includes only the path and complete workspace subtree, with unchanged weights',()=>{
  const {s,p,w,sub,grand,other}=fixture()
  const tree=makeTree(s)
  const scope=O.selection(tree,[sub.id])
  assert.deepEqual(scope,new Set([p,w,sub,grand].map(n=>n.id)))
  const subset=O.layout(tree,T,{scope,height:40,width:320})
  assert.equal(subset.boxes.length,4)
  const whole=O.layout(tree,T,{full:true})
  for(const e of subset.edges)assert.equal(e.stroke,whole.byId.get(e.b.n.id).edge.stroke)
  const more=O.selection(tree,[w.id,sub.id])
  assert.deepEqual(more,new Set([p,w,sub,grand].map(n=>n.id)))
  assert.ok(!more.has(other.id))
  const done=O.selection(tree,[sub.id],false)
  assert.ok(!done.has(grand.id));assert.ok(done.has(w.id))
  assert.equal(O.layout(tree,T,{scope:new Set()}).boxes.length,0)
  assert.equal(O.layout(tree,T,{scope,query:other.title}).boxes.length,0)
})
test('legacy conversation pins migrate to their owning workspace while pure Bot or talk IDs cannot be newly pinned',()=>{
  const raw=sample({spaces:[workspace(),workspace('z','Q')],bots:[bot('A',2)],agents:[agent('D','w')]})
  const p=keyOf('project','repo-P'),q=keyOf('project','repo-Q')
  const one=keyOf('chat','A','A0'),two=keyOf('chat','A','A1')
  const s=assemble(raw,{[one]:p,[two]:q}).snapshot
  const w=s.workspaces[0],direct=s.rows.find(r=>r.kind==='direct')
  assert.equal(reconcile(readWatch(),s,{op:'add',id:'all',rev:0}).code,'invalid')
  assert.equal(reconcile(readWatch(),s,{op:'add',id:one,rev:0}).code,'invalid')
  assert.equal(reconcile(readWatch(),s,{op:'add',id:direct.id,rev:0}).code,'invalid')
  assert.equal(reconcile(readWatch(),s,{op:'add',id:'b-'+p+'-'+keyOf('bot','A'),rev:0}).code,'invalid')
  const legacy=readWatch({rev:2,pins:[{id:direct.id,since:800},{id:'b-'+p+'-'+keyOf('bot','A'),since:700},{id:one,since:750}],turns:{}})
  const migrated=reconcile(legacy,s,null,1000)
  assert.deepEqual(migrated.view.pins,[w.id])
  assert.equal(migrated.state.pins[0].since,800)
  assert.deepEqual(readWatch(migrated.state),migrated.state)
  assert.equal(reconcile(migrated.state,s,{op:'remove',id:w.id,rev:0}).code,'stale')
})
test('a finished turn inside a pinned workspace lights the workspace once, acknowledgement survives refresh, and a later turn lights again',()=>{
  const {s,w,sub,child,next,neighbour,extra}=fixture()
  let st=pin(s,w)
  const update=(change,now=2000)=>{
    const r=reconcile(st,s,change?{...change,rev:st.rev}:null,now)
    st=r.state
    return r.view.unread
  }
  assert.deepEqual(update(),[])
  next.seen=1701;neighbour.turn={phase:'done',at:1600}
  assert.deepEqual(update(),[])
  child.turn={phase:'working',at:1800}
  assert.deepEqual(update(),[])
  child.turn={phase:'done',at:1805}
  assert.deepEqual(update(),[w.id])
  const rev=st.rev
  assert.deepEqual(update(),[w.id]);assert.equal(st.rev,rev)
  st=readWatch(JSON.parse(JSON.stringify(st)))
  assert.deepEqual(update({op:'read',id:w.id}),[])
  assert.deepEqual(update(),[])
  next.turn={phase:'done',at:1850}
  extra.turn={phase:'done',at:1900}
  assert.deepEqual(new Set(update()),new Set([w.id,sub.id]))
  assert.deepEqual(update({op:'read',id:w.id}),[sub.id])
  assert.deepEqual(update({op:'readAll'}),[])
  assert.deepEqual(update(),[])
  child.turn={phase:'working',at:0};update()
  child.turn={phase:'unknown',at:0};update()
  child.turn={phase:'done',at:0};assert.deepEqual(update(),[w.id])
  assert.deepEqual(update({op:'remove',id:w.id}),[])
  assert.deepEqual(st.turns,{})
})
test('old completions, failed or interrupted turns never light; new descendants and overlapping workspace pins are reconciled',()=>{
  const {s,w,sub,child,root,next,extra}=fixture()
  let st=pin(s,w)
  st=pin(s,sub,st)
  for(const n of [next,root,child,extra])n.turn={phase:'other',at:1100}
  assert.deepEqual(reconcile(st,s,null,1150).view.unread,[])
  const freshTalk={...child,id:keyOf('extra'),turn:{phase:'done',at:1200}}
  s.rows.push(freshTalk)
  w.members.push(freshTalk.id)
  extra.turn={phase:'done',at:1400}
  const result=reconcile(st,s,null,1500)
  assert.deepEqual(new Set(result.view.unread),new Set([w.id,sub.id]))
  const left=reconcile(result.state,s,{rev:result.state.rev,op:'remove',id:w.id},1501)
  assert.deepEqual(left.view.unread,[sub.id])
  assert.equal(reconcile(left.state,s,{op:'readAll',rev:st.rev},1520).code,'stale')
  for(const outcome of ['failure','cancellation','superseded','interruption','unconfirmed']){
    const source=workspace()
    const a=agent('m')
    source.agents=[{session:a.session,pane:a.pane,state:'done',outcome,turn:1555}]
    const row=assemble(sample({spaces:[source],agents:[a]})).snapshot.rows.find(r=>r.kind==='direct')
    assert.equal(row.turn.phase,'other')
  }
})
test('corrupt storage stays unavailable, invalid actions cannot write names, paths or arbitrary targets',async()=>{
  for(const damaged of [{},{rev:-1,pins:[],turns:{}},{rev:1,pins:[{id:'test',since:0}],turns:{}},
    {rev:0,pins:[],turns:{bad:{}}}])assert.throws(()=>readWatch(damaged))
  const {run}=router()
  const handlers={},store=new Map()
  const storage={get:async key=>store.get(key),set:async(k,v)=>store.set(k,v)}
  start({storage,panels:{handle:(name,f)=>handlers[name]=f,post(){}}},run)
  const s=await handlers['map.snapshot']()
  assert.ok(s.desk.available)
  assert.equal((await handlers['map.watch']({op:'add',id:'../bad',rev:0})).ok,false)
  assert.equal(store.size,0)
  const good=await handlers['map.watch']({op:'add',id:s.projects[0].id,rev:0,title:'MUST_NOT_LEAK'})
  assert.ok(good.ok);assert.equal(store.size,1)
  assert.ok(!JSON.stringify(store.get(WATCH_KEY)).match(/MUST_NOT_LEAK|示例|test\/only|pane-/))
  const copy=store.get(WATCH_KEY)
  assert.equal((await handlers['map.watch']({op:'remove',id:s.projects[0].id,rev:0})).code,'stale')
  assert.deepEqual(store.get(WATCH_KEY),copy)
  store.set(WATCH_KEY,{damaged:true})
  const missing=await handlers['map.snapshot']({force:true})
  assert.equal(missing.desk.available,false)
  assert.equal((await handlers['map.watch']({op:'add',rev:0,id:s.projects[0].id})).ok,false)
  assert.deepEqual(store.get(WATCH_KEY),{damaged:true})
})

test('refresh reconciles a marked line and bottom bar with no background listeners or outgoing messages',async()=>{
  const base=router(),handlers={},events={},commands={},store=new Map(),bar=[]
  const storage={get:async k=>store.get(k),set:async(k,v)=>store.set(k,v)}
  let finished=false
  async function run(args){
    const data=await base.run(args)
    if(finished&&args[0]==='agent')data.agents[1].state='done'
    if(finished&&args[0]==='worktree')Object.assign(data.worktrees[1].agents[0],{state:'done',mainAgent:{state:'done',outcome:'success',stateStartedAt:store.get(WATCH_KEY).pins[0].since+1}})
    return data
  }
  start({storage,panels:{handle:(k,f)=>handlers[k]=f,post(){}},events:{on:(k,f)=>events[k]=f},
    host:{call:async(k,p)=>{assert.equal(k,'statusBar.update');bar.push(p)}},
    commands:{register:(k,f)=>commands[k]=f}},run)
  const s=await handlers['map.snapshot']()
  const r=await handlers['map.watch']({op:'add',rev:0,id:s.workspaces[0].id})
  assert.deepEqual(r.snapshot.desk.unread,[])
  finished=true
  assert.deepEqual(Object.keys(events),[])
  await handlers['map.snapshot']({force:true})
  const next=(await handlers['map.snapshot']()).desk
  assert.deepEqual(next.unread,[s.workspaces[0].id])
  assert.equal(bar.filter(b=>b.tone==='success').length,1)
  assert.ok(!base.calls.some(c=>c.includes('open')||c.includes('send')))
  const cleared=await handlers['map.watch']({op:'readAll',rev:next.rev})
  assert.ok(cleared.ok);assert.deepEqual(cleared.snapshot.desk.unread,[])
  assert.equal(bar.at(-1).tone,'neutral')
})
test('return command verifies the original local instance and ignores arbitrary panel paths, duplicate presses and remote lookalikes',async()=>{
  const ctx={panel:{surface:'editor',contributionId:'canvas'}}
  let focused='w'
  const w={worktreeId:'w',worktreeInstanceId:'i',path:'/example',hostId:'local'}
  let inventory={worktrees:[w]},command,request
  const store=new Map(),calls=[]
  const host={storage:{get:async k=>store.get(k),set:async(k,v)=>store.set(k,v)},
    host:{call:async k=>{assert.equal(k,'workspace.readContext');return {workspaceId:focused}}},
    panels:{handle:(key,fn)=>{assert.equal(key,'map.entry');request=fn}},
    commands:{register:(key,fn)=>{assert.equal(key,'returnToMap');command=fn}}}
  const run=async args=>{
    if(args[0]==='plugin'&&args[1]==='list')return listing()
    calls.push(args)
    assert.notEqual(args[1],'show')
    if(args[1]==='ps')return inventory
    if(args[1]==='open')return args[3]==='--panel'?{pluginKey:'812344707.astercrew',panelId:'map'}:{pluginKey:'812344707.astercrew',editorId:'canvas'}
    throw Error()
  }
  const attach=()=>attachReturn(host,run,async p=>p+'/blank.aimap')
  const home=attach()
  await command()
  assert.deepEqual(calls.splice(0),[['plugin','open','812344707.astercrew','--panel','map']])
  assert.deepEqual(await request({}, {panel:{surface:'panel',contributionId:'map'}}),{ok:false,sidebar:true})
  assert.equal(calls.length,0)
  assert.equal((await request({path:'/evil'},{})).ok,false)
  focused='different'
  assert.equal((await request({},ctx)).ok,false)
  assert.equal(store.size,0)
  focused='worktree:w'
  assert.ok((await request({},ctx)).ok)
  focused='opaque-host-handle'
  inventory={worktrees:[{...w,isActive:true},{...w,worktreeId:'other',isActive:false}]}
  assert.ok((await request({},ctx)).ok)
  inventory={worktrees:[{...w,isActive:false}]}
  assert.equal((await request({},ctx)).ok,false)
  inventory={worktrees:[{...w,isActive:true},{...w,worktreeId:'other',isActive:true}]}
  assert.equal((await request({},ctx)).ok,false)
  inventory={worktrees:[{...w,isActive:true,hostId:'remote'}]}
  assert.equal((await request({},ctx)).ok,false)
  inventory={worktrees:[{...w,isActive:true}]}
  assert.equal(store.size,1);assert.match(store.get(HOME_KEY),/^[a-f0-9]{24}$/)
  const pos={tab:'desk',filter:'new',x:44,y:80,open:['../bad',keyOf('branch')],query:'PRIVATE',path:'/evil'}
  home.leave({position:pos},ctx)
  await Promise.all([command({path:'/evil'}),command()])
  const opens=()=>calls.filter(c=>c[0]==='plugin')
  assert.deepEqual(opens(),[['plugin','open','812344707.astercrew','--editor','/example/blank.aimap']])
  assert.deepEqual((await request({},ctx)).resume,locationOf(pos))
  assert.ok(!JSON.stringify(locationOf(pos)).match(/PRIVATE|evil|bad/))
  assert.equal((await request({},ctx)).resume,null)
  attach()
  for(const bad of [{worktrees:[w],truncated:true},{worktrees:[w,w]},{worktrees:[{...w,hostId:'other'}]},
    {worktrees:[{...w,worktreeInstanceId:'other'}]},{worktrees:[{...w,path:'/other'}]}]){
    inventory=bad
    await command()
  }
  assert.equal(opens().length,1)
  inventory={worktrees:[w]}
  await command()
  assert.equal(opens().length,2)
})


test('a workspace and its exact unread chat share a label while finished siblings remain ordinary',()=>{
  const {s,w,root,child,neighbour}=fixture()
  const initial=pin(s,w)
  root.turn={phase:'done',at:1050}
  neighbour.turn={phase:'done',at:1050}
  const result=reconcile(initial,s,null,1100)
  s.desk=result.view
  assert.deepEqual(s.desk.unread,[w.id])
  assert.deepEqual(s.desk.unreadRows,[root.id])
  for(const masked of [false,true]){
    const board=B.init(s,masked,G),legacy=G.build(s,{mask:masked,mode:'spaces',query:'',tag:'',status:'all'})
    for(const data of [board,legacy]){
      assert.ok(data.all.get(root.id).unread)
      assert.equal(data.all.get(child.id).unread,false)
      assert.equal(data.all.get(neighbour.id).unread,false)
    }
    assert.ok(legacy.all.get(w.id).unread)
    assert.ok(T.build(board).nodes.get(w.id).unread)
  }
  const ack=reconcile(result.state,s,{op:'read',rev:result.state.rev,id:w.id},1200)
  assert.deepEqual(ack.view.unreadRows,[])
  assert.deepEqual(ack.view.unread,[])
})

test('a rerun keeps an earlier unread reminder visible without making it a current F2 destination',()=>{
  const {s,w,root}=fixture()
  const initial=pin(s,w)
  root.turn={phase:'done',at:1050}
  const done=reconcile(initial,s,null,1100)
  root.status='attention'
  root.turn={phase:'working',at:1200}
  const active=reconcile(done.state,s,null,1210)
  s.desk=active.view
  const d=B.init(s,false,G),row=d.all.get(root.id),n=T.build(d).nodes.get(w.id)
  assert.equal(row.status,'attention')
  assert.ok(row.running&&row.unread&&n.running&&n.unread)
  assert.deepEqual(active.completed,[])
  const ack=reconcile(active.state,s,{op:'read',id:w.id,rev:active.state.rev},1220)
  s.desk=ack.view
  const updated=makeTree(s).nodes.get(w.id)
  assert.ok(updated.running&&!updated.unread)
})

test('one owner with two unread chats has one owner signal and keeps it until the last chat is read',()=>{
  const {s,w,root,child}=fixture()
  const initial=pin(s,w)
  root.turn={phase:'done',at:1030}
  child.turn={phase:'done',at:1060}
  const done=reconcile(initial,s,null,1100)
  assert.deepEqual(done.view.unread,[w.id])
  assert.deepEqual(new Set(done.view.unreadRows),new Set([root.id,child.id]))
  const first=reconcile(done.state,s,{op:'readOne',id:root.id,spaceId:w.id,at:1030,rev:done.state.rev},1110)
  assert.deepEqual(first.view.unread,[w.id])
  assert.deepEqual(first.view.unreadRows,[child.id])
  const all=reconcile(first.state,s,{op:'readAll',rev:first.state.rev},1111)
  assert.deepEqual(all.view.unread,[])
  assert.deepEqual(all.view.unreadRows,[])
})


test('the separate-window guide rechecks the registered map, prevents duplicates and never replays a previous jump',async()=>{
  const ctx={panel:{surface:'editor',contributionId:'canvas'}}
  const side={panel:{surface:'panel',contributionId:'map'}}
  const w={worktreeId:'project',worktreeInstanceId:'instance',path:'/sample',hostId:'local',isActive:true}
  const calls=[],posts=[],data=new Map(),handlers={}
  let inventory={worktrees:[w]},available=true,busy=false
  const orca={
    storage:{get:k=>data.get(k),set:(k,v)=>data.set(k,v)},
    panels:{handle:(k,f)=>handlers[k]=f,post:k=>posts.push(k)},
    commands:{register:()=>{}}
  }
  const path='/sample/blank.aimap'
  const run=async args=>{
    if(args[1]==='ps')return inventory
    if(args[0]==='plugin'&&args[1]==='list')return listing()
    calls.push(args)
    return {pluginKey:'812344707.astercrew',editorId:'canvas'}
  }
  const mount=()=>attachReturn(orca,run,async root=>root===w.path&&available?path:null,()=>busy)
  const home=mount()
  available=false
  assert.equal((await home.showEditor(side)).ok,false)
  available=true
  assert.equal((await home.showEditor(ctx)).code,'invalid')
  assert.equal((await home.showEditor({panel:{surface:'panel',contributionId:'other'}})).code,'invalid')
  assert.deepEqual(calls,[])
  assert.ok((await handlers['map.entry']({},ctx)).ok)
  home.leave({position:{tab:'desk',x:45,y:120}},ctx)
  const [first,second]=await Promise.all([home.showEditor(side),home.showEditor(side)])
  assert.deepEqual(first,{ok:true})
  assert.equal(second.ok,false)
  assert.deepEqual(calls,[['plugin','open','812344707.astercrew','--editor',path]])
  assert.equal((await handlers['map.entry']({},ctx)).resume,null)
  assert.deepEqual(posts,[])
  const fresh=mount()
  for(const bad of [{worktrees:[{...w,hostId:'other'}]},{worktrees:[{...w,worktreeInstanceId:'new'}]},
    {worktrees:[{...w,isArchived:true}]},{worktrees:[{...w,botHome:true}]},
    {worktrees:[w],truncated:true},{worktrees:[w,w]}]){
    inventory=bad
    assert.equal((await fresh.showEditor(side)).ok,false)
  }
  inventory={worktrees:[w]}
  available=false
  assert.equal((await fresh.showEditor(side)).ok,false)
  busy=true;available=true
  assert.equal((await fresh.showEditor(side)).ok,false)
  assert.equal(calls.length,1)
  busy=false
  assert.equal((await fresh.showEditor(side)).ok,true)
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0],calls[1])
})

test('first sidebar launch checks a single active local workspace and only the editor may register it',async()=>{
  const w={worktreeId:'w',worktreeInstanceId:'i',hostId:'local',isActive:true,path:'/sample'}
  const ctx={panel:{surface:'panel',contributionId:'map'}}
  const handlers={},stored=new Map(),lookups=[],opened=[]
  const orca={storage:{get:k=>stored.get(k),set:(k,v)=>stored.set(k,v)},
    panels:{handle:(k,fn)=>handlers[k]=fn}}
  let inventory
  const run=async a=>{
    if(a[1]==='ps')return inventory
    if(a[0]==='plugin'&&a[1]==='list')return listing()
    opened.push(a)
    return {pluginKey:'812344707.astercrew',editorId:'canvas'}
  }
  const home=attachReturn(orca,run,async p=>{lookups.push(p);return p+'/blank.aimap'})
  const foreign={...w,path:'/other',worktreeId:'other',address:{environment:'remote'}}
  for(const worktrees of [[],[foreign],[w,foreign],[{...w,isActive:false}],
    [{...w,isArchived:true}],[{...w,botHome:true}],[{...w,worktreeInstanceId:''}]]){
    inventory={worktrees}
    assert.equal((await home.showEditor(ctx)).ok,false)
  }
  inventory={worktrees:[w],truncated:true}
  assert.equal((await home.showEditor(ctx)).ok,false)
  assert.deepEqual(lookups,[])
  assert.deepEqual(opened,[])
  inventory={worktrees:[w,{...foreign,isActive:false}]}
  assert.ok((await home.showEditor(ctx)).ok)
  assert.deepEqual(lookups,['/sample'])
  assert.deepEqual(opened,[['plugin','open','812344707.astercrew','--editor','/sample/blank.aimap']])
  assert.equal(stored.size,0)
  assert.ok((await handlers['map.entry']({},{panel:{surface:'editor',contributionId:'canvas'}})).ok)
  assert.ok(stored.has(HOME_KEY))
  inventory={worktrees:[{...w,worktreeInstanceId:'different'}]}
  assert.equal((await home.showEditor(ctx)).ok,false)
  assert.equal(opened.length,1)
})
