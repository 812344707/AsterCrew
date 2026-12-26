import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {sample,agent,bot,workspace} from './fixtures.mjs'
import {assemble} from './model.mjs'
const require=createRequire(import.meta.url)
const {build}=require('../ui/group.js')
const {plan}=require('../ui/layout.js')
const base=()=>({mode:'projects',status:'all',mask:false,query:'',expanded:new Set(),collapsed:new Set(),focus:''})
function projection(extra={}){
  const data=sample({bots:[bot('A',2),bot('B',0)],agents:[agent('D','w','working')],
    relations:[{id:'X',state:'completed',parent:'A0',title:'图表回顾'},
               {id:'Y',state:'failed',parentDispatch:'X',title:'校对年龄'}]})
  const s=assemble(data).snapshot
  return [s,build(s,{...base(),...extra})]
}
test('Bot view includes idle Bots, unmatched direct sessions have an explicit group',()=>{
  const [s,p]=projection({mode:'bots'})
  assert.equal(p.counts.all,3)
  assert.equal(p.groups.length,3)
  assert.ok(p.groups.some(g=>g.id===s.bots[1].id && !g.rows.length))
  assert.ok(p.groups.some(g=>g.id==='other' && g.rows.length===1))
  assert.equal(projection({mode:'bots',status:'running'})[1].groups.length,1)
})
test('title search and state filter retain upstream nodes, but count only actual matches',()=>{
  const [s,p]=projection({mode:'branches',status:'error',query:'年龄'})
  assert.equal(p.counts.all,3)
  assert.equal(p.kept.length,1)
  assert.equal(p.groups[0].head.id,s.rows[0].id)
  assert.equal(p.byId.size,3)
  assert.equal(p.childRows(p.groups[0].roots[0])[0].title,'校对年龄')
  assert.equal(projection({query:'校对年龄'})[1].kept.length,0)
})
test('privacy mode removes all titles, labels and workspace names from the projection and search',()=>{
  const [s,p]=projection({mask:true})
  assert.ok(!p.subtitle(p.kept[0]).includes('助手 A'))
  assert.doesNotMatch(JSON.stringify([...p.all.values(),...p.groups,...p.bots.values(),...p.projects.values()]),/助手 A|任务 D|图表回顾|会话 A0|校对年龄|工作区 w/)
  assert.equal(projection({mask:true,query:'校对年龄',mode:'branches'})[1].kept.length,0)
  assert.ok(s.rows[0].title.includes('A0'))
})
test('a workspace search can find a member without drawing a spurious task edge',()=>{
  const [s,p]=projection({mode:'spaces',query:'任务 D'})
  assert.equal(p.kept.length,1)
  assert.equal(p.groups[0].roots.length,0)
  assert.equal(p.groups[0].head.members[0],s.rows[2].id)
})
test('graph planning keeps a large team compact and opens a single group in full',()=>{
  const bots=Array.from({length:21},(_,i)=>bot('B'+i+'-',8))
  const s=assemble(sample({bots})).snapshot
  const view={...base(),mode:'bots'}
  const p=build(s,view)
  const overview=plan(p.groups,view,p.childRows,1240)
  assert.equal(overview.nodes.filter(n=>n.type==='summary').length,21)
  assert.equal(overview.nodes.filter(n=>n.type==='row').length,0)
  view.focus=p.groups[0].id
  const focus=plan([p.groups[0]],view,p.childRows,1240)
  assert.equal(focus.nodes.filter(n=>n.type==='row').length,8)
  assert.equal(focus.wires.length,8)
  check(overview)
  check(focus)
})
function check(world){
  assert.ok(world.height>0 && world.width>0)
  for(const a of world.nodes)for(const b of world.nodes){
    if(a===b)continue
    assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2 || Math.abs(a.y-b.y)>=(a.h+b.h)/2,'nodes overlap')
  }
}
test('branches, unassigned chats and expanded multi-project maps do not overlap',()=>{
  const data=sample({bots:[bot('source',7)],agents:[],spaces:[],relations:[]})
  for(let i=0;i<5;i++){
    data.spaces.push(workspace('w'+i,'P'+i))
    for(let j=0;j<10;j++){
      data.agents.push(agent(i+'-'+j,'w'+i))
      data.relations.push({id:i+'-'+j,child:i+'-'+j,parent:j===0?'source'+i:i+'-'+Math.floor((j-1)/2)})
    }
  }
  const s=assemble(data).snapshot
  for(const mode of ['branches','projects','bots','spaces']){
    const view={...base(),mode}
    const p=build(s,view)
    check(plan(p.groups,view,p.childRows,1400))
    view.expanded=new Set(p.groups.map(g=>g.id))
    check(plan(p.groups,view,p.childRows,1100))
    view.collapsed=view.expanded
    check(plan(p.groups,view,p.childRows,780))
  }
})

test('legacy map draws only real groups, no team title or summary connectors',()=>{
  for(const count of [1,4,21]){
    const groups=Array.from({length:count},(_,i)=>({id:'g'+i,roots:[]}))
    const p=plan(groups,base(),()=>[],1200)
    assert.equal(p.nodes.length,count)
    assert.ok(p.nodes.every(n=>n.type===(count>6?'summary':'group')))
    assert.deepEqual(p.wires,[])
    check(p)
  }
})

test('wrapped Bot group names use measured heights for both the summary grid and focused trees',()=>{
  for(const count of [1,5,21]){
    const groups=Array.from({length:count},(_,i)=>({id:'bot'+i,roots:i%2?[]:[{id:'row'+i}]}))
    const heights=new Map(groups.map((g,i)=>[g.id,[302,133,116,188][i%4]]))
    for(const width of [320,980,1440]){
      const view={...base(),mode:'bots',focus:count===1?groups[0].id:''}
      const world=plan(groups,view,()=>[],width,heights)
      check(world)
      const cards=world.nodes.filter(n=>n.type!=='row')
      assert.equal(cards.length,count)
      for(const n of cards){
        assert.equal(n.h,heights.get(n.data.g.id))
        assert.ok(n.y-n.h/2>=world.top&&n.y+n.h/2<=world.top+world.height)
      }
    }
  }
})
