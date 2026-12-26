import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {assemble} from './model.mjs'
import {workspace,agent,bot,sample} from './fixtures.mjs'

const load=createRequire(import.meta.url)
const menu=load('../ui/map-menu.js'),T=load('../ui/tree-data.js')
const B=load('../ui/board-data.js'),G=load('../ui/group.js')
const ids=groups=>groups.flat().map(i=>i.id)
function fixture(mask=false){
  const main={...workspace(),branch:'main',defaultBranch:true}
  const child={...workspace('child'),parent:main.wid,parentInstance:main.instance,branch:'task'}
  const folder={...workspace('folder','Q'),workspaceKind:'folder'}
  const {snapshot:s}=assemble(sample({
    spaces:[main,child,folder],agents:[agent('A0','home'),agent('first')],bots:[bot(),bot('B',0)]
  }))
  const [p,other]=s.projects,[w,c,f]=s.workspaces,[a,b]=s.bots
  const desk=s.desk={available:true,pins:[p.id,a.id],unread:[w.id,a.id]}
  const tree=T.build(B.init(s,mask,G),7,true,{bots:true})
  const view=T.layout(tree,{level:'all'})
  const groups=(x,plan=view)=>menu.card(plan.visible.get(x.id),{
    mask,desk,hub:plan.hub.n.id===x.id,createTitle:n=>n.kind==='project'?'新建一级工作区':'新建子分支工作区'
  })
  return {p,other,w,c,f,a,b,tree,view,desk,groups,actions:(...args)=>ids(groups(...args))}
}

test('the overview offers actions for the selected project, workspace or Bot only',()=>{
  const {actions,p,w,c,a,b}=fixture()
  assert.deepEqual(actions(p),['collapse','create','edit','remove'])
  assert.deepEqual(actions(w),['visit','inspect','collapse','create','add','read'])
  assert.deepEqual(actions(c),['visit','inspect','create','add'])
  assert.deepEqual(actions(a),['visit','inspect','edit','remove','read'])
  assert.deepEqual(actions(b),['inspect','edit','add'])
})
test('the creation command distinguishes top-level and child targets and excludes folders',()=>{
  const {p,w,c,f,other,a,groups}=fixture()
  const create=x=>groups(x).flat().find(i=>i.id==='create')?.label
  assert.equal(create(p),'新建一级工作区')
  assert.equal(create(w),'新建子分支工作区')
  assert.equal(create(c),'新建子分支工作区')
  for(const x of [f,other,a])assert.equal(create(x),undefined)
})
test('navigation into a local map is disabled even for an old focused position',()=>{
  const {tree,actions,p,w}=fixture()
  const collapsed=T.layout(tree,{level:'projects'})
  assert.ok(actions(p,collapsed).includes('expandOne'))
  assert.ok(!actions(p,collapsed).includes('collapse'))
  for(const x of [p,w]){
    const inside=actions(x,T.layout(tree,{focus:x.id,level:'all'}))
    assert.ok(!inside.some(k=>['focus','up','collapse','expandOne'].includes(k)))
  }
  const filtered=T.layout(tree,{query:'工作区 w',level:'all'})
  assert.ok(!actions(w,filtered).includes('collapse'))
})
test('bookmark and unread commands follow current state and do not mutate the data used to build the menu',()=>{
  const {actions,a,w,tree,desk}=fixture()
  const before=structuredClone(desk)
  for(const x of [a,w])assert.ok(actions(x).includes('read'))
  assert.deepEqual(desk,before)
  desk.pins=[]
  tree.nodes.get(a.id).unread=false
  assert.deepEqual(actions(a),['visit','inspect','edit','add'])
  desk.available=false
  for(const x of [a,w])assert.ok(!actions(x).some(k=>['read','remove','add'].includes(k)))
})
test('privacy mode hides actions for visiting, editing, creating and tracking, even with a previous unread entry',()=>{
  const {actions,view}=fixture(true)
  for(const b of view.boxes)assert.ok(actions(b.n).every(k=>['collapse','expandOne'].includes(k)))
})
test('group commands follow membership, lock state and privacy mode',()=>{
  const {view,a,p,w}=fixture()
  const cmds=(n,over={})=>ids(menu.card(view.visible.get(n.id),{groups:true,createTitle:()=>'',...over})).filter(k=>k.startsWith('group'))
  for(const node of [a,w,p]){
    assert.deepEqual(cmds(node),['groupJoin'])
    assert.deepEqual(cmds(node,{locked:true}),[])
    view.visible.get(node.id).team='group'
    assert.deepEqual(cmds(node),['groupEdit','groupRemove'])
    assert.deepEqual(cmds(node,{mask:true}),[])
  }
  const loose={n:{kind:'talk',row:{action:'chat'}}}
  const commandsFor=opts=>ids(menu.card(loose,{groups:true,...opts}))
  assert.ok(commandsFor({}).includes('hideTalk'))
  assert.ok(commandsFor({}).includes('groupJoin'))
  for(const opts of [{locked:true},{mask:true}])assert.ok(!commandsFor(opts).includes('hideTalk'))
  loose.team='group'
  assert.ok(!commandsFor({}).includes('hideTalk'))
  const commands=(mask,count)=>ids(menu.canvas({...options,mask,drawing:true,groupCount:count})).filter(k=>k.startsWith('group'))
  assert.deepEqual(commands(false,0),['groupNew'])
  assert.deepEqual(commands(false,2),['groupNew','groupManage'])
  assert.deepEqual(commands(true,2),[])
})
const options={scopes:{all:'所有',projects:'项目',bots:'Bot'},scope:'all',layers:'projects',active:true,timed:false,
  frequency:true,schedules:true,arrange:true,filtered:true}
