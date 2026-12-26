import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {sample,bot,workspace,agent,router} from './fixtures.mjs'
import {assemble} from './model.mjs'
import {cleanTags,changeOrg,annotate,readOrg,ORG_KEY} from './organization.mjs'
import {start} from './worker.mjs'
const {build,descendants,tagDraft,tagCode}=createRequire(import.meta.url)('../ui/group.js')
const view=(s,more={})=>build(s,{mode:'owners',status:'all',mask:false,query:'',tag:'',...more})
function setup(){
  const raw=sample({bots:[bot('A',3),bot('B'),bot('C',0)],
    agents:[agent('Z','w','working')],spaces:[{...workspace(),owner:'A',origin:'A0'},workspace('w2','Q'),workspace('w3','R')]})
  const model=assemble(raw)
  const s=model.snapshot
  const [a,b,c]=s.bots.map(x=>x.id)
  const [p,q,r]=s.projects.map(x=>x.id)
  return {raw,s,a,b,c,p,q,r}
}
const patch=(kind,id,tags=[],parent='',project='',rev=0)=>({kind,id,tags,parent,project,rev})
test('tags support Unicode and case insensitive deduplication, reject control characters and excessive input',()=>{
  assert.deepEqual(cleanTags([' ＃科研 ','科研','Data',' data  ','跟进   计划']),['科研','Data','跟进 计划'])
  assert.deepEqual(cleanTags([]),[])
  for(const tags of [null,3,[{}],['\n'],['a、b'],['x'.repeat(25)],Array.from({length:13},(_,i)=>String(i))])
    assert.equal(cleanTags(tags),null)
})
test('hierarchy validates identity, same-type superiors and cycles of any length',()=>{
  const {s,a,b,c,p,q,r}=setup()
  for(const [kind,x,y,z,other] of [['project',p,q,r,a],['bot',a,b,c,p]]){
    const first=changeOrg({},s,patch(kind,x,[],y)).next
    const second=changeOrg(first,s,patch(kind,y,[],z)).next
    assert.equal(changeOrg(second,s,patch(kind,z,[],x)).code,'cycle')
    assert.equal(changeOrg(second,s,patch(kind,z,[],z)).code,'cycle')
    assert.equal(changeOrg(second,s,patch(kind,z,[],other)).code,'missing')
    assert.equal(changeOrg(second,s,patch(kind,other,[])).code,'missing')
    assert.equal(changeOrg(second,s,patch(kind,x,[],y)).code,'stale')
    assert.equal(changeOrg(second,s,patch(kind,x,[],'','',1)).next[x].parent,'')
  }
  assert.equal(changeOrg({},s,patch('project',p,[],'',q)).code,'missing')
  assert.equal(changeOrg({},s,patch('bot',a,[],'',b)).code,'missing')
  assert.equal(changeOrg({},s,patch('row',a)).code,'invalid')
  assert.equal(changeOrg({},s,patch('bot','__proto__')).code,'invalid')
})
test('Bot defaults fill only unassigned rows and keep explicit cross-project and manual classifications',()=>{
  const {s,a,p,q,r,raw}=setup()
  const org=changeOrg({},s,patch('bot',a,['协调'],'',q)).next
  const record=s.rows[1].id
  const data=annotate(assemble(raw,{[record]:r}),org).snapshot
  const projection=view(data)
  const byBot=key=>projection.ownerGroups.find(g=>g.id===key).units.find(u=>u.id===a)
  assert.deepEqual(byBot(p).rows.map(x=>x.title),['任务 Z','会话 A0'])
  assert.equal(byBot(q).rows[0].title,'会话 A2')
  assert.equal(byBot(r).rows[0].title,'会话 A1')
  assert.equal(byBot(q).rows[0].source,'沿用 Bot 默认项目')
  assert.equal(data.rows[2].project,'')
  const ids=projection.ownerGroups.flatMap(g=>g.units.flatMap(u=>u.rows.map(x=>x.id)))
  assert.equal(ids.length,new Set(ids).size)
  assert.equal(ids.length,projection.counts.all)
  assert.equal(view(data,{mode:'projects'}).groups.find(g=>g.id===q).rows.length,1)
})
test('an idle Bot and an empty project remain editable, with a visible parent and no fictional conversation',()=>{
  const {s,c,b,q,r}=setup()
  Object.assign(s.bots[1],{project:q})
  Object.assign(s.bots[2],{parent:b,project:q,tags:['备用']})
  Object.assign(s.projects[2],{parent:q})
  const p=view(s)
  const unit=p.ownerGroups.find(g=>g.id===q).units.find(u=>u.id===c)
  assert.equal(unit.depth,1)
  assert.equal(unit.rows.length,0)
  assert.equal(p.ownerGroups.find(g=>g.id===r).depth,1)
  assert.ok(descendants(b,p.entities).has(c))
  const filtered=view(s,{tag:'备用'})
  assert.equal(filtered.kept.length,0)
  assert.equal(filtered.ownerGroups[0].units[0].id,c)
  assert.equal(view(s,{mode:'projects'}).groups.some(g=>g.id===r),true)
})
test('tag filters work on either owner, combine with status and search, and stay out of privacy mode',()=>{
  const {s,a,p}=setup()
  s.bots[0].tags=['保密标签']
  s.projects[0].tags=['Primary']
  assert.equal(view(s,{tag:'#PRIMARY'}).kept.length,2)
  assert.equal(view(s,{query:'#保密标签 A1'}).kept.length,1)
  assert.equal(view(s,{tag:'保密标签'}).kept.every(x=>x.bot===a),true)
  const filter=view(s,{tag:'Primary',status:'running'})
  assert.equal(filter.kept.length,1)
  assert.equal(filter.kept[0].project,p)
  assert.equal(filter.counts.all,2)
  const concealed=view(s,{mask:true})
  assert.equal(concealed.tagMap.size,0)
  assert.doesNotMatch(JSON.stringify([...concealed.entities.values(),...concealed.ownerGroups]),/保密标签|Primary|助手 A|会话 A0/)
})
function local(storage){
  const handlers={},events=[]
  start({panels:{handle:(n,fn)=>handlers[n]=fn,post:name=>events.push(name)},storage},router().run)
  return {events,call:(key,args={})=>handlers['map.'+key](args)}
}
test('entity settings persist through worker recreation, preserve v1 chat pins, and reject stale edits',async()=>{
  const memory=new Map()
  const storage={get:async k=>memory.get(k),set:async(k,v)=>memory.set(k,structuredClone(v))}
  const shell=local(storage)
  const s=await shell.call('snapshot')
  const a=s.bots[0].id,p=s.projects[0].id,id=s.rows[0].id
  await shell.call('assign',{id,project:p})
  const meta=patch('bot',a,['数据','质控'],'',p)
  assert.ok((await shell.call('organize',meta)).ok)
  assert.ok((await shell.call('organize',patch('project',p,['临时']))).ok)
  const other=local(storage)
  const restart=await other.call('snapshot')
  assert.deepEqual(restart.bots[0].tags,meta.tags)
  assert.equal(restart.bots[0].project,p)
  assert.equal(restart.rows[0].manual,true)
  assert.equal(restart.projects[0].tags[0],'临时')
  assert.equal((await other.call('organize',meta)).code,'stale')
  const cleared=await other.call('organize',patch('bot',a,[],'','',1))
  assert.deepEqual(cleared.snapshot.bots[0].tags,[])
  assert.equal(cleared.snapshot.bots[0].project,'')
  assert.deepEqual(memory.get('chat-projects.v1'),{[id]:p})
  assert.doesNotMatch(JSON.stringify(memory.get(ORG_KEY)),/会话 A0|助手 A|示例工作|term_D/)
  assert.equal(shell.events.length,3)
})
test('read failures in the annotation store cannot silently replace existing labels',async()=>{
  let writes=0
  assert.throws(()=>readOrg({bad:'data'}))
  const worker=local({get:async key=>key===ORG_KEY?{bad:'data'}:null,set:async()=>writes++})
  const s=await worker.call('snapshot')
  assert.equal(s.orgAvailable,false)
  assert.equal((await worker.call('organize',patch('bot',s.bots[0].id,['标记']))).code,'storage')
  assert.equal(writes,0)
})
test('a waking worker accepts a verified entity ID even when an edit follows a long idle period',async()=>{
  const store=new Map()
  const storage={get:async k=>store.get(k),set:async(k,v)=>store.set(k,v)}
  const s=await local(storage).call('snapshot')
  const result=await local(storage).call('organize',patch('project',s.projects[0].id,['已核对']))
  assert.equal(result.ok,true)
  assert.equal(result.snapshot.projects[0].tags[0],'已核对')
})

