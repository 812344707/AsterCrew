import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {assemble} from './model.mjs'
import {sample,workspace,bot,agent} from './fixtures.mjs'
const load=createRequire(import.meta.url)
const T=load('../ui/tree-data.js'),O=load('../ui/overview-data.js')
const B=load('../ui/board-data.js'),G=load('../ui/group.js')
function example(mask=false){
  const p='示例项目甲',q='示例项目乙'
  const first=workspace('first',p),other=workspace('other',q)
  first.name=other.name='main'
  const nested={...workspace('nested',p),parent:first.wid,parentInstance:first.instance}
  const agents=[agent('a','run','working'),agent('b','run','working'),agent('c','nested'),agent('d','nested')]
  const {snapshot:s}=assemble(sample({spaces:[first,nested,workspace('run',p),workspace('idle',p),workspace('free',p),other],bots:[bot()],agents}))
  const [base,child,run,idle,free,second]=s.workspaces.map(w=>w.id)
  const project=s.workspaces[0].project,botId=s.bots[0].id
  s.desk={pins:[project,base,botId],unread:[child,botId,second],unreadRows:s.workspaces[1].members}
  const tree=T.build(B.init(s,mask,G),7,true,{bots:true})
  return {s,tree,project,base,child,run,idle,free,second,botId}
}
test('compact inherited signal counts distinct unpinned branches only, independently of the direct read filter',()=>{
  const {tree,s,base,project,child,botId}=example()
  const pins=s.desk.pins
  assert.equal(O.inheritedUnread(tree,pins),1)
  assert.equal(O.inheritedUnread(tree,[base]),1)
  assert.equal(O.inheritedUnread(tree,[botId]),0)
  assert.equal(O.inheritedUnread(tree,[...pins,child]),0)
  assert.deepEqual(O.marked(tree,[project,base],'','unread'),[])
  assert.deepEqual(O.statusCounts(tree,pins,true,'',T),{running:0,unread:1})
  assert.deepEqual(O.statusCounts(tree,pins,false,'',T),{running:1,unread:2})
  assert.deepEqual(O.marked(tree,pins,'','unread').map(n=>n.id),[botId])
})
test('duplicate workspace hints distinguish projects before filtering and never expose hidden project names',()=>{
  for(const masked of [false,true]){
    const {tree,base,second,botId}=example(masked)
    const pins=[base,second,botId,base]
    const labels=O.duplicateLabels(tree,pins)
    assert.equal(O.duplicateLabels(tree,[base,botId,base]).size,0)
    assert.deepEqual([...labels.values()],masked?[]:['示例项目甲','示例项目乙'])
    assert.deepEqual(O.marked(tree,pins,'示例项目乙').map(n=>n.id),masked?[]:[second])
    assert.deepEqual(O.marked(tree,pins,'项目甲 main').map(n=>n.id),masked?[]:[base])
    assert.equal(O.statusCounts(tree,pins,true,'示例项目乙',T).unread,masked?0:1)
  }
})
test('folded project totals count workspace owners once and exclude Bot and grouped workspace activity',()=>{
  const {tree,project,child,run}=example()
  const opts={width:880,scope:'all'},box=o=>T.layout(tree,{...opts,...o}).visible.get(project)
  assert.deepEqual(box({}).summary,{running:1,unread:1})
  assert.ok(!box({}).n.running&&!box({}).n.unread)
  assert.equal(box({level:'all'}).summary,undefined)
  const shut=new Set([project])
  assert.deepEqual(box({shut,scope:'projects'}).summary,{running:1,unread:1})
  assert.deepEqual(box({shut,groups:[{members:[child]}]}).summary,{running:1,unread:0})
  assert.equal(box({shut,groups:[{members:[child,run],collapsed:true}]}).summary,undefined)
  assert.equal(box({scope:'bots'}),undefined)
})
test('temporary drill-down reveals matching paths only and leaves other projects, read flags and folds intact',()=>{
  const {tree,project,child,run,base,idle,free,second,s}=example()
  const shut=new Set([project,base]),before=JSON.stringify(s.desk)
  const plan=kind=>T.layout(tree,{width:1200,level:'all',shut,peek:kind&&{id:project,kind}})
  const u=plan('unread'),r=plan('running')
  assert.equal(u.visible.get(project).peek,'unread')
  assert.equal(u.visible.get(project).summary,undefined)
  for(const k of [base,child,second])assert.ok(u.visible.has(k))
  for(const k of [idle,run,free])assert.ok(!u.visible.has(k))
  assert.ok(r.visible.has(run)&&r.visible.has(second)&&!r.visible.has(base)&&!r.visible.has(child))
  assert.deepEqual([...shut],[project,base])
  assert.deepEqual(plan().visible.get(project).summary,{running:1,unread:1})
  assert.equal(JSON.stringify(s.desk),before)
  tree.nodes.get(child).unread=false
  assert.equal(plan('unread').visible.get(project).peek,null)
  assert.deepEqual(plan('unread').visible.get(project).summary,{running:1,unread:0})
})