test('the blank canvas menu mirrors the current mode, filter, layout and viewport choices',()=>{
  const groups=menu.canvas(options)
  const entries=groups.flat()
  assert.equal(new Set(ids(groups)).size,entries.length)
  assert.deepEqual(groups[0].filter(k=>k.selected).map(k=>k.id),['scope-all'])
  assert.deepEqual(entries.filter(k=>k.current).map(k=>k.id),['projects'])
  assert.deepEqual(entries.filter(k=>k.checked).map(k=>k.id),['active'])
  for(const cmd of ['home','fit','center','arrange','next','refresh'])assert.ok(ids(groups).includes(cmd))
  assert.equal(menu.canvas({...options,full:true}).flat().find(k=>k.id==='full').label,'退出专注画布')
})
test('the canvas menu omits unavailable filters, layer commands in Bot mode and unsafe actions',()=>{
  const groups=menu.canvas({...options,mask:true,scope:'bots',frequency:false,schedules:false,loading:true,filtered:false})
  assert.deepEqual(ids(groups),['scope-all','scope-projects','scope-bots','fit','center','full'])
  assert.deepEqual(groups[0].filter(k=>k.selected).map(k=>k.id),['scope-bots'])
  assert.ok(!ids(menu.canvas({...options,arrange:false})).includes('arrange'))
})
test('context menus flip near the bottom-right and stay fully inside narrow or short views',()=>{
  const point=(x,y)=>({left:x,right:x,top:y,bottom:y})
  assert.deepEqual(menu.place(point(500,400),228,240,1000,800),{left:505,top:405})
  assert.deepEqual(menu.place(point(990,790),228,240,1000,800),{left:757,top:545})
  for(const [vw,vh] of [[200,170],[288,344],[318,680],[360,700],[1480,910]]){
    for(const x of [0,vw/2,vw])for(const y of [0,vh/2,vh]){
      const w=Math.min(vw-16,228),h=Math.min(vh-16,473)
      const {left,top}=menu.place(point(x,y),w,h,vw,vh)
      assert.ok(left>=8&&top>=8&&left+w<=vw-8&&top+h<=vh-8)
    }
  }
})
