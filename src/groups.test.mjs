import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readGroup,readGroups,memberIds} from './groups.mjs'
import {readLayout,changeLayout} from './layout.mjs'
import {changeDrawing} from './drawings.mjs'
import {assemble} from './model.mjs'
import {sample,workspace,bot,agent} from './fixtures.mjs'

const load=createRequire(import.meta.url)
const M=load('../ui/teams-data.js'),T=load('../ui/tree-data.js')
const B=load('../ui/board-data.js'),G=load('../ui/group.js')
const id=i=>i.toString(16).padStart(24,'0')
const group=(members,over={})=>({id:id(1),name:'资料整理',color:'teal',x:32,y:86,members,...over})
const edit=(s,layout,value,before=null,scope='all')=>changeLayout(layout,s,
  {op:'group',id:(value||before).id,rev:layout.rev,scope,value,before},'editor')
function fixture(mask=false){
  const first=workspace(),child={...workspace('child'),parent:first.wid,parentInstance:first.instance}
  const {snapshot:s}=assemble(sample({spaces:[first,child],bots:[bot('A',2),bot('B'),bot('C')],
    agents:[agent('A0','home','working'),agent('first'),agent('second','child'),agent('term','child','done','terminal')]}))
  const [a,b,c]=s.bots.map(x=>x.id),[w,branch]=s.workspaces.map(x=>x.id)
  const [chat,other]=s.rows.filter(r=>r.kind==='chat').map(r=>r.id)
  const [direct]=s.rows.filter(r=>r.kind==='direct').map(r=>r.id)
  s.desk={available:true,pins:[w],unread:[w],unreadRows:[direct]}
  s.frequency={ok:true,days:Array(30).fill('day'),chats:Object.fromEntries(s.rows.map(r=>[r.id,{daily:[[29,3,4]]}]))}
  s.schedules={ok:true,chats:{[chat]:'paused'}}
  const d=B.init(s,mask,G),tree=T.build(d,7,true,{bots:true})
  function paint(groups=[],options={}){
    const scope=options.scope||'all'
    const hiddenBots=M.attach(d,tree,groups,scope,options.positions)
    const opts={groups,hiddenBots,scope,level:'all',width:1240,height:759,query:'',...options}
    const plan=M.integrate(T.layout(tree,opts),tree,opts,T)
    assert.equal(new Set(plan.boxes.map(b=>b.n.id)).size,plan.boxes.length)
    assert.equal(plan.visible.size,plan.boxes.length)
    return plan
  }
  return {s,a,b,c,w,branch,chat,other,direct,tree,d,paint}
}

