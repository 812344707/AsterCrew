import {test} from 'node:test'
import assert from 'node:assert/strict'
import {assemble,stateOf,keyOf} from './model.mjs'
import {collector} from './collect.mjs'
import {sample,agent,bot,workspace,router} from './fixtures.mjs'

test('needs_you wins over a completed reply, and a snoozed item waits',()=>{
  const done=agent('Z')
  assert.equal(stateOf(done,null,[{state:'needs_you'}]),'attention')
  assert.equal(stateOf(done,null,[{state:'needs_you',snooze:301}],300),'done')
  assert.equal(stateOf(done,null,[{state:'needs_you',snooze:301}],302),'attention')
  for(const [state,expected] of [['waiting','attention'],['blocked','attention'],['working','running'],['failed','error'],['done','done'],['other','unknown']])
    assert.equal(stateOf({state}),expected)
  assert.equal(stateOf(done,{interrupted:true}),'error')
  assert.equal(stateOf(null,null,[{state:'planned'}]),'planned')
  assert.equal(stateOf(null,null,[{state:'in_progress'}]),'progress')
  assert.equal(stateOf(null,null,[{state:'waiting'}]),'waiting')
})
test('all Bot chats remain visible with incomplete agent coverage and duplicate titles',()=>{
  const b=bot('A',11)
  for(const c of b.chats)c.title='同名标题'
  b.items=[{number:7,state:'needs_you',session:'A1',title:'答复事项'},
    {number:8,state:'needs_you',session:'lost',title:'落单事项'}]
  const {snapshot:s,routes}=assemble(sample({bots:[b],agents:[agent('A0'),agent('A1')]}))
  assert.equal(s.rows.length,12)
  assert.equal(s.rows.filter(x=>x.kind==='chat').length,11)
  assert.equal(s.rows.filter(x=>x.status==='unknown').length,9)
  assert.equal(s.rows.filter(x=>x.status==='attention').length,2)
  assert.deepEqual(s.rows[1].items,[7])
  assert.equal(s.rows[1].attention,'答复事项')
  assert.equal(s.rows.at(-1).action,'')
  const chats=[...routes.values()].filter(x=>x.kind==='chat')
  assert.equal(chats.length,11)
  assert.equal(new Set(chats.map(x=>x.chat)).size,11)
})
test('only explicit, unique chat ownership can set a project, and pinning is reversible',()=>{
  const w={...workspace(),owner:'A',origin:'A0'}
  const w2={...workspace('s','Q'),owner:'A',origin:'A0'}
  const data=sample({spaces:[w]})
  const first=assemble(data).snapshot.rows[0]
  assert.equal(first.project,keyOf('project','repo-P'))
  data.spaces.push(w2)
  assert.equal(assemble(data).snapshot.rows[0].project,'')
  const manual=assemble(data,{[first.id]:first.project}).snapshot.rows[0]
  assert.equal(manual.project,first.project)
  assert.equal(manual.manual,true)
  assert.equal(assemble(data).snapshot.rows[0].manual,false)
  assert.equal(assemble(data,{[first.id]:'missing'}).snapshot.rows[0].project,'')
})
test('workspace relationships require identical parent instances and stay separate from agent ancestry',()=>{
  const child={...workspace('s'),parent:'w',parentInstance:'instance-w'}
  const data=sample({spaces:[workspace(),child],agents:[agent('open','s','working')]})
  const s=assemble(data).snapshot
  assert.equal(s.workspaces[1].parent,s.workspaces[0].id)
  assert.equal(s.workspaces[1].status,'running')
  assert.deepEqual(s.workspaces[1].members,[s.rows[1].id])
  assert.equal(s.rows[1].parent,'')
  child.parentInstance='recycled'
  const s2=assemble(data).snapshot
  assert.equal(s2.workspaces[1].parent,'')
  assert.ok(s2.warnings.length)
})
test('dispatch links are transitive, known child sessions reuse the corresponding row',()=>{
  const relations=[
    {id:'1',parent:'A0',child:'D',wid:'w'},
    {id:'2',parentDispatch:'1',state:'completed',wid:'w'}]
  const {snapshot:{rows}}=assemble(sample({relations,agents:[agent('D')]}))
  assert.equal(rows.length,3)
  assert.equal(rows[1].kind,'direct')
  assert.equal(rows[1].parent,rows[0].id)
  assert.equal(rows[2].parent,rows[1].id)
  assert.equal(rows[2].archived,true)
  assert.equal(rows[2].action,'workspace')
})
test('contradictory and cyclic task relationships cannot silently create a wrong tree',()=>{
  const data=sample({agents:[agent('D'),agent('E')],relations:[
    {id:'1',parent:'A0',child:'E'},{id:'2',parent:'D',child:'E'},
    {id:'3',parent:'A0',child:'D'},{id:'4',parent:'D',child:'A0'}]})
  const {snapshot:s}=assemble(data)
  assert.equal(s.rows.find(x=>x.title==='任务 E').parent,'')
  assert.equal(s.rows.filter(x=>x.parent).length,1)
  assert.ok(s.warnings.length>=2)
})
test('matching pane provenance is displayed as a sub-session',()=>{
  const w=workspace()
  w.agents=[{session:'D',pane:'pane-D',parentPane:'pane-A0'}]
  const {snapshot:s}=assemble(sample({spaces:[w],agents:[agent('A0'),agent('D')]}))
  assert.equal(s.rows[1].via,'子会话')
  assert.equal(s.rows[1].parent,s.rows[0].id)
})
test('when a source is lost, retain the rest without an invented status or raw errors',async()=>{
  const {run}=router({failing:'agent list'})
  const data=await collector(run)()
  assert.ok(data.warnings.includes('会话状态不可用'))
  assert.ok(data.bots.length)
  assert.doesNotMatch(JSON.stringify(data),/MUST_NOT_LEAK/)
  await assert.rejects(collector(async()=>{throw new Error('sensitive')})(),/runtime_unavailable/)
})
test('foreign hosts, prose and activity fields are dropped, finished dispatch lookups are cached',async()=>{
  const {calls,run}=router()
  const read=collector(run)
  const raw=await read()
  assert.doesNotMatch(JSON.stringify(raw),/MUST_NOT_LEAK/)
  assert.equal(raw.agents.length,2)
  assert.equal(raw.spaces.length,2)
  assert.equal(raw.bots[0].chats.length,1)
  const s=assemble(raw).snapshot
  assert.doesNotMatch(JSON.stringify(s),/\/test\/only|term_D|orca_session_id:|instance-w|MUST_NOT_LEAK/)
  assert.equal(s.rows[0].status,'attention')
  assert.equal(s.rows[2].parent,s.rows[0].id)
  assert.equal(s.workspaces.length,1)
  await read()
  assert.equal(calls.filter(a=>a[1]==='dispatch-show').length,1)
  assert.ok(!calls.some(a=>a.includes('send')||a.includes('open')||a.includes('read')))
})
test('same-name Bot inventory is skipped instead of joining chats under the wrong owner',async()=>{
  const {calls,run}=router({sameName:true})
  const raw=await collector(run)()
  assert.equal(raw.bots.length,2)
  assert.ok(raw.warnings.length)
  assert.equal(calls.filter(x=>x[1]==='chats').length,0)
})
test('duplicate chat records do not create duplicate nodes or unmatch a remaining item',()=>{
  const b=bot()
  b.chats.push({...b.chats[0]})
  b.items.push({number:1,session:'A0',state:'planned',title:'准备质检表'})
  const {snapshot:s}=assemble(sample({bots:[b]}))
  assert.equal(s.rows.length,1)
  assert.ok(s.warnings.some(x=>x.includes('去重')))
  assert.deepEqual(s.rows[0].itemInfo,[{id:keyOf('item','A',1),number:1,seen:0,status:'planned',title:'准备质检表'}])
})
test('snapshot size limit prioritizes actionable rows and prevents dangling identifiers',()=>{
  const b=bot('A',1203)
  b.items=[{number:3,state:'needs_you',session:'A2'}]
  const {snapshot:s,routes}=assemble(sample({bots:[b],spaces:[],relations:[{id:'D',parent:'A0',child:'A2'}]}))
  assert.equal(s.rows.length,1200)
  assert.equal(s.rows[0].status,'attention')
  assert.equal(s.rows[0].parent,'')
  assert.equal(routes.size,1200)
  assert.ok(s.warnings.length)
})
