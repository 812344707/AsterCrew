import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {readLayout,changeLayout} from './layout.mjs'
import {attachCanvas,CANVAS_KEY} from './canvas.mjs'
import {locationOf} from './return-map.mjs'
import {assemble,keyOf} from './model.mjs'
import {sample,workspace,bot,agent} from './fixtures.mjs'
import {reconcile,readWatch} from './watch.mjs'
const load=createRequire(import.meta.url)
const T=load('../ui/tree-data.js'),O=load('../ui/overview-data.js')
const B=load('../ui/board-data.js'),G=load('../ui/group.js')
const src=f=>readFileSync(new URL('../ui/'+f,import.meta.url),'utf8')
function fixture(mask=false){
  const a=workspace(),b=workspace('child'),c=workspace('leaf')
  b.parent=a.wid;b.parentInstance=a.instance
  c.parent=b.wid;c.parentInstance=b.instance
  const agents=[agent('A0','home','working'),agent('A1','home'),agent('first'),agent('second','child'),agent('third','leaf')]
  const bots=[bot('A',2),bot('B',0)]
  const {snapshot:s}=assemble(sample({spaces:[a,b,c,workspace('z','Q')],agents,bots}))
  const [A,BotB]=s.bots,[main,child,leaf]=s.workspaces
  const project=s.projects[0]
  const r=s.rows.find(x=>x.kind==='chat')
  s.frequency={ok:true,days:Array.from({length:30},(_,i)=>i+1),chats:{[r.id]:{daily:[[29,4,5]]}}}
  s.schedules={ok:true,chats:{[r.id]:'active'}}
  s.desk={pins:[project.id,child.id,A.id],unread:[A.id,leaf.id]}
  const tree=T.build(B.init(s,mask,G),7,true,{bots:true})
  return {tree,s,project,main,child,leaf,A,BotB}
}
test('one overview tab, three scopes, no conversation cards or duplicate Bots',()=>{
  const {tree,s}=fixture()
  const types=scope=>T.layout(tree,{scope,level:'all'}).boxes.map(b=>b.n.kind)
  const all=types('all')
  assert.equal(all.length,s.projects.length+s.bots.length+s.workspaces.length)
  assert.equal(all.filter(k=>k==='bot').length,2)
  assert.deepEqual(types('bots'),['bot','bot'])
  assert.ok(types('projects').every(k=>['project','space'].includes(k)))
  assert.equal(T.layout(tree,{scope:'projects',query:'助手 A'}).empty,true)
  assert.equal(T.layout(tree,{scope:'bots',query:'工作区'}).empty,true)
  assert.equal(T.layout(tree,{scope:'bots',focus:s.projects[0].id}).hub.n.kind,'root')
  assert.doesNotMatch(src('index.html'),/id="treeTab"/)
  for(const tab of ['overviewTab','deskTab','statusTab'])assert.ok(src('index.html').includes('id="'+tab+'"'))
})
test('Bot icons summarize only their own chats, one card with running, unread and timer',()=>{
  const {tree,A,BotB}=fixture()
  const n=tree.nodes.get(A.id)
  assert.equal(n.running,true);assert.equal(n.unread,true)
  assert.equal(n.total,4);assert.equal(n.timer,'active')
  assert.equal(n.ownEntries.length,2)
  assert.equal(tree.nodes.get(BotB.id).entries.length,0)
  assert.deepEqual(T.layout(tree,{scope:'all',timed:true}).boxes.map(b=>b.n.id),[A.id])
  assert.equal(tree.projects[0].entries.some(r=>r.row.kind==='chat'),false)
})
test('compact bookmarks exclude every path and inherited descendant, retain direct Bot and pin order',()=>{
  const {tree,s,main,child,leaf,A}=fixture()
  const ids=[...s.desk.pins,child.id,'missing']
  const list=(q,filter)=>O.marked(tree,ids,q,filter).map(n=>n.id)
  assert.deepEqual(list(),[child.id,A.id])
  assert.deepEqual(list('助手'),[A.id])
  assert.deepEqual(list('','running'),[A.id])
  assert.deepEqual(list('','unread'),[A.id])
  assert.ok(O.selection(tree,ids).has(main.id)&&O.selection(tree,ids).has(leaf.id))
  assert.equal(O.marked(tree,[s.projects[0].id]).length,0)
})
test('privacy masking applies to flat bookmarks, tags, search and Bot names',()=>{
  const {tree,s}=fixture(true)
  const labels=O.marked(tree,s.desk.pins).map(n=>n.label)
  assert.ok(labels.every(v=>/^(工作区|Bot) [A-Z]+$/.test(v)))
  assert.equal(T.layout(tree,{query:'助手'}).empty,true)
  assert.equal(O.marked(tree,s.desk.pins,'child').length,0)
  for(const n of tree.nodes.values())assert.ok(!n.workspaceId&&!n.canBranch&&!n.branch&&!n.defaultBranch)
})
test('a dragged card stays at world coordinates, wires and fit bounds follow while ownership stays unchanged',()=>{
  const {tree,child,main}=fixture()
  const opts={level:'all',width:1200}
  const base=T.layout(tree,opts)
  const positions={[child.id]:[777.2,-585.1]}
  const plan=T.layout(tree,{...opts,positions})
  const at=plan.visible.get(child.id)
  assert.equal(at.x,777.2);assert.equal(at.y,-585.1)
  assert.equal(at.n.parent,main.id)
  assert.ok(plan.minY<=at.y-at.h/2&&plan.minX+plan.width>=at.x+at.w/2-1e-8)
  const wire=p=>p.wires.find(l=>l.to===child.id)
  assert.notEqual(wire(base).d,wire(plan).d)
  assert.equal(wire(plan).stroke,wire(base).stroke)
  const origin=plan.visible.get(main.id)
  at.x=origin.x;at.y=origin.y+510
  T.reflow(plan)
  assert.equal(wire(plan).d,T.curve(origin,at))
  assert.ok(wire(plan).d.endsWith(`${at.x} ${at.y-at.h/2}`))
  assert.equal(T.layout(tree,{...opts,positions,width:310}).visible.get(child.id).x,777.2)
})
test('saved points are independent by mode, reset affects only the requested map',()=>{
  const {s,A,main}=fixture()
  let p=readLayout()
  const save=patch=>p=changeLayout(p,s,{...patch,rev:p.rev},'editor').next
  for(const [scope,id] of [['all',A.id],['projects',main.id],['bots',A.id]])save({op:'move',scope,id,x:-3.14,y:44.568})
  save({op:'move',id:main.id,scope:'all',x:12,y:8})
  assert.deepEqual(readLayout(p),p)
  assert.deepEqual(p.bots[A.id],[-3.1,44.6])
  save({op:'reset',scope:'all'})
  assert.deepEqual(p.all,{})
  assert.equal(Object.keys(p.bots).length,1)
  assert.equal(Object.keys(p.projects).length,1)
  assert.doesNotMatch(JSON.stringify(p),/助手|工作区|test\/only|repo-|instance-/)
})
test('reject unknown IDs, conversations, invalid scopes, nonfinite points and stale revisions',()=>{
  const {s,A,child}=fixture(),p=readLayout()
  const base={op:'move',scope:'all',rev:0,x:2,y:5,id:A.id}
  for(const edit of [{id:'all'},{id:'__proto__'},{scope:'__proto__'},{scope:'projects'},{scope:'bots',id:child.id},
    {id:keyOf('bot','unknown')},{id:s.rows[0].id},{y:Infinity},{x:null},{x:'4'},{x:1e7},{op:'erase'}])
    assert.equal(changeLayout(p,s,{...base,...edit},'panel').code,'invalid')
  assert.equal(changeLayout(p,s,{...base,rev:2},'panel').code,'stale')
  assert.equal(changeLayout(p,s,base,'foreign').code,'invalid')
  assert.throws(()=>readLayout({...p,all:{[A.id]:[NaN,2]}}))
  assert.throws(()=>readLayout({...p,bots:{path:[20,11]}}))
  assert.throws(()=>readLayout({...p,scope:{panel:'all',editor:'__proto__'}}))
  assert.deepEqual(readLayout({...p,extra:'ignore'}),p)
})
test('panel starts compact, editor hierarchical and each remembers its own scope and desk settings',()=>{
  const {s}=fixture()
  let p=readLayout()
  assert.deepEqual(p.desk,{editor:'hierarchy',panel:'compact'})
  p=changeLayout(p,s,{op:'desk',mode:'hierarchy',rev:0},'panel').next
  p=changeLayout(p,s,{op:'scope',scope:'bots',rev:1},'editor').next
  assert.deepEqual(p.scope,{editor:'bots',panel:'all'})
  assert.deepEqual(p.desk,{editor:'hierarchy',panel:'hierarchy'})
  assert.equal(locationOf({tab:'desk',compact:true}).compact,true)
  const v=locationOf({tab:'tree',scope:'bots',x:-42,y:-15,query:'private'})
  assert.equal(v.x,-42);assert.equal(v.scope,'bots');assert.ok(!('query' in v))
})
test('layout writes are serialized, scoped to actual surfaces and recover safely from storage failures',async()=>{
  const {s,A}=fixture(),db=new Map(),handlers={},events=[]
  const orca={storage:{get:async k=>db.get(k),set:async(k,v)=>db.set(k,v)},
    panels:{handle:(k,f)=>handlers[k]=f,post:(k,v)=>events.push([k,v])}}
  const read=attachCanvas(orca,()=>s)
  const write=handlers['map.layout']
  const edit={op:'move',rev:0,scope:'bots',id:A.id,x:20,y:1,path:'ignored'}
  const ctx={panel:{surface:'panel',contributionId:'map'}}
  assert.equal((await write(edit,{})).code,'invalid')
  assert.equal((await write(edit,{panel:{surface:'editor',contributionId:'map'}})).code,'invalid')
  const [a,b]=await Promise.all([write(edit,ctx),write(edit,ctx)])
  assert.equal(a.ok,true);assert.equal(b.code,'stale')
  assert.deepEqual(s.layout,await read())
  assert.equal(events.length,1)
  assert.deepEqual([...db.keys()],[CANVAS_KEY])
  assert.ok(!JSON.stringify(events).includes('ignored'))
  db.set(CANVAS_KEY,{layout:{rev:-1},drawings:{}})
  assert.equal((await read()).unavailable,true)
  assert.equal((await write(edit,ctx)).code,'storage')
  assert.deepEqual(db.get(CANVAS_KEY).layout,{rev:-1})
})
test('explicit Bot pins never inherit a project or include unmarked Bot sessions',()=>{
  const {s,A,project}=fixture()
  for(const row of s.rows)row.turn={phase:'working',at:5}
  const a=reconcile(readWatch(),s,{op:'add',id:project.id,rev:0},50)
  const botRows=s.rows.filter(r=>r.kind==='chat')
  assert.ok(botRows.every(r=>!a.state.turns[r.id]))
  const b=reconcile(a.state,s,{op:'add',id:A.id,rev:a.state.rev},100)
  botRows[0].turn={phase:'done',at:101}
  const c=reconcile(b.state,s,null,110)
  assert.deepEqual(c.view.unread,[A.id])
  assert.deepEqual(c.completed,[{spaceId:A.id,id:botRows[0].id,at:101}])
  const d=reconcile(c.state,s,{op:'read',id:A.id,rev:c.state.rev},115)
  assert.deepEqual(d.view.unread,[])
  const e=reconcile(d.state,s,{op:'remove',id:A.id,rev:d.state.rev},117)
  assert.ok(botRows.every(r=>!e.state.turns[r.id]))
})
test('readPinned acknowledges only explicit spaces and Bots, leaving inherited rows unread',()=>{
  const {s,A,child,project,main,leaf}=fixture()
  for(const row of s.rows)row.turn={phase:'working',at:10}
  let state=readWatch()
  for(const id of [project.id,A.id,child.id])state=reconcile(state,s,{op:'add',id,rev:state.rev},40).state
  for(const row of s.rows)row.turn={phase:'done',at:65}
  const a=reconcile(state,s,null,70)
  assert.deepEqual(new Set(a.view.unread),new Set([main.id,child.id,leaf.id,A.id]))
  const b=reconcile(a.state,s,{op:'readPinned',rev:a.state.rev},75)
  assert.deepEqual(new Set(b.view.unread),new Set([main.id,leaf.id]))
})