test('existing positions load unchanged without any groups, membership stores no raw routing data',()=>{
  const {s,a,chat,direct}=fixture()
  const previous=readLayout()
  delete previous.groups
  previous.all[a]=[42,-65]
  const base=readLayout(previous)
  assert.deepEqual(base.groups,{all:[],projects:[],bots:[]})
  const g=group([a,chat,direct])
  const created=edit(s,base,{...g,name:'  资料整理  ',x:32.019,title:'private',path:'ignored',botId:'not stored'}).next
  assert.deepEqual(created.groups.all,[g])
  assert.deepEqual(readLayout(created),created)
  const restored=edit(s,created,null,g).next
  assert.deepEqual(restored.all,previous.all)
  assert.deepEqual(restored.groups,base.groups)
  assert.equal(created.groups.all.length,1)
  assert.equal(restored.rev,2)
})
test('group records reject bad names, coordinates, duplicates, oversized payloads and damaged modes',()=>{
  const g=group([id(11)])
  for(const invalid of [{color:'script'},{x:Infinity},{y:1e6+1},{name:'  '},{name:'x'.repeat(49)},{name:'test\u202e'},
    {id:'bad'},{members:['path']},{members:[]},{members:[id(3),id(3)]},{members:Array.from({length:201},(_,i)=>id(i))}]){
    assert.equal(readGroup({...g,...invalid}),undefined)
  }
  const second=group([id(13)],{name:'新建',id:id(2)})
  for(const broken of [null,{},[null],[g,{...second,members:g.members}],[g,{...second,id:g.id}],
    [g,{...second,name:g.name}],[g,second,...Array(99).fill(g)]])assert.throws(()=>readGroups(broken))
  assert.throws(()=>readLayout({...readLayout(),groups:{all:[g]}}))
  assert.deepEqual(readGroups([g,second]),[g,second])
})
test('member picker and worker agree on each scope, including real projects and excluding closed chats and terminals',()=>{
  const {s,a,w,chat,other,direct,tree,d}=fixture()
  for(const mode of ['all','projects','bots']){
    const ids=memberIds(s,mode)
    assert.deepEqual(new Set(M.catalog(d,tree,mode).map(r=>r.id)),ids)
    for(const key of [chat,a])assert.equal(ids.has(key),mode!=='projects')
    for(const key of [direct,w])assert.equal(ids.has(key),mode!=='bots')
    assert.equal(ids.has(s.projects[0].id),mode!=='bots')
    assert.equal(ids.has(s.rows.find(r=>r.kind==='terminal').id),false)
  }
  s.rows.find(r=>r.id===other).archived=true
  for(const [key,mode] of [[other,'all'],[chat,'projects'],[w,'bots'],[s.projects[0].id,'bots'],[id(99),'all']]){
    assert.equal(edit(s,readLayout(),group([key]),null,mode).code,'missing')
  }
  const layout=edit(s,readLayout(),group([a,chat])).next
  assert.deepEqual(edit(s,layout,group([a,chat]),null,'bots').next.groups.bots,layout.groups.all)
})
test('concurrent membership edits cannot steal a node, overwrite another draft, or accept a bogus ID',()=>{
  const {s,a,b,c}=fixture()
  const g=group([a],{name:'ABC'})
  const layout=edit(s,readLayout(),g).next
  const another=group([a,b],{id:id(2),name:'第二组'})
  assert.equal(edit(s,layout,another).code,'taken')
  assert.equal(edit(s,layout,{...another,members:[b],name:'Ａｂｃ'}).code,'name')
  assert.equal(edit(s,layout,g).code,'stale')
  assert.equal(edit(s,layout,{...g,members:[c]},{...g,x:g.x+1}).code,'stale')
  assert.equal(edit(s,layout,{...g,members:[c]},{...g,id:id(9)}).code,'invalid')
  assert.equal(changeLayout(layout,s,{op:'move',scope:'all',id:a,x:8,y:2,rev:1},'panel').code,'grouped')
  const anotherWindow=edit(s,layout,{...g,members:[a,b]},g).next
  assert.equal(edit(s,anotherWindow,null,g).code,'stale')
  assert.equal(edit(s,anotherWindow,null,anotherWindow.groups.all[0]).next.groups.all.length,0)
  assert.equal(edit(s,readLayout(),null,g).code,'stale')
})
test('only explicitly chosen conversations appear and never inflate the original frequency or alter hierarchy',()=>{
  const {a,w,branch,chat,other,direct,tree,paint}=fixture()
  const total=tree.root.total,entries=tree.root.entries.length
  const plain=paint()
  assert.equal(plain.boxes.some(b=>b.n.kind==='talk'),false)
  const g=group([a,chat,direct,branch])
  const view=paint([g])
  assert.deepEqual(view.teams[0].members.map(b=>b.n.id),g.members)
  assert.equal(view.visible.has(other),false)
  assert.equal(view.visible.get(chat).n.running,true)
  assert.equal(view.visible.get(chat).n.timer,'paused')
  assert.equal(view.visible.get(direct).n.unread,true)
  assert.equal(view.visible.get(branch).n.parent,w)
  assert.ok(view.wires.find(l=>l.to===branch&&l.from===w))
  assert.equal(tree.root.total,total)
  assert.equal(tree.root.entries.length,entries)
  assert.equal(tree.nodes.get(a).total,6)
  assert.equal(tree.nodes.get(chat).total,3)
  assert.equal(paint([g],{level:'projects'}).visible.get(branch).team,g.id)
  assert.deepEqual(paint().boxes.map(b=>b.n.id),plain.boxes.map(b=>b.n.id))
  assert.ok(!tree.nodes.has(chat)&&!tree.nodes.get(a).teamName)
})
test('filtered and missing members change the frame without changing stored membership',()=>{
  const {s,a,b,chat,direct,tree,d,paint}=fixture()
  const g=group([a,b,chat,direct])
  const label=paint([g],{query:g.name})
  assert.equal(label.teams[0].members.length,4)
  const single=paint([g],{query:'任务 first'}).teams[0]
  assert.deepEqual(single.members.map(m=>m.n.id),[direct])
  assert.ok(single.w<label.teams[0].w&&single.h<label.teams[0].h)
  assert.equal(paint([g],{query:'does not exist'}).teams.length,0)
  assert.equal(paint([g],{timed:true}).teams[0].members.length,2)
  assert.equal(paint([g]).teams[0].members.length,4)
  const layout=edit(s,readLayout(),g).next
  s.rows=s.rows.filter(r=>r.id!==direct)
  const renamed=edit(s,layout,{...g,name:'调整'},g).next
  assert.deepEqual(renamed.groups.all[0].members,g.members)
  assert.equal(edit(s,layout,{...g,members:[...g.members,id(15)]},g).code,'missing')
  const full=d.bucket.talk
  d.bucket.talk=full.filter(r=>r.id!==direct)
  assert.equal(paint([g]).teams[0].members.length,3)
  assert.ok(!tree.nodes.has(direct))
  d.bucket.talk=full
  assert.equal(paint([g]).teams[0].members.length,4)
})
test('hidden names suppress new titles and cross-links even if an old group is supplied',()=>{
  const {a,chat,d,tree,paint}=fixture(true)
  const g=group([a,chat])
  assert.deepEqual(M.catalog(d,tree,'all'),[])
  assert.deepEqual(paint([g]).teams,[])
  assert.ok(!tree.nodes.has(chat))
  assert.equal(T.find(tree,g.name).matches.size,0)
})
test('elastic frames pack nonuniform cards without overlap and stay inside the fit bounds',()=>{
  const {a,b,c,chat,direct,other,paint}=fixture()
  const members=[a,b,chat,direct,other]
  const sizes=new Map([[chat,{w:315,h:158}],[b,{w:256,h:82}]])
  for(const width of [280,360,654,675,954,1549]){
    const g=group(members),h=group([c],{id:id(2),name:'备选'})
    const plan=paint([g,h],{width,sizes,headers:new Map([[g.id,104]])})
    const [x,y]=plan.teams
    assert.ok(x.x+x.w<y.x||x.x>y.x+y.w||x.y+x.h<y.y||x.y>y.y+y.h)
    assert.equal(new Set(x.members.map(b=>b.x)).size,width<675?1:2)
    for(const f of plan.teams){
      assert.ok(f.x>=plan.minX&&f.y>=plan.minY&&f.x+f.w<=plan.minX+plan.width&&f.y+f.h<=plan.minY+plan.height)
      for(const b of f.members){
        assert.ok(b.x-b.w/2>f.x&&b.x+b.w/2<f.x+f.w&&b.y-b.h/2>f.y+f.head&&b.y+b.h/2<f.y+f.h)
      }
      for(const b of plan.boxes.filter(b=>b.team!==f.id)){
        assert.ok(b.x+b.w/2<f.x||b.x-b.w/2>f.x+f.w||b.y+b.h/2<f.y||b.y-b.h/2>f.y+f.h)
      }
    }
    for(const m of plan.boxes)for(const n of plan.boxes)if(m!==n){
      assert.ok(Math.abs(m.x-n.x)>=(m.w+n.w)/2||Math.abs(m.y-n.y)>=(m.h+n.h)/2)
    }
  }
})
test('placing ten to two hundred members never loses a row, even when there is no ungrouped node left',()=>{
  const {a,b,c,paint}=fixture()
  const plan=paint([group([a,b,c])],{scope:'bots'})
  assert.equal(plan.empty,false)
  assert.equal(plan.boxes.length,3)
  for(const count of [1,2,3,4,5,8,9,10,15,16,47,200]){
    const members=Array.from({length:count},(_,i)=>({w:200+i%8,h:56+i%23}))
    const frame=M.pack(group(members.map((_,i)=>id(i+3))),members,false)
    M.place(frame,-10,65)
    assert.equal(frame.cells.length,count)
    for(const m of members){
      assert.ok(m.x-m.w/2>frame.x&&m.x+m.w/2<frame.x+frame.w)
      assert.ok(m.y-m.h/2>frame.y+frame.head&&m.y+m.h/2<frame.y+frame.h)
    }
  }
})
test('drawings may attach to a visible grouped chat only in its own mode',()=>{
  const {s,a,chat}=fixture()
  const edge={id:id(3),kind:'arrow',color:'amber',label:'',dash:false,a:{card:a},b:{card:chat}}
  const put=scope=>changeDrawing({items:[],rev:0},{op:'put',id:edge.id,value:edge,scope,rev:0},s)
  assert.equal(put('all').code,'missing')
  s.layout=edit(s,readLayout(),group([a,chat])).next
  assert.deepEqual(put('all').next.items,[edge])
  assert.equal(put('bots').code,'missing')
  s.layout=edit(s,s.layout,null,s.layout.groups.all[0]).next
  assert.equal(put('all').code,'missing')
  s.layout.all[chat]=[200,50]
  assert.deepEqual(put('all').next.items,[edge])
  assert.equal(put('bots').code,'missing')
})

