// Only synthetic SQLite fixtures. Never touches the desktop client's database.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {assemble,keyOf} from './model.mjs'
import {sample,bot,agent,workspace,router} from './fixtures.mjs'
import {start} from './worker.mjs'
import {listedSessions,calendar,readFrequency} from './frequency.mjs'

const load=createRequire(import.meta.url)
const B=load('../ui/board-data.js'),G=load('../ui/group.js'),T=load('../ui/tree-data.js')
const deps=(s,masked=false)=>B.init(s,masked,G)
const now=new Date(2026,0,3,12).getTime(), days=calendar(now),first=days[0]
const ids=[0,1,2,3].map(i=>'00000000-0000-4000-a000-00000000000'+i)
const raw=()=>sample({bots:[],agents:ids.slice(0,3).map(id=>agent(id))})

const create=`
CREATE TABLE journal_chat_state(session_id TEXT,epoch TEXT);
CREATE TABLE journal_delivered_prompts(session_id TEXT,epoch TEXT,item_id TEXT);
CREATE TABLE journal_items(session_id TEXT,epoch TEXT,item_id TEXT,root INTEGER,hidden INTEGER,
  prompt INTEGER,message_role TEXT,subagent_row INTEGER,command_entry INTEGER);
CREATE TABLE journal_submission_attempts(session_id TEXT,epoch TEXT,item_id TEXT,message_id TEXT,
  admitted_personal INTEGER,submitted_at INTEGER,current INTEGER,dispatch_state TEXT,request_failure INTEGER);
INSERT INTO journal_chat_state VALUES ('${ids[0]}','live'),('${ids[1]}','live'),('${ids[3]}','live');
`
function message(n,{session=0,epoch='live',id=n,at=now-10,mine=1,current=1,failed=0,status='accepted',root=1,hidden=0,prompt=1,role='user',child=0,command=0,missing=false,delivered=true}={}){
  const prefix=`'${ids[session]}','${epoch}','i${n}'`
  return [
    delivered?`INSERT INTO journal_delivered_prompts VALUES(${prefix});`:'',
    `INSERT INTO journal_items VALUES(${prefix},${root},${hidden},${prompt},'${role}',${child},${command});`,
    missing?'':`INSERT INTO journal_submission_attempts VALUES(${prefix},'m${id}',${mine},${at},${current},'${status}',${failed});`
  ].join('\n')
}

test('read-only daily query excludes failed, duplicate, subagent, terminal, wrong epoch and unlisted records',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'map-time-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const db=join(dir,'agent-session-domain.db')
  const sql=create+[
    {},{id:0},{at:days[29]},{at:days[29]-1},{at:days[23]},{at:first},{at:first-1},
    {mine:0},{current:0},{failed:1},{status:'rejected'},{root:0},{hidden:1},{prompt:0},
    {role:'assistant'},{child:1},{command:1},{missing:true},{epoch:'old'},{session:3},
    {delivered:false},{at:now+86400000},{at:0}
  ].map((options,i)=>message(i,options)).join('\n')
  execFileSync('/usr/bin/sqlite3',['-batch','-bail','-init','/dev/null',db],{input:sql})
  const before=await readFile(db)
  const source=raw()
  source.agents.push(agent(ids[3],'w','working','terminal'))
  const result=await readFrequency(source,now,dir)
  assert.equal(result.ok,true)
  assert.deepEqual(await readFile(db),before)
  assert.equal(result.records.size,2)
  assert.deepEqual(result.records.get(ids[0]),{daily:[[0,1,1],[23,1,1],[28,1,1],[29,2,3]],undated:3})
  assert.deepEqual(result.records.get(ids[1]),{daily:[],undated:0})
  const s=assemble({...source,frequency:result},{},now).snapshot
  assert.equal(JSON.stringify(s.frequency).includes('00000000-0000-4000'),false)
  assert.equal(Object.keys(s.frequency.chats).length,2)
  const d=deps(s),personal=T.build(d),all=T.build(d,7,false)
  assert.equal(personal.root.total,4)
  assert.equal(personal.root.covered,2)
  assert.equal(personal.root.partial,true)
  assert.equal(personal.root.undated,3)
  assert.equal(personal.root.active,1)
  assert.equal(all.root.total,5)
  assert.equal(T.build(d,30).root.total,5)
  assert.equal(personal.root.entries.filter(x=>x.known&&x.total===0).length,1)
  assert.equal(personal.root.entries.filter(x=>!x.known).length,1)
})