test('automatic layout yields to saved points, including after reopening collapsed branches at another width',()=>{
  const {tree,child,main,A}=fixture()
  const base=T.layout(tree,{level:'all',width:1150})
  const pos=base.visible.get(A.id)
  const positions={[child.id]:[pos.x,pos.y]}
  const plan=T.layout(tree,{level:'all',width:1150,positions})
  assert.equal(plan.visible.get(child.id).y,pos.y)
  assert.ok(Math.abs(plan.visible.get(A.id).y-pos.y)>=pos.h)
  const narrow=T.layout(tree,{positions,width:320})
  assert.equal(narrow.visible.get(child.id).x,pos.x)
  assert.equal(narrow.visible.get(child.id).y,pos.y)
  assert.equal(T.layout(tree,{positions,width:320,shut:new Set([main.id])}).visible.has(child.id),false)
  assert.equal(T.layout(tree,{positions,width:320,level:'projects'}).visible.has(child.id),false)
})

test('43-card overview has no central title, uses two Bot columns and preserves project to workspace links',()=>{
  const bots=Array.from({length:21},(_,i)=>bot('b'+i,0))
  const spaces=Array.from({length:11},(_,i)=>workspace('w'+i,'p'+i))
  const s=assemble(sample({bots,spaces})).snapshot
  const tree=T.build(B.init(s,false,G),7,true,{bots:true})
  const plan=T.layout(tree,{width:1440})
  assert.equal(plan.boxes.length,43)
  assert.equal(plan.wires.length,11)
  const right=plan.boxes.filter(b=>b.n.kind==='bot')
  assert.equal(new Set(right.map(b=>b.x)).size,2)
  assert.ok(right.every(b=>b.frequency&&!plan.wires.some(w=>w.to===b.n.id)))
  assert.ok(plan.wires.every(w=>plan.visible.get(w.from).n.kind==='project'&&plan.visible.get(w.to).n.kind==='space'))
  assert.ok(plan.width<1440&&plan.height<710)
  for(const [i,a] of plan.boxes.entries())for(const b of plan.boxes.slice(0,i)){
    assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2||Math.abs(a.y-b.y)>=(a.h+b.h)/2)
  }
})