test('dropping on another frame keeps the stationary frame and fixed cards in place',()=>{
  const {a,b,c,paint}=fixture()
  const plan=paint([group([a]),group([b],{id:id(2),name:'写作'})],{positions:{[c]:[-190,0]}})
  const [moving,fixed]=plan.teams
  const old=[fixed.x,fixed.y]
  M.place(moving,fixed.x+3,fixed.y+1)
  const landing=M.drop(plan,moving)
  M.place(moving,landing.x,landing.y)
  assert.deepEqual([fixed.x,fixed.y],old)
  assert.ok(moving.y>=fixed.y+fixed.h||moving.y+moving.h<=fixed.y||moving.x>=fixed.x+fixed.w||moving.x+moving.w<=fixed.x)
  assert.equal(plan.visible.get(c).x,-190)
  assert.equal(plan.visible.get(c).y,0)
  assert.equal(plan.visible.get(a).x,moving.x+moving.cells[0].x)
})

const tile=(key,x,y,kind='bot',size={})=>({n:{id:key,kind},x,y,w:200,h:80,...size})
const over=(source,boxes,teams=[],pointer=source,locked=()=>false)=>
  M.overlap({boxes:[source,...boxes],teams},source,pointer,locked)

test('drag overlap uses actual world area, ignoring an edge, a small graze and the moving card',()=>{
  const a=tile(id(1),0,0)
  assert.equal(over(a,[]),null)
  for(const [x,y] of [[200,0],[151,0],[0,61],[101,41],[0,-81]]){
    assert.equal(over(a,[tile(id(2),x,y)]),null)
  }
  for(const [x,y] of [[150,0],[0,-60],[100,40],[0,0]]){
    const b=tile(id(2),x,y,'space')
    assert.equal(over(a,[b]).card,b)
  }
  const long=tile(id(3),0,0,'space',{w:360,h:260})
  assert.equal(over(a,[long]).card,long)
  assert.equal(over(long,[a]).card,a)
})
test('disambiguation favours the visible drop under the cursor, otherwise the largest overlap',()=>{
  const source=tile(id(1),0,0),a=tile(id(2),-125,0),b=tile(id(3),90,0)
  for(const candidates of [[a,b],[b,a]]){
    assert.equal(over(source,candidates).card,b)
    assert.equal(over(source,candidates,[],{x:-76,y:6}).card,a)
  }
})
test('project cards can group but locked shapes, synthetic headings and entire frames cannot',()=>{
  const a=tile(id(1),0,0),b=tile(id(2),0,0,'space')
  for(const locked of [a,b])assert.equal(over(a,[b],[],a,k=>k===locked.n.id),null)
  const project=tile(id(3),0,0,'project')
  assert.equal(over(project,[a]).card,a)
  assert.equal(over(a,[project]).card,project)
  for(const kind of ['root','pending']){
    const p=tile(id(3),0,0,kind)
    assert.equal(over(p,[a]),null)
    assert.equal(over(a,[p]),null)
  }
  const member={...b,team:id(9)}
  assert.equal(over(member,[a]),null)
  assert.equal(over(a,[member]),null)
})
test('drop on the header, a conversation, or unused space inside the same frame resolves one group',()=>{
  const old=group([id(11),id(12)])
  const frame={id:old.id,x:10,y:40,w:520,h:400,group:old}
  const chat=tile(id(12),200,202,'talk',{team:old.id})
  for(const [x,y] of [[75,40],[200,202],[350,370]]){
    const source=tile(id(13),x,y)
    const hit=over(source,[chat],[frame])
    assert.equal(hit.frame,frame)
    const change=M.join([old],source.n.id,hit,()=>assert.fail('should reuse frame ID'))
    assert.equal(change.before,old)
    assert.deepEqual(change.value,{...old,members:[id(11),id(12),id(13)]})
    assert.equal(old.members.length,2)
  }
  assert.equal(over(tile(id(13),615,200),[chat],[frame]),null)
})
test('automatic naming shares picker defaults and avoids visually identical names',()=>{
  const existing=[group([id(11)],{name:'分组 １'}),group([id(12)],{id:id(2),name:'分组 3'})]
  const from=tile(id(13),50,0),to=tile(id(14),0,0)
  const hit=over(from,[to])
  const change=M.join(existing,from.n.id,hit,()=>id(3))
  assert.deepEqual(change,{before:null,value:group([id(14),id(13)],{
    name:'分组 2',color:'amber',id:id(3),x:0,y:0})})
  assert.equal(M.join(existing,id(12),hit,()=>id(4)),undefined)
  assert.equal(M.join(existing,id(14),hit,()=>id(4)),undefined)
  assert.equal(M.join(existing,id(13),null,()=>id(4)),undefined)
  const full=group(Array.from({length:200},(_,i)=>id(i+20)))
  assert.equal(M.join([full],id(13),{frame:{group:full}},()=>id(4)),undefined)
})