test('missing data and unknown schemas never turn last update times into counts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'map-time-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const source=raw()
  assert.equal((await readFrequency(source,now,dir)).ok,false)
  const db=join(dir,'agent-session-domain.db')
  await writeFile(db,'not a sqlite database')
  source.frequency=await readFrequency(source,now,dir)
  assert.equal(source.frequency.ok,false)
  const tree=T.build(deps(assemble(source,{},now).snapshot))
  assert.equal(tree.root.known,false)
  assert.equal(tree.top(tree.root).length,0)
  assert.equal(tree.root.entries.length,3)
  assert.equal(tree.projects.length,1)
  assert.equal((await readFile(db,'utf8')),'not a sqlite database')
})
test('the local calendar starts at civil midnight and stays correct across a year boundary',()=>{
  assert.equal(days.length,30)
  assert.equal(new Date(days[0]).getFullYear(),2025)
  assert.equal(new Date(days[29]).getDate(),3)
  for(const mark of days)assert.equal(new Date(mark).getHours(),0)
})
test('scope is limited to unique public chat handles even for hostile input',()=>{
  const a=raw()
  a.agents.push(agent(ids[1]),agent(ids[3],'w','working','terminal'),agent(ids[0]+"' OR 1;"),agent(''))
  assert.deepEqual(listedSessions(a),ids.slice(0,3))
  a.bots=[bot()]
  a.bots[0].chats[0].session=ids[3]
  assert.deepEqual([...listedSessions(a)].sort(),ids)
})
function hierarchy(){
  const a=bot('A',2),b=bot('B',1)
  const spaces=[workspace(),{...workspace('child'),parent:'w',parentInstance:'instance-w'},workspace('nested','Q'),workspace('empty','R')]
  const agents=[agent('W0'),agent('W1','child'),agent('Z','nested'),agent('console','w','done','terminal')]
  const counts=[['A0',5],['A1',2],['B0',1],['W0',3],['W1',6],['Z',8]]
  const frequency={ok:true,days,records:new Map(counts.map(([id,n])=>[id,{daily:[[29,n,n+1],[25,n,2*n],[11,8,8]],undated:0}]))}
  const base=sample({bots:[a,b],spaces,agents,frequency})
  const p=keyOf('project','repo-P'),q=keyOf('project','repo-Q')
  const s=assemble(base,{[keyOf('chat','A','A0')]:q,[keyOf('chat','B','B0')]:q},now).snapshot
  s.projects.find(x=>x.id===q).parent=p
  s.projects.find(x=>x.id===q).tags=['专项核对']
  s.bots[1].parent=s.bots[0].id
  s.bots[0].tags=['机器人标签']
  return {s,p,q}
}
test('project ancestry and workspace branches roll up activity without talk or Bot nodes or double counting',()=>{
  const {s,p,q}=hierarchy()
  const tree=T.build(deps(s)),get=id=>tree.nodes.get(id)
  assert.ok([...tree.nodes.values()].every(n=>!['talk','bot'].includes(n.kind)))
  assert.equal(tree.spaceParents,1)
  assert.equal(tree.projectParents,1)
  assert.equal(tree.root.total,34)
  assert.equal(tree.root.entries.length,3)
  assert.equal(new Set(tree.root.entries.map(x=>x.id)).size,3)
  assert.equal(tree.pending.total,0)
  assert.ok(!tree.root.children.includes(tree.pending))
  assert.equal(get(p).total,34)
  assert.equal(get(q).total,16)
  assert.equal(get(q).parent,p)
  assert.equal(tree.projects.find(x=>x.label==='R').total,0)
  const walk=id=>tree.path(get(id)).map(x=>x.kind)
  const childSpace=s.workspaces.find(w=>w.title.includes('child'))
  assert.deepEqual(walk(childSpace.id),['project','space','space'])
  assert.equal(tree.top(tree.root,6)[0].total,16)
  assert.equal(tree.top(tree.root,5).length,0)
  assert.equal(T.build(deps(s),30).root.total,58)
})
test('search exposes ancestors without changing their totals, privacy drops all names and tags',()=>{
  const {s,p}=hierarchy()
  const tree=T.build(deps(s))
  const found=T.layout(tree,{query:'专项核对'}).boxes
  assert.ok(found.some(x=>x.n.id===p))
  assert.ok(!found.some(x=>x.n.kind==='space'))
  assert.equal(tree.root.total,34)
  assert.equal(T.layout(tree,{active:true}).boxes.some(x=>x.n.total===0),false)
  const masked=T.build(deps(s,true))
  assert.equal(masked.root.total,tree.root.total)
  assert.equal(T.layout(masked,{query:'专项核对'}).empty,true)
  assert.ok([...masked.nodes.values()].every(n=>!/[0-9]/.test(n.label)))
  assert.ok(![...masked.nodes.values()].some(n=>/任务|助手|child|专项核对|嵌套/.test(n.label)))
})
test('malformed hierarchy cannot loop or attach a workspace from a different project',()=>{
  const {s,p,q}=hierarchy()
  s.projects.find(x=>x.id===p).parent=q
  s.workspaces.find(x=>x.project===q).parent=s.workspaces[0].id
  const tree=T.build(deps(s))
  assert.equal(tree.root.total,34)
  assert.equal(tree.spaceParents,1)
  assert.ok([...tree.nodes.values()].every(n=>tree.path(n).length<10))
})
test('reassigning a Bot chat does not re-read the journal or inject Bot/chat nodes into the workspace tree',async()=>{
  const handlers={},saved=new Map()
  let reads=0
  const {run}=router()
  start({panels:{handle:(k,f)=>{handlers[k]=f},post:()=>{}},storage:{get:async k=>saved.get(k),set:async(k,v)=>saved.set(k,v)}},run,
    async()=>{reads++;return {ok:true,days,records:new Map(['A0','D'].map(id=>[id,{daily:[[28,2,4]],undated:0}]))}})
  const s=await handlers['map.snapshot']()
  const t1=T.build(deps(s))
  assert.equal(t1.root.total,2)
  assert.ok([...t1.nodes.values()].every(n=>!['talk','bot'].includes(n.kind)))
  const a=await handlers['map.assign']({id:s.rows.find(x=>x.kind==='chat').id,project:s.projects[0].id})
  const t2=T.build(deps(a.snapshot))
  assert.equal(t2.root.total,2)
  assert.equal(t2.projects[0].total,2)
  assert.equal(t2.pending.total,0)
  assert.equal(reads,1)
  assert.deepEqual([...saved.keys()],['chat-projects.v1'])
})