test('legacy heading coordinates have no visual footprint and real coordinates survive every mode',()=>{
  const {tree,A,main,project}=fixture()
  const saved=readLayout()
  for(const scope of ['all','projects','bots']){
    const id=scope==='bots'?A.id:main.id
    saved[scope]={[id]:[415,-165],all:[-12000,9000]}
    const positions=readLayout(saved)[scope]
    const p=T.layout(tree,{scope,positions,level:'all'})
    const q=T.layout(tree,{scope,positions:{[id]:positions[id]},level:'all'})
    assert.deepEqual(p.boxes.map(b=>[b.n.id,b.x,b.y]),q.boxes.map(b=>[b.n.id,b.x,b.y]))
    assert.equal(p.visible.has('all'),false)
    assert.equal(p.visible.get(id).x,415)
    assert.equal(p.visible.get(id).y,-165)
    assert.equal(p.width,q.width);assert.equal(p.height,q.height)
    assert.ok(p.wires.every(w=>p.visible.has(w.from)&&p.visible.has(w.to)))
    assert.ok(p.boxes.every(b=>b.n.kind!=='root'))
  }
  const focused=T.layout(tree,{focus:project.id,level:'all'})
  assert.equal(focused.visible.get(project.id),focused.hub)
  assert.ok(focused.wires.some(w=>w.from===project.id&&w.to===main.id))
})
test('empty scopes and searches have safe bounds without a placeholder title card',()=>{
  const {tree}=fixture()
  for(const width of [320,1400])for(const scope of ['all','projects','bots']){
    const p=T.layout(tree,{scope,width,query:'does-not-exist'})
    assert.equal(p.empty,true)
    assert.deepEqual(p.boxes,[]);assert.deepEqual(p.wires,[])
    assert.ok([p.minX,p.minY,p.width,p.height,p.hub.x,p.hub.y].every(Number.isFinite))
    assert.ok(p.width>0&&p.height>0)
  }
})