test('dropping changes only membership, undo restores the two original positions and no group',()=>{
  const {s,a,w,paint}=fixture()
  const original=readLayout()
  original.all={[a]:[660,-74],[w]:[-351,128]}
  const from=tile(a,-350,120),to=tile(w,-351,128,'space')
  const {value,before}=M.join([],a,over(from,[to]),()=>id(71))
  const saved=edit(s,original,value,before).next
  assert.deepEqual(saved.all,original.all)
  assert.equal(saved.rev,1)
  assert.deepEqual(saved.groups.all[0].members,[w,a])
  const undone=edit(s,saved,before,value).next
  assert.deepEqual({...undone,rev:0},original)
  const restored=paint([],{positions:undone.all})
  for(const key of [a,w])assert.deepEqual([restored.visible.get(key).x,restored.visible.get(key).y],original.all[key])
})
test('drop into filtered group preserves hidden members and undo cannot replace a later edit',()=>{
  const {s,a,b,c,chat,paint}=fixture()
  const g=group([a,chat,b])
  const start=edit(s,readLayout(),g).next
  const view=paint([g],{query:'会话 A0'})
  assert.equal(view.teams[0].members.length,1)
  const {before,value}=M.join([g],c,{frame:view.teams[0]})
  const created=edit(s,start,value,before).next
  assert.deepEqual(created.groups.all[0].members,[a,chat,b,c])
  assert.deepEqual(edit(s,created,before,value).next.groups.all,[g])
  const renamed=edit(s,created,{...value,name:'新名称'},value).next
  assert.equal(edit(s,renamed,before,value).code,'stale')
})
test('a drop stays at its target and growth keeps the entire frame visible when it fits',()=>{
  const {a,b,c,paint}=fixture()
  const g=group([a,b])
  const viewport={x:-420,y:-300,w:840,h:600}
  const preview={id:g.id,center:{x:135,y:70},obstacles:[],viewport}
  const frame=paint([g],{preview}).teams[0]
  assert.ok(Math.abs(frame.x+frame.w/2-135)<=.5)
  assert.ok(Math.abs(frame.y+frame.h/2-70)<=.5)
  const nearEdge={...preview,center:{x:410,y:287}}
  const corner=paint([g],{preview:nearEdge}).teams[0]
  assert.ok(corner.x+corner.w<=420&&corner.y+corner.h<=300)
  const next={...g,members:[a,b,c]}
  const bigger=paint([next],{preview:{...preview,origin:corner,center:null}}).teams[0]
  assert.ok(bigger.h>corner.h&&bigger.y<corner.y)
  assert.ok(bigger.y+bigger.h<=300&&bigger.x+bigger.w<=420)
})