test('top-level markers and project edges are weighted by delivered frequency, never by chat count or viewport',()=>{
  const {s,p,q}=hierarchy()
  const tree=T.build(deps(s))
  const plan=T.layout(tree,{level:'all'})
  const get=(list,id)=>list.wires.find(w=>w.to===id)||list.visible.get(id)?.frequency
  const isolated=T.layout(tree,{focus:p,level:'all'})
  assert.ok(get(plan,p).stroke>get(plan,q).stroke)
  assert.equal(get(plan,q).stroke,get(isolated,q).stroke)
  assert.equal(get(plan,q).stroke,get(T.layout(tree,{level:'projects'}),q).stroke)
  for(const w of plan.wires)assert.equal(w.type,tree.nodes.get(w.to).total?'active':'silent')
  assert.equal(T.weight({known:false,total:0},100).type,'unknown')
  const widths=[1,3,11,25,65,101].map(total=>T.weight({known:true,total},101).stroke)
  assert.ok(widths.every((x,i)=>x>0&&(!i||x>widths[i-1])))
  assert.ok(widths.at(-1)<11)
})

test('all workspaces and branches remain reachable on the two-sided canvas and narrow layout',()=>{
  const {s,p}=hierarchy()
  const t=T.build(deps(s))
  const visible=T.layout(t,{level:'all'})
  assert.equal(visible.boxes.filter(b=>b.n.kind==='space').length,t.spaceCount)
  assert.equal(visible.boxes.some(b=>['talk','bot'].includes(b.n.kind)),false)
  assert.equal(T.layout(t,{level:'projects'}).boxes.some(b=>b.n.kind==='space'),false)
  const rId=t.projects.find(x=>x.label==='R').id
  assert.ok(!T.layout(t,{level:'all',shut:new Set([p])}).boxes.some(b=>b.n.kind==='space'&&b.n.scope!==rId))
  for(const width of [340,870,1360]){
    for(const level of ['auto','projects','all']){
      const {boxes,wires}=T.layout(t,{level,width})
      assert.equal(boxes.filter(b=>b.n.parent!=='all').length,wires.length)
      assert.ok(boxes.every(b=>b.n.kind!=='root'))
      assert.ok(boxes.filter(b=>b.n.parent==='all').every(b=>b.frequency))
      assert.equal(new Set(boxes.map(b=>b.n.id)).size,boxes.length)
      assert.ok(wires.every(e=>!e.d.includes('NaN')&&e.from===t.nodes.get(e.to).parent))
      assert.ok(boxes.some(b=>b.x>0))
      assert.equal(boxes.some(b=>b.x<0),width>675)
      for(const [i,a] of boxes.entries())for(const b of boxes.slice(i+1)){
        assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2 || Math.abs(a.y-b.y)>=(a.h+b.h)/2)
      }
    }
  }
})

test('a changed time window preserves branch positions, a silent branch differs from an unreadable one',()=>{
  const {s}=hierarchy()
  const opts={level:'all',order:new Map(),palette:new Map()}
  const A=T.layout(T.build(deps(s)),opts)
  const B=T.layout(T.build(deps(s),30,false),opts)
  const positions=p=>p.boxes.map(b=>[b.n.id,b.x,b.y,b.tint])
  assert.deepEqual(positions(A),positions(B))
  assert.ok(A.wires.some(w=>w.type==='silent')||A.boxes.some(b=>b.frequency?.type==='silent'))
  delete s.frequency
  const C=T.layout(T.build(deps(s)),opts)
  assert.ok(C.wires.every(w=>w.type==='unknown'))
  assert.ok(C.boxes.filter(b=>b.frequency).every(b=>b.frequency.type==='unknown'))
  assert.deepEqual(positions(A),positions(C))
})