test('project and workspace names survive collection and search past character 140, distinct Git names show once',()=>{
  const repo='长项目'.repeat(50)+'项目末尾',title='工作区'.repeat(50)+'工作区末尾'
  const ref='feature/'+'test'.repeat(40)+'-branch-end'
  const a={...workspace('w',repo),name:title,branch:'refs/heads/'+ref}
  const b={...workspace('two',repo),name:'fix/相同',branch:'refs/heads/fix/相同'}
  const record={...agent('one'),title:'T'.repeat(190)}
  const {snapshot:s}=assemble(sample({spaces:[a,b],bots:[],agents:[record]}))
  assert.equal(s.projects[0].name,repo)
  assert.equal(s.workspaces[0].title,title)
  assert.equal(s.rows[0].title.length,140)
  const tree=T.build(B.init(s,false,G)),masked=T.build(B.init(s,true,G))
  const [one,two]=s.workspaces
  assert.equal(tree.nodes.get(one.id).label,title)
  assert.equal(T.branchLabel(tree.nodes.get(one.id)),ref)
  assert.equal(T.branchLabel(tree.nodes.get(two.id)),'')
  assert.equal(T.branchLabel(masked.nodes.get(one.id)),'')
  for(const [query,id] of [['项目末尾',s.projects[0].id],['工作区末尾',one.id],['BrAnCh-EnD',one.id],['fix/相同',two.id]]){
    assert.deepEqual([...T.find(tree,query).matches],[id])
    assert.equal(T.find(masked,query).matches.size,0)
  }
  const match=T.layout(tree,{scope:'projects',query:'branch-end'})
  assert.deepEqual(match.boxes.map(b=>b.n.id),[s.projects[0].id,one.id])
})

test('reading a local branch label does not permit writes when branch creation is unavailable',()=>{
  const rows=['main','topic/sub','HEAD','--bad','feature/../unsafe','unrelated','remote'].map((branch,i)=>({
    ...workspace('w'+i),branch,...[{}, {repoId:null}, {}, {}, {}, {workspaceKind:'folder'}, {hostId:'other'}][i]
  }))
  for(const spacesTruncated of [false,true]){
    const {snapshot:s,createTargets}=assemble(sample({spaces:rows,spacesTruncated}))
    assert.deepEqual(s.workspaces.map(w=>w.branch||''),['main','topic/sub','','','','',''])
    for(const w of spacesTruncated?s.workspaces:[s.workspaces[1],...s.workspaces.slice(-2)]){
      assert.equal(w.canBranch,false)
      assert.ok(!createTargets.has(w.id))
    }
  }
})

