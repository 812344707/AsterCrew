import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {start} from './worker.mjs'
import {assemble} from './model.mjs'
import {sample,bot,agent,workspace,router} from './fixtures.mjs'

const load=createRequire(import.meta.url)
const B=load('../ui/board-data.js'),G=load('../ui/group.js')
const board=(snapshot,mask=false)=>B.init(snapshot,mask,G)
const select=(d,patch={})=>d.select({...B.blank(),...patch}).rows
function mount(){
  const handlers={},saved=new Map(),{run,calls}=router()
  start({panels:{handle:(k,f)=>{handlers[k]=f},post:()=>{}},
    storage:{get:async k=>saved.get(k),set:async(k,v)=>saved.set(k,v)}},run)
  return {send:(k,p)=>handlers['map.'+k](p),saved,calls}
}

test('worker snapshot keeps real chat, worktree, attached item, and historical dispatch scopes separate',async()=>{
  const {send,calls}=mount()
  const d=board(await send('snapshot'))
  assert.deepEqual(Object.values(d.bucket).map(rows=>rows.length),[2,1,1,1,1,0])
  assert.equal(d.bucket.item[0].route,d.bucket.chat[0].id)
  assert.equal(d.bucket.branch[0].archived,true)
  assert.equal(d.bucket.branch[0].parent,d.bucket.chat[0].id)
  assert.deepEqual(d.select(B.blank()).counts,{all:2,attention:1,running:1})
  assert.ok(!JSON.stringify([...d.all.values()]).includes('MUST_NOT_LEAK'))
  assert.ok(!calls.some(a=>a.includes('open')||a.includes('switch')))
})

test('the board inherits default projects and tags but keeps per-chat overrides and confirmed projects',()=>{
  const b=bot('A',3)
  const raw=sample({bots:[b],spaces:[workspace(),workspace('s','Q')],agents:[agent('A1')]})
  const s=assemble(raw).snapshot
  const [p,q]=s.projects
  s.bots[0].project=q.id
  s.bots[0].tags=['核对']
  p.tags=['已关联']
  const d=board(s)
  assert.equal(select(d,{project:q.id}).length,2)
  assert.equal(select(d,{tag:'已关联'}).length,1)
  assert.equal(select(d,{tag:'核对'}).length,3)
  assert.equal(select(d,{cross:true}).length,3)
  const x=d.bucket.chat.find(x=>x.project===p.id)
  const pinned=assemble(raw,{[x.id]:q.id}).snapshot
  assert.equal(board(pinned).all.get(x.id).project,q.id)
  assert.equal(select(board(pinned),{project:'none'}).length,2)
  assert.equal(select(board(pinned),{cross:true}).length,0)
})

test('item identity survives reordering, detached and snoozed items do not create fake routes or alerts',()=>{
  const b=bot()
  b.items=[{number:9,state:'planned',session:'A0',updated:10,title:'测试甲'},
    {number:2,state:'needs_you',session:'A0',snooze:500,updated:5,title:'测试乙'},
    {number:3,state:'needs_you',session:'gone',updated:8,title:'独立事项'}]
  const read=()=>board(assemble(sample({bots:[b]}),{},300).snapshot)
  const first=read()
  b.items.reverse()
  const next=read()
  for(const v of first.bucket.item)assert.equal(next.all.get(v.id).number,v.number)
  assert.equal(first.bucket.item.length,3)
  assert.equal(first.bucket.chat[0].status,'planned')
  assert.equal(select(first,{kind:'item',state:'snoozed'})[0].number,2)
  const [detached]=select(first,{kind:'item',state:'attention'})
  assert.equal(detached.route,'')
  assert.equal(detached.action,'')
  assert.equal(detached.seen,8)
})

test('large graph preserves totals, access to collapsed groups and unresolved provenance',()=>{
  const bs=Array.from({length:22},(_,i)=>bot('bot'+i))
  const spaces=bs.map((b,i)=>workspace('w'+i,'p'+i))
  const agents=bs.slice(0,-1).map((b,i)=>agent(b.chats[0].session,'w'+i))
  agents.push(agent('separate','w1'),agent('console','w5','working','terminal'))
  const d=board(assemble(sample({bots:bs,agents,spaces})).snapshot)
  const {ps,bs:botGroups,links}=B.graph(d.bucket.talk)
  for(const set of [ps,botGroups,links])assert.equal(set.reduce((n,g)=>n+g.n,0),23)
  for(const set of [ps,botGroups])assert.ok(set.some(g=>g.id==='more'&&g.ids.length))
  assert.equal(ps.at(-1).id,'none')
  assert.equal(botGroups[0].id,'direct')
  assert.equal(d.bucket.terminal.length,1)
  assert.equal(d.bucket.direct.length,1)
})

test('local questions keep unknown timestamps out of age filters and reject unsupported actions',()=>{
  const b=bot('A',3),now=10*86400000
  b.chats[0].updated=0
  const d=board(assemble(sample({bots:[b],agents:[agent('A1')]}),{},now).snapshot)
  const ask=msg=>B.parse(msg,d)
  assert.equal(d.select(ask('哪些对话超过三天没有更新？').q).rows.length,1)
  assert.equal(ask('哪些 Bot 对话还没有归属？').q.project,'none')
  assert.equal(ask('按项目比较状态分布').q.chart,'bars')
  assert.equal(ask('按机器人统计工作量').q.byBot,true)
  assert.equal(ask('哪些对话在等我确认').q.state,'attention')
  for(const text of ['删除任务','重启机器人','这个月费用','上周趋势','待归属的跨项目 Bot','查找不存在的示例'])assert.ok(ask(text).error)
})

test('masked data hides item labels and workspace names as well as tags and chat titles',async()=>{
  const s=await mount().send('snapshot')
  s.bots[0].tags=['屏幕隐藏']
  const d=board(s,true)
  assert.deepEqual(d.tags,[])
  assert.ok(B.parse('搜索 示例',d).error)
  assert.ok(!/复核|助手 A|示例|次要任务|演示派工|屏幕隐藏/.test(JSON.stringify([...d.all.values(),...d.projects,...d.bots])))
})

test('saved views use a separate revision, discard extraneous fields and reject queries with free text',async()=>{
  const {send,saved,calls}=mount()
  const view={id:'one',name:'等我',q:{...B.blank(),state:'attention',extra:'ignored'},raw:'ignored'}
  assert.deepEqual(await send('views'),{ok:true,rev:0,views:[]})
  const r=await send('saveViews',{rev:0,views:[view]})
  assert.equal(r.rev,1)
  assert.equal(JSON.stringify([...saved.values()]).includes('ignored'),false)
  assert.equal((await send('saveViews',{rev:0,views:[]})).code,'stale')
  view.q.term='示例关键词'
  assert.equal((await send('saveViews',{rev:1,views:[view]})).code,'invalid')
  assert.equal((await send('views')).views[0].q.term,'')
  assert.deepEqual([...saved.keys()],['dashboard-views.v1'])
  assert.equal(calls.length,0)
})