test('tag choices stay in place across check, uncheck and undo, with no changes to the source',()=>{
  const original=['科研','Study A'],known=new Map(['周报','study a','科研'].map(t=>[tagCode(t),t]))
  const draft=tagDraft(original,known)
  const order=[...draft.choices.values()]
  assert.deepEqual(order,['科研','Study A','周报'])
  assert.equal(draft.changed(),false)
  assert.equal(draft.toggle('周报'),'')
  assert.equal(draft.changed(),true)
  assert.deepEqual([...draft.choices.values()],order)
  assert.equal(draft.toggle('周报'),'')
  assert.equal(draft.changed(),false)
  draft.toggle('科研');draft.toggle('科研')
  assert.deepEqual(draft.values(),original)
  draft.toggle('＃ＳＴＵＤＹ   a')
  assert.deepEqual([...draft.selected.values()],['科研'])
  assert.deepEqual([...draft.choices.values()],order)
  assert.equal(draft.add('＃study A、科研，周报; #周报'),'')
  assert.deepEqual([...draft.selected.values()],order)
  assert.deepEqual(original,['科研','Study A'])
  assert.deepEqual([...known.values()],['周报','study a','科研'])
})
test('invalid and over-limit tag additions leave both choices and checked tags intact',()=>{
  const initial=Array.from({length:11},(_,i)=>'标签'+i)
  const d=tagDraft(initial,new Map())
  for(const bad of ['新增、'+('字'.repeat(25)),'新增、越界','新增、危险\u0000输入']){
    assert.ok(d.add(bad))
    assert.deepEqual([...d.selected.values()],initial)
    assert.deepEqual([...d.choices.values()],initial)
  }
  assert.equal(d.add('📖'.repeat(24)),'')
  assert.ok(d.toggle('第十三个'))
  d.toggle('标签2')
  assert.equal(d.toggle('替代'),'')
  assert.deepEqual(cleanTags([...d.selected.values()]),[...d.selected.values()])
})
test('select a project label on a Bot, save and reopen, then uncheck without rewriting project tags',async()=>{
  const memory=new Map()
  const storage={get:async k=>memory.get(k),set:async(k,v)=>memory.set(k,structuredClone(v))}
  const shell=local(storage)
  const first=await shell.call('snapshot'),owner=first.bots[0].id,project=first.projects[0].id
  const linked=await shell.call('organize',patch('project',project,['共享','数据 A']))
  const selected=tagDraft([],view(linked.snapshot).tagMap)
  selected.toggle('共享')
  selected.add('＃数据 a，质控')
  const result=await shell.call('organize',patch('bot',owner,[...selected.selected.values()],'',project))
  assert.ok(result.ok)
  const next=local(storage)
  const opened=view(await next.call('snapshot'))
  const e=opened.entities.get(owner)
  assert.deepEqual(e.tags,['共享','数据 A','质控'])
  const changed=tagDraft(e.tags,opened.tagMap)
  changed.toggle('共享')
  const saved=await next.call('organize',patch(e.kind,e.id,[...changed.selected.values()],e.parent,e.project,e.rev))
  assert.equal(saved.ok,true)
  const final=view(await local(storage).call('snapshot'))
  assert.deepEqual(final.entities.get(owner).tags,['数据 A','质控'])
  assert.equal(final.entities.get(owner).project,project)
  assert.deepEqual(final.entities.get(project).tags,['共享','数据 A'])
})