const apply=(s,layout,op)=>changeLayout(layout,s,{...op,rev:layout.rev},'editor')
const unlocked=()=>false
function releaseAt(env,from,x,y,scope='all',altKey=false){
  const {plan,layout}=env
  const box=plan.visible.get(from)
  const origin=plan.teams.find(g=>g.id===box.team)
  box.x=x;box.y=y
  const hit=M.dropIntent(plan,box,origin,box,unlocked,altKey)
  return M.release({plan,scope,groups:layout.groups[scope],positions:layout[scope]},box,origin,hit,()=>id(40))
}
test('a grabbed member can cross the frame edge and return without ever targeting its own frame',()=>{
  const {a,b,c,paint}=fixture()
  const plan=paint([group([a,b,c])])
  const box=plan.visible.get(a),origin=plan.teams[0],slot=plan.visible.get(b)
  const intent=(p,locked=unlocked)=>M.dropIntent(plan,box,origin,p,locked,false)
  assert.equal(intent(slot),null)
  assert.equal(intent({x:origin.x,y:origin.y}),null)
  assert.equal(intent({x:origin.x+origin.w,y:origin.y+origin.h}),null)
  assert.deepEqual(intent({x:origin.x-1,y:origin.y+20}),{exit:true})
  assert.equal(intent({x:origin.x-1,y:origin.y+20},()=>true),null)
  assert.equal(intent(box),null)
  assert.deepEqual(origin.members.map(b=>b.n.id),[a,b,c])
})
test('all three modes independently detach one card, shrink its frame, and undo previous coordinates',()=>{
  const {s,a,b,c,chat,w,branch,paint}=fixture(),p=s.projects[0].id
  let data=readLayout()
  for(const [scope,keys] of [['all',[p,a,chat]],['projects',[p,w,branch]],['bots',[a,b,c]]]){
    const first=keys[0],g=group(keys)
    data[scope][first]=[-200,145]
    const layout=edit(s,data,g,null,scope).next
    const plan=paint([g],{scope})
    const op=releaseAt({plan,layout},first,2011.285,-402.03,scope)
    const saved=apply(s,layout,op).next
    assert.equal(saved.rev,layout.rev+1)
    assert.deepEqual(saved[scope][first],[2011.3,-402])
    assert.deepEqual(saved.groups[scope],[{...g,members:keys.slice(1)}])
    assert.deepEqual(M.applyGroups([g],op.changes),saved.groups[scope])
    assert.deepEqual(M.applyPoints(layout[scope],op.points),saved[scope])
    const after=paint(saved.groups[scope],{scope,positions:saved[scope]})
    assert.ok(after.teams[0].h<plan.teams[0].h)
    assert.equal(after.visible.get(first).team,undefined)
    assert.equal(after.visible.get(first).x,2011.3)
    assert.deepEqual(apply(s,saved,M.reverse(op)).next,{...layout,rev:layout.rev+2})
    for(const mode of ['all','projects','bots'])if(mode!==scope){
      assert.deepEqual(saved[mode],data[mode])
      assert.deepEqual(saved.groups[mode],data.groups[mode])
    }
    data=saved
  }
})
test('a two-card group dissolves in place and both positions undo without losing the original arrangement',()=>{
  const {s,b,c,paint}=fixture()
  const g=group([b,c]),base=readLayout()
  base.all[b]=[-234,-400]
  const layout=edit(s,base,g).next,plan=paint([g])
  const other=plan.visible.get(b)
  const op=releaseAt({plan,layout},c,-1800,1400)
  const saved=apply(s,layout,op).next
  assert.deepEqual(saved.groups.all,[])
  assert.deepEqual(saved.all,{[c]:[-1800,1400],[b]:[other.x,other.y]})
  assert.deepEqual(apply(s,saved,M.reverse(op)).next,{...layout,rev:layout.rev+2})
  const single=group([b]),only=edit(s,base,single).next
  const removed=apply(s,only,releaseAt({layout:only,plan:paint([single])},b,1345,678)).next
  assert.deepEqual(removed.groups.all,[])
  assert.deepEqual(removed.all[b],[1345,678])
})
test('hidden or missing members survive extraction and only visible members can be detached',()=>{
  const {s,a,b,c,paint,tree}=fixture()
  for(const members of [[a,b],[a,b,c],[a,id(892)]]){
    const g=group(members),layout=readLayout()
    layout.groups.all=[g]
    const plan=paint([g],{query:tree.nodes.get(a).label})
    assert.equal(plan.teams[0].members.length,1)
    const op=releaseAt({plan,layout},a,1450,502)
    const after=apply(s,layout,op).next
    assert.deepEqual(after.groups.all,[{...g,members:members.slice(1)}])
    assert.deepEqual(after.all,{[a]:[1450,502]})
    assert.deepEqual(apply(s,after,M.reverse(op)).next,{...layout,rev:2})
  }
})
test('transferring a card updates both groups together, without hijacking occupied nodes or resetting other positions',()=>{
  const {s,a,b,c,chat,w,paint}=fixture()
  const g=group([a,b,c]),h=group([chat,w],{id:id(2),x:700,name:'校对'})
  const layout=edit(s,edit(s,readLayout(),g).next,h).next
  const plan=paint([g,h])
  const dest=plan.teams[1]
  const op=releaseAt({plan,layout},b,dest.x+85,dest.y+25)
  const saved=apply(s,layout,op).next
  assert.deepEqual(saved.groups.all.map(g=>g.members),[[a,c],[chat,w,b]])
  assert.deepEqual(saved.all,{})
  assert.equal(saved.rev,layout.rev+1)
  assert.deepEqual(apply(s,saved,M.reverse(op)).next,{...layout,rev:layout.rev+2})
  const invalid=structuredClone(op)
  invalid.changes[1].before.name='过时的名称'
  assert.deepEqual(apply(s,layout,invalid),{code:'stale',layout})
  const skipped=releaseAt({plan,layout},b,dest.x+85,dest.y+25,'all',true)
  const detached=apply(s,layout,skipped).next
  assert.deepEqual(detached.groups.all.map(g=>g.members),[[a,c],[chat,w]])
  const placed=paint(detached.groups.all,{positions:detached.all}).visible.get(b)
  assert.ok(placed.x+placed.w/2<=dest.x||placed.x-placed.w/2>=dest.x+dest.w||
    placed.y+placed.h/2<=dest.y||placed.y-placed.h/2>=dest.y+dest.h)
})
test('dragging a member onto a free project creates a new pair, with one reversible edit',()=>{
  const {s,a,b,paint}=fixture(),p=s.projects[0].id
  const g=group([a,b],{x:-1300})
  const layout=edit(s,readLayout(),g).next
  const plan=paint([g]),dest=plan.visible.get(p)
  const op=releaseAt({plan,layout},a,dest.x,dest.y)
  const saved=apply(s,layout,op).next
  assert.deepEqual(saved.groups.all.map(g=>g.members),[[p,a]])
  assert.deepEqual(Object.keys(saved.all),[b])
  assert.deepEqual(apply(s,saved,M.reverse(op)).next,{...layout,rev:layout.rev+2})
})
test('detached conversation remains visible and movable without a frame, while protected, filtered and archived rows stay hidden',()=>{
  const {s,a,chat,direct,tree,paint,d}=fixture()
  const total=tree.root.total
  const g=group([chat,direct]),layout=edit(s,readLayout(),g).next
  const saved=apply(s,layout,releaseAt({layout,plan:paint([g])},chat,1500,185)).next
  const positions=readLayout(saved).all
  const show=more=>paint([],{positions,...more})
  assert.equal(show().visible.get(chat).x,1500)
  assert.equal(show().visible.get(direct).team,undefined)
  assert.equal(tree.root.total,total)
  assert.equal(show({scope:'bots'}).visible.has(direct),false)
  assert.equal(show({scope:'projects'}).visible.has(chat),false)
  assert.equal(show({query:'no match anywhere'}).visible.has(chat),false)
  const masked=fixture(true)
  assert.ok(!masked.paint([],{positions}).boxes.some(b=>b.n.kind==='talk'))
  const move={op:'move',scope:'all',id:chat,x:150,y:50}
  const moved=apply(s,saved,move).next
  assert.deepEqual(moved.all[chat],[150,50])
  const hide={op:'hideTalk',scope:'all',id:chat}
  assert.equal(apply(s,layout,hide).code,'missing')
  assert.equal(apply(s,moved,{...hide,id:a}).code,'missing')
  const hidden=apply(s,moved,hide).next
  assert.equal(paint([],{positions:hidden.all}).visible.has(chat),false)
  assert.equal(apply(s,hidden,move).code,'invalid')
  s.rows.find(r=>r.id===chat).archived=true
  d.bucket.talk.find(r=>r.id===chat).archived=true
  assert.equal(show().visible.has(chat),false)
  assert.equal(apply(s,moved,move).code,'invalid')
})
test('regroup rejects unrelated, malformed, repeated or stale position edits without partial writes',()=>{
  const {s,a,b,c,w,paint}=fixture()
  const g=group([a,b,c]),layout=edit(s,readLayout(),g).next
  const op=releaseAt({layout,plan:paint([g])},a,1100,400)
  const p=op.points[0]
  const spot=points=>apply(s,layout,{...op,points})
  for(const points of [null,[null],[p,p],[{...p,id:w}],[{...p,id:c}],[{...p,after:[1,Infinity]}],[{...p,after:[]}]]){
    assert.equal(spot(points).code,'invalid')
  }
  assert.deepEqual(spot([{...p,before:[20,50]}]),{code:'stale',layout})
  for(const changes of [[],null,[null],[...op.changes,...op.changes]]){
    assert.equal(apply(s,layout,{...op,changes}).code,'invalid')
  }
  assert.deepEqual(layout.groups.all,[g])
  assert.deepEqual(layout.all,{})
})