test('automatic rows respect measured text, fit deep subtrees on the sidebar and preserve custom anchors',()=>{
  const {tree,project,main,child,leaf}=fixture()
  const path=[project,main,child,leaf]
  const medium={width:710,height:734,scope:'projects',level:'all'}
  const cap=T.layout(tree,medium).nameWidth
  const actual=new Map(path.map(n=>[n.id,{w:cap,h:90}]))
  const measured=T.layout(tree,{...medium,sizes:actual})
  assert.ok(measured.width*.68<=medium.width-60)
  const sizes=new Map(path.map((n,i)=>[n.id,{w:256,h:89+i*14}]))
  for(const width of [340,1090,1549]){
    const opts={width,height:710,scope:'projects',sizes,level:'all'}
    const plan=T.layout(tree,opts)
    for(const [id,wh] of sizes){
      const b=plan.visible.get(id)
      assert.equal(b.h,wh.h);assert.equal(b.w,wh.w)
    }
    for(const [i,a] of plan.boxes.entries())for(const b of plan.boxes.slice(0,i)){
      assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2||Math.abs(a.y-b.y)>=(a.h+b.h)/2)
    }
    for(const w of plan.wires){
      const a=plan.visible.get(w.from),b=plan.visible.get(w.to)
      assert.equal(b.n.parent,a.n.id)
      assert.doesNotMatch(w.d,/NaN|Infinity/)
      if(width<675)assert.ok(b.y-b.h/2>a.y+a.h/2)
    }
    if(width<675){
      assert.ok(plan.width<=width-30)
      const focused=T.layout(tree,{...opts,focus:main.id})
      assert.ok(focused.width<=width-30&&focused.visible.get(leaf.id).y>focused.hub.y)
    }
    const saved=T.layout(tree,{...opts,positions:{[leaf.id]:[372,-457]}})
    const moved=saved.visible.get(leaf.id)
    assert.equal(moved.x,372);assert.equal(moved.y,-457)
    assert.equal(saved.visible.get(project.id).side,plan.visible.get(project.id).side)
    assert.equal(saved.wires.find(w=>w.to===leaf.id).d,T.curve(saved.visible.get(child.id),moved))
  }
})

test('two wide project trees use spare screen height when that improves label readability',()=>{
  const spaces=['A','B'].flatMap(r=>{
    const a=workspace('root-'+r,r),b=workspace('fork-'+r,r)
    return [a,{...b,parent:a.wid,parentInstance:a.instance}]
  })
  const s=assemble(sample({spaces,bots:[]})).snapshot
  const tree=T.build(B.init(s,false,G))
  const sizes=new Map([...tree.nodes.keys()].map(id=>[id,{w:320,h:70}]))
  const opts={width:1280,sizes,level:'all'}
  const wide=T.layout(tree,opts),packed=T.layout(tree,{...opts,height:700})
  assert.ok(wide.width>opts.width&&packed.width<opts.width)
  assert.equal(packed.wires.length,wide.wires.length)
  assert.deepEqual(new Set(packed.visible.keys()),new Set(wide.visible.keys()))
  assert.ok(packed.height>wide.height&&packed.height<700)
})


test('the overview waits for late shadow styles before measuring even with an unchanged window width',()=>{
  const {watchMapStyles}=load('../ui/tree.js')
  const cached=Object.assign(new EventTarget(),{sheet:{}})
  const board=new EventTarget(),tree=new EventTarget()
  let renders=0
  const root={querySelectorAll:q=>{
    assert.equal(q,'link[rel="stylesheet"]')
    return [cached,board,tree]
  }}
  const ready=watchMapStyles(root,()=>renders++)
  assert.equal(ready(),false)
  cached.dispatchEvent(new Event('load'))
  tree.dispatchEvent(new Event('load'))
  assert.equal(ready(),false)
  assert.equal(renders,0)
  board.dispatchEvent(new Event('load'))
  assert.equal(ready(),true)
  board.dispatchEvent(new Event('load'))
  assert.equal(renders,1)
  const warm=watchMapStyles({querySelectorAll:()=>[cached]},()=>renders++)
  assert.equal(warm(),true)
  assert.equal(renders,1)
  const fallback=watchMapStyles({querySelectorAll:()=>[tree]},()=>renders++)
  tree.dispatchEvent(new Event('error'))
  assert.equal(fallback(),true)
  assert.equal(renders,2)
})