test('an edge release uses the newly vacated row when a narrow sidebar has no room to the side',()=>{
  const {s,a,b,c,paint}=fixture(),g=group([a,b,c],{x:48,y:12})
  const layout=edit(s,readLayout(),g,null,'bots').next
  const plan=paint([g],{scope:'bots',width:320})
  const frame=plan.teams[0],box=plan.visible.get(b)
  const viewport={x:0,y:0,w:320,h:frame.h+frame.y+5}
  box.x=318
  const op=M.release({plan,scope:'bots',groups:[g],positions:{},viewport},box,frame,{exit:true})
  const data=apply(s,layout,op).next
  const after=paint(data.groups.bots,{scope:'bots',positions:data.bots,width:320})
  const card=after.visible.get(b),remaining=after.teams[0]
  assert.ok(card.x-card.w/2>=0&&card.x+card.w/2<=viewport.w)
  assert.ok(card.y-card.h/2>remaining.y+remaining.h&&card.y+card.h/2<=viewport.h)
  assert.equal(remaining.x,frame.x)
  assert.equal(remaining.y,frame.y)
  const tight={x:0,y:0,w:60,h:60}
  const fallback=M.freeSpot({x:0,y:0,w:30,h:30},[tight],5,tight)
  assert.ok(Number.isFinite(fallback.x)&&Number.isFinite(fallback.y))
  assert.ok(fallback.x>=65||fallback.x<=-35||fallback.y>=65||fallback.y<=-35)
})

test('the picker and quick rename reserve only other names in this scope',()=>{
  const current=group([id(11)],{name:'课题 A'})
  const other=group([id(12)],{id:id(2),name:'分组 １'})
  const groups=[current,other]
  for(const name of ['课题 A','  课题 ａ  ','科研协作 🔍','甲'.repeat(48)]){
    assert.equal(M.nameError(groups,current.id,name),'')
    assert.equal(readGroup({...current,name}).name,name.trim())
  }
  assert.match(M.nameError(groups,current.id,' 分组 1 '),/同名/)
  assert.match(M.nameError(groups,undefined,'课题 a'),/同名/)
  assert.equal(M.nameError([current],current.id,'分组 1'),'')
  for(const name of ['','  ','\u200b\u200d','甲'.repeat(49),'一行\n二行','方向\u202e','A\u0000B']){
    assert.ok(M.nameError(groups,current.id,name))
  }
})
test('naming an automatic group changes only its name, across all three modes and a reload',()=>{
  const {s,a,b,w,branch,paint}=fixture()
  let data=readLayout()
  for(const [scope,one,two] of [['all',a,w],['bots',a,b],['projects',w,branch]]){
    const {value}=M.join([],one,{card:{n:{id:two}}},()=>id(31))
    const before={...value,x:-37.2,y:11.5,collapsed:true}
    data[scope][one]=[-40,155]
    const base=edit(s,data,before,null,scope).next
    const after={...before,name:'新的研究组'}
    const saved=edit(s,base,after,before,scope).next
    assert.deepEqual(readLayout(saved),{...base,rev:base.rev+1,groups:{...base.groups,[scope]:[after]}})
    assert.equal(paint([after],{scope,query:before.name}).teams.length,0)
    const result=paint([after],{scope,query:after.name}).teams[0]
    assert.equal(result.count,2)
    assert.equal(result.members.length,0)
    assert.equal(M.defaults(saved.groups[scope]).name,before.name)
    data=saved
  }
})
test('a name change retains temporarily absent members and cannot overwrite another window',()=>{
  const {s,a,b,chat,c}=fixture(),g=group([a,b,chat],{collapsed:true})
  const base=edit(s,readLayout(),g).next
  s.rows.find(r=>r.id===chat).archived=true
  const draft={...g,name:'文献复核'}
  const first=edit(s,base,draft,g).next
  assert.deepEqual(first.groups.all,[draft])
  const stale=edit(s,first,{...g,name:'文献归档'},g)
  assert.deepEqual(stale,{code:'stale',layout:first})
  const changed=edit(s,base,{...g,members:[b,c]},g).next
  assert.equal(edit(s,changed,draft,g).code,'stale')
  const duplicate=edit(s,base,group([c],{id:id(2),name:draft.name})).next
  assert.equal(edit(s,duplicate,draft,g).code,'name')
  assert.deepEqual(duplicate.groups.all[0],g)
})
test('old groups stay expanded, a collapse round trips without changing any other map or position',()=>{
  const {s,a,b}=fixture(),g=group([a,b]),folded=M.toggle(g)
  assert.deepEqual(folded,{...g,collapsed:true})
  assert.deepEqual(M.toggle(folded),g)
  assert.deepEqual(readGroup({...g,collapsed:false}),g)
  for(const flag of [0,1,'false',null,[],{}])assert.equal(readGroup({...g,collapsed:flag}),undefined)
  const base=readLayout()
  base.bots[a]=[-50,11]
  const all=edit(s,base,g).next
  const both=edit(s,all,g,null,'bots').next
  const after=edit(s,both,folded,g,'bots').next
  assert.deepEqual(readLayout(after).groups.bots,[folded])
  assert.deepEqual(after.groups.all,[g])
  assert.deepEqual(after.bots,base.bots)
  assert.deepEqual(edit(s,after,g,g,'bots'),{code:'stale',layout:after})
  assert.deepEqual(edit(s,after,g,folded,'bots').next,{...both,rev:after.rev+1})
})
test('a folded frame is still fit, searchable and draggable when all visible cards belong to it',()=>{
  const {a,b,c,paint}=fixture(),g=group([a,b,c],{x:1740,y:-2100,collapsed:true})
  for(const width of [260,360,675,1400]){
    const opts={scope:'bots',width},plan=paint([g],opts)
    const f=plan.teams[0]
    assert.equal(plan.empty,false)
    assert.equal(plan.boxes.length,0)
    assert.equal(plan.visible.size,0)
    assert.equal(f.count,3)
    assert.equal(f.members.length,0)
    assert.equal(f.h,f.head)
    assert.ok(f.w<=width)
    assert.deepEqual([plan.minX,plan.minY,plan.width,plan.height],[g.x,g.y,f.w,f.h])
    assert.equal(paint([g],{...opts,query:g.name}).teams[0].count,3)
    M.place(f,30,-95)
    T.reflow(plan)
    assert.deepEqual([plan.minX,plan.minY,plan.hub.x,plan.hub.y],[30,-95,30+f.w/2,-95+f.h/2])
    const next=paint([{...M.toggle(g),x:f.x,y:f.y}],opts)
    assert.deepEqual(next.teams[0].members.map(b=>b.n.id),[a,b,c])
    assert.ok(next.teams[0].h>f.h)
    assert.equal(next.teams[0].x,f.x)
  }
})
test('folding a workspace or project does not hide outside descendants, invent edges or duplicate totals',()=>{
  const {s,w,branch,paint,tree}=fixture(),p=s.projects[0].id
  const total=tree.root.total
  for(const hidden of [[p],[w],[p,w],[branch]]){
    const g=group(hidden,{collapsed:true})
    const plan=paint([g],{scope:'projects'})
    for(const k of [p,w,branch])assert.equal(plan.visible.has(k),!hidden.includes(k))
    for(const link of plan.wires){
      assert.ok(plan.visible.has(link.from)&&plan.visible.has(link.to))
      assert.equal(tree.nodes.get(link.to).parent,link.from)
    }
    const restored=paint([M.toggle(g)],{scope:'projects'})
    assert.ok(restored.wires.some(l=>l.from===w&&l.to===branch))
    assert.ok(restored.wires.some(l=>l.from===p&&l.to===w))
    assert.equal(tree.root.total,total)
  }
})
test('collapsed headers reflect visible work and unread states, but never leak a masked title or archived member',()=>{
  const {chat,direct,paint,d}=fixture()
  const g=group([chat,direct],{collapsed:true})
  const original=paint([g]).teams[0]
  assert.equal(original.running,true)
  assert.equal(original.unread,true)
  assert.equal(original.count,2)
  const one=paint([g],{query:'会话 A0'}).teams[0]
  assert.equal(one.count,1)
  assert.equal(one.running,true)
  assert.equal(one.unread,false)
  assert.equal(paint([g],{query:'no match here'}).teams.length,0)
  d.bucket.talk.find(r=>r.id===direct).archived=true
  assert.equal(paint([g]).teams[0].unread,false)
  assert.equal(paint([g]).teams[0].count,1)
  assert.deepEqual(g.members,[chat,direct])
  const hidden=fixture(true)
  assert.equal(hidden.paint([g]).teams.length,0)
})
test('joining a folded header preserves collapse through drag, movement, resizing and undo',()=>{
  const {s,a,b,c,paint}=fixture()
  const g=group([a,b],{collapsed:true}),layout=edit(s,readLayout(),g).next
  const plan=paint([g]),f=plan.teams[0],source=plan.visible.get(c)
  source.x=f.x+f.w/2;source.y=f.y+f.head/2
  const hit=M.dropIntent(plan,source,null,source,unlocked,false)
  assert.equal(hit.frame,f)
  const {before,value}=M.join([g],c,hit)
  assert.equal(value.collapsed,true)
  const data=edit(s,layout,value,before).next
  const next=paint(data.groups.all,{headers:new Map([[g.id,82]])})
  assert.equal(next.teams[0].count,3)
  assert.equal(next.teams[0].h,82)
  assert.equal(next.visible.has(c),false)
  assert.deepEqual(edit(s,data,before,value).next,{...layout,rev:data.rev+1})
})
test('a drawing tied to a member disappears while folded and returns on expansion',()=>{
  const {a,b,c,paint}=fixture()
  const D=load('../ui/drawing-data.js')
  const link={kind:'arrow',a:{card:a},b:{card:c}}
  const g=group([a,b])
  const expanded=D.geometry(link,paint([g]))
  assert.ok(expanded)
  assert.equal(D.geometry(link,paint([M.toggle(g)])),null)
  assert.deepEqual(D.geometry(link,paint([g])),expanded)
})