test('desk filter counts include direct Bots, respect search and ignore unmarked context ancestors',()=>{
  const {tree,main,child,leaf,A,BotB}=fixture()
  const ids=[child.id,A.id]
  const counts=(compact,query='')=>O.statusCounts(tree,ids,compact,query,T)
  tree.nodes.get(main.id).running=true
  tree.nodes.get(BotB.id).running=true
  tree.nodes.get(child.id).branch='topic/desk-state'
  tree.nodes.get(child.id).running=true
  tree.nodes.get(leaf.id).running=true
  assert.deepEqual(counts(true),{running:2,unread:1})
  assert.deepEqual(counts(false),{running:3,unread:2})
  assert.deepEqual(counts(true,'desk-state'),{running:1,unread:0})
  assert.deepEqual(counts(false,'desk-state'),{running:2,unread:1})
  assert.deepEqual(counts(true,'助手 A'),{running:1,unread:1})
  assert.deepEqual(counts(true,'missing'),{running:0,unread:0})
  for(const query of ['','助手','desk-state']){
    for(const status of ['running','unread']){
      assert.equal(O.marked(tree,ids,query,status).length,counts(true,query)[status])
    }
  }
})
test('visible labels cover both states at once and never mark a plain finished item as unread',()=>{
  const {mapStates}=load('../ui/board.js')
  for(const running of [false,true])for(const unread of [false,true]){
    const text=mapStates({running,unread,label:'private-title',status:'done'})
    assert.equal(text.includes('工作中'),running)
    assert.equal(text.includes('已完成未读'),unread)
    assert.equal(text.includes('private-title'),false)
    assert.equal(text.includes('<button'),false)
  }
  assert.equal(mapStates({status:'done'}),'')
  assert.match(src('overview.js'),/mapStates\(\{running:working,unread:done\}\)/)
  assert.match(src('overview.js'),/mapStates\(n\)/)
  assert.match(src('tree.js'),/mapStates\(n\)/)
  assert.match(src('states.css'),/@media\(prefers-color-scheme:dark\)/)
})
test('variable-height Bot badges and workspace status lines leave each row clear',()=>{
  const bots=Array.from({length:30},(_,i)=>bot('bot-'+i,0))
  const s=assemble(sample({bots})).snapshot
  const tree=T.build(B.init(s,false,G),7,true,{bots:true})
  const sizes=new Map(s.bots.map((bot,i)=>[bot.id,{h:i%3===0?78:38,w:188}]))
  const plan=T.layout(tree,{scope:'bots',sizes,width:1460,height:900})
  assert.equal(plan.boxes.length,30)
  for(const [i,a] of plan.boxes.entries())for(const b of plan.boxes.slice(i+1)){
    assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2||Math.abs(a.y-b.y)>=(a.h+b.h)/2)
  }
  const {tree:t,leaf}=fixture()
  const list=O.layout(t,T,{height:200,width:320,full:true,showStatus:n=>n.unread})
  assert.ok(list.byId.has(leaf.id)&&list.cardHeight>=54&&list.step>=list.cardHeight+8)
})


test('selecting a full hashtag keeps exact owners distinct from longer tags, names and free text',()=>{
  const {s,A,BotB,project}=fixture()
  A.tags=['研究 A','周报']
  BotB.tags=['研究 ABC','周报备份']
  BotB.name='#周报'
  project.tags=['研究 A']
  const tree=T.build(B.init(s,false,G),7,true,{bots:true})
  const ids=[A.id,BotB.id]
  assert.deepEqual([...T.find(tree,'#周报').matches],[A.id])
  assert.deepEqual(new Set(T.find(tree,'＃研究　ａ').matches),new Set([A.id,project.id]))
  assert.deepEqual(T.layout(tree,{query:'#研究 A',scope:'bots'}).boxes.map(b=>b.n.id),[A.id])
  assert.deepEqual(T.layout(tree,{query:'#研究 A',scope:'projects'}).boxes.map(b=>b.n.id),[project.id])
  assert.deepEqual(O.marked(tree,ids,'#研究 A').map(n=>n.id),[A.id])
  assert.deepEqual(O.marked(tree,ids,'研究').map(n=>n.id),ids)
  assert.equal(O.statusCounts(tree,ids,true,'#周报',T).unread,1)
  assert.ok(O.layout(tree,T,{query:'#研究 A',full:true}).boxes.some(b=>b.n.kind==='space'))
  const masked=T.build(B.init(s,true,G),7,true,{bots:true})
  assert.equal(T.find(masked,'#研究 A').matches.size,0)
  assert.deepEqual(O.marked(masked,ids,'#周报'),[])
})
test('card tags have their own safe, pressed buttons including a previously folded tag',()=>{
  const {renderMapTags}=load('../ui/board.js')
  const n={id:'x',name:'标注 <A>',tags:['标签一','标签二','A&B "选择"','<样例>']}
  const selected=renderMapTags(n,'#a&b "选择"',false,false,G)
  assert.match(selected,/data-card-tag="A&amp;B &quot;选择&quot;" aria-pressed="true"/)
  assert.match(selected,/data-more-tags="x".*>\+2<\/button>/)
  assert.equal((selected.match(/aria-pressed="true"/g)||[]).length,1)
  assert.doesNotMatch(selected,/data-(?:visit|ov-visit|pc-pin|pc-read|detail)|<A>|标签二/)
  assert.deepEqual(G.visibleTags(n.tags,'标签二',1),['标签二'])
  const full=renderMapTags(n,'',true,false,G)
  assert.equal((full.match(/data-card-tag=/g)||[]).length,4)
  assert.match(full,/&lt;样例&gt;/)
  assert.doesNotMatch(full,/aria-pressed="true"|data-more-tags|<样例>/)
  assert.equal(renderMapTags(n,'',true,true,G),'')
  assert.equal(renderMapTags({...n,tags:[]},'',false,false,G),'')
})
test('rapid Bot and workspace picks wait for the previous write, preserving order and avoiding a double toggle',async()=>{
  const {createPinQueue}=load('../ui/board.js')
  const desk={pins:['remove'],available:true,rev:6}
  const writes=[]
  let saving=false
  const queue=createPinQueue(()=>desk,async request=>{
    assert.equal(saving,false)
    saving=true
    await Promise.resolve()
    writes.push(request)
    if(request.op==='add')desk.pins.push(request.id)
    else desk.pins=desk.pins.filter(id=>id!==request.id)
    desk.rev++
    saving=false
    return {ok:true}
  },()=>{})
  const first=queue.set('bot','add'),dup=queue.set('bot','add')
  assert.equal(dup,first)
  const jobs=[first,queue.set('child','add'),queue.set('remove','remove')]
  assert.ok(queue.has('child'))
  assert.ok((await Promise.all(jobs)).every(result=>result.ok))
  assert.deepEqual(desk.pins,['bot','child'])
  assert.deepEqual(writes.map(w=>[w.id,w.rev]),[['bot',6],['child',7],['remove',8]])
  assert.equal(queue.has('child'),false)
})
test('failed picks do not poison the queue or silently turn into a read operation',async()=>{
  const {createPinQueue}=load('../ui/board.js')
  let desk={pins:[],available:true,rev:2}
  const writes=[]
  const queue=createPinQueue(()=>desk,async({id})=>{
    writes.push(id)
    if(id==='bad')throw new Error('simulated failure')
    if(id==='stale')return {ok:false,code:'stale'}
    desk=null
    return {ok:true}
  },()=>{})
  const jobs=['bad','stale','good','hidden'].map(id=>queue.set(id,'add'))
  jobs.unshift(queue.set('read','read'))
  const result=await Promise.all(jobs)
  assert.deepEqual(result.map(r=>r.code||'ok'),['invalid','storage','stale','ok','invalid'])
  assert.deepEqual(writes,['bad','stale','good'])
  assert.equal(queue.has('bad'),false)
})

test('long Bot names stay distinct past 140 characters, including in the picker and desk, and disappear when masked',()=>{
  const prefix='跨项目团队'.repeat(31)
  const bots=['甲组终点','乙组终点'].map((end,i)=>({...bot('long-'+i),name:prefix+end}))
  bots[0].chats[0].title=prefix+'preview'
  const {snapshot:s,routes}=assemble(sample({bots}))
  assert.deepEqual(s.bots.map(b=>b.name),bots.map(b=>b.name))
  assert.equal(s.rows[0].title.length,140)
  assert.equal(routes.get(s.rows[0].id).name,bots[0].name)
  const ids=s.bots.map(b=>b.id)
  const tree=T.build(B.init(s,false,G),7,true,{bots:true})
  const masked=T.build(B.init(s,true,G),7,true,{bots:true})
  for(const [index,end] of ['甲组终点','乙组终点'].entries()){
    const id=ids[index]
    assert.equal(tree.nodes.get(id).label,bots[index].name)
    assert.deepEqual([...tree.nodes.values()].filter(tree.matcher(end)).map(n=>n.id),[id])
    for(const scope of ['all','bots']){
      assert.deepEqual(T.layout(tree,{scope,query:end}).boxes.map(b=>b.n.id),[id])
    }
    assert.deepEqual(O.marked(tree,ids,end).map(n=>n.id),[id])
    assert.deepEqual(O.marked(masked,ids,end),[])
    assert.equal(T.find(masked,end).matches.size,0)
    assert.ok(!masked.nodes.get(id).label.includes(prefix))
  }
})

test('mixed-width Bot pairs, tall names and nonuniform rows fit both sides without overlaps',()=>{
  const bots=Array.from({length:35},(_,i)=>bot('different-'+i,0))
  const s=assemble(sample({bots})).snapshot
  const tree=T.build(B.init(s,false,G),7,true,{bots:true})
  for(const scope of ['bots','all'])for(const width of [320,1260,1660]){
    const sizes=new Map(tree.bots.map((b,i)=>[b.id,{w:[320,158,210,296,166][i%5],h:i%5===0?204:52+i%4*21}]))
    const plan=T.layout(tree,{scope,sizes,width,height:865})
    assert.equal(plan.boxes.filter(b=>b.n.kind==='bot').length,bots.length)
    for(const [i,a] of plan.boxes.entries()){
      if(sizes.has(a.n.id))assert.ok(a.h>=sizes.get(a.n.id).h&&a.w>=sizes.get(a.n.id).w)
      for(const b of plan.boxes.slice(i+1))
        assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2||Math.abs(a.y-b.y)>=(a.h+b.h)/2)
    }
  }
})

test('an empty or paused Bot can be the first bookmark, persist across refreshes, and be removed on its own',()=>{
  const raw=sample({spaces:[],agents:[],bots:[{...bot('idle',0),paused:true},bot('other',0)]})
  const s=assemble(raw).snapshot
  const id=s.bots[0].id
  const first=reconcile(readWatch(),s,{op:'add',id,rev:0},10)
  const refreshed=assemble(raw).snapshot
  const next=reconcile(readWatch(JSON.parse(JSON.stringify(first.state))),refreshed,null,20)
  assert.deepEqual(next.view.pins,[id])
  assert.deepEqual(next.view.unread,[])
  const tree=T.build(B.init({...refreshed,desk:next.view},false,G),7,true,{bots:true})
  assert.deepEqual(O.marked(tree,next.view.pins).map(n=>n.id),[id])
  for(const status of ['running','unread'])assert.deepEqual(O.marked(tree,next.view.pins,'',status),[])
  assert.deepEqual(reconcile(next.state,refreshed,{op:'remove',id,rev:next.state.rev},21).view.pins,[])
})

test('a conflicting Bot add retries once against the refreshed revision without dropping another panel’s picks',async()=>{
  const {createPinQueue}=load('../ui/board.js')
  const desk={available:true,rev:1,pins:[]},calls=[]
  const queue=createPinQueue(()=>desk,async({id,rev})=>{
    calls.push([id,rev])
    if(rev===1){desk.rev++;desk.pins.push('other');return {ok:false,code:'stale'}}
    desk.rev++;desk.pins.push(id)
    return {ok:true}
  },()=>{})
  const jobs=[queue.set('one','add'),queue.set('two','add')]
  assert.ok((await Promise.all(jobs)).every(r=>r.ok))
  assert.deepEqual(calls,[['one',1],['one',2],['two',3]])
  assert.deepEqual(desk.pins,['other','one','two'])
})

test('stale Bot adds are idempotent and a removal, lost access or repeated conflict cannot retry indefinitely',async()=>{
  const {createPinQueue}=load('../ui/board.js')
  for(const scenario of ['saved','remove','hidden','repeat']){
    const desk={available:true,pins:scenario==='remove'?['A']:[],rev:4}
    let count=0
    const queue=createPinQueue(()=>desk,async()=>{
      count++;desk.rev++
      if(scenario==='saved')desk.pins=['A']
      if(scenario==='hidden')desk.available=false
      return {ok:false,code:'stale'}
    },()=>{})
    const outcome=await queue.set('A',scenario==='remove'?'remove':'add')
    assert.equal(outcome.ok,scenario==='saved')
    assert.equal(count,scenario==='repeat'?2:1)
    assert.equal(queue.has('A'),false)
  }
})


test('a tall team of 21 Bots uses the most readable measured grid without overriding a dragged position',()=>{
  const s=assemble(sample({bots:Array.from({length:21},(_,i)=>bot('grid-'+i,0))})).snapshot
  const tree=T.build(B.init(s,false,G),7,true,{bots:true})
  const sizes=new Map(s.bots.map((b,i)=>[b.id,{w:260,h:i===2?132:82}]))
  for(const [width,height] of [[1460,850],[730,1050]]){
    const opts={width,height,scope:'bots',sizes}
    const auto=T.layout(tree,opts)
    const fit=p=>Math.min((width-60)/p.width,(height-110)/p.height)
    const variants=[false,true].map(pairBots=>T.layout(tree,{...opts,pairBots}))
    assert.equal(fit(auto),Math.max(...variants.map(fit)))
    const id=s.bots[0].id
    const pinned=T.layout(tree,{...opts,positions:{[id]:[120,150]}})
    assert.deepEqual([pinned.visible.get(id).x,pinned.visible.get(id).y],[120,150])
  }
})


test('a drawing restores its linked path in automatic layout and respects explicit folding and scope filters',()=>{
  const {tree,project,main,child,leaf}=fixture()
  const opts={scope:'all',level:'auto',linked:[leaf.id]}
  const linked=T.layout(tree,opts)
  for(const n of [project,main,child,leaf])assert.ok(linked.visible.has(n.id))
  assert.equal(T.layout(tree,{...opts,shut:new Set([main.id])}).visible.has(leaf.id),false)
  assert.equal(T.layout(tree,{...opts,scope:'bots'}).visible.has(leaf.id),false)
  assert.equal(T.layout(tree,{...opts,level:'projects'}).visible.has(leaf.id),false)
  assert.equal(T.layout(tree,{...opts,query:'助手 A'}).visible.has(leaf.id),false)
})
