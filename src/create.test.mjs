import {listing} from './fixtures.mjs'
// Synthetic inventories. No real CLI invocation, worktree, terminal or notification.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {start} from './worker.mjs'
import {WATCH_KEY} from './watch.mjs'
import {HOME_KEY} from './return-map.mjs'
import {keyOf} from './model.mjs'
const ctx={panel:{surface:'editor',contributionId:'canvas'}}
const make=(n=1)=>({
  workspaceKind:'git',repoId:'private-repo',repo:'示例',worktreeId:'private-wid-'+n,
  hostId:'local',worktreeInstanceId:'private-instance-'+n,path:'/private-path/'+n,
  branch:n===1?'feature/start':'refs/heads/main',defaultBranch:n===2,
  displayName:'工作区'+n,agents:[]
})
const safe=value=>assert.doesNotMatch(JSON.stringify(value),/private-|repoId|worktreeId|"path"|stderr|injected|createTargets|--repo/)
async function setup(options={}){
  const rows=options.rows||[make(),make(2)]
  const store=new Map(),handlers={},calls=[],events=[],opened=[]
  const inv={worktrees:rows,truncated:!!options.truncated}
  const host={call:async (key,p)=>{
    if(key==='statusBar.update')return {}
    if(key==='workspace.list')return {workspaces:rows.map(w=>({id:'worktree:'+w.worktreeId,path:w.path,kind:'worktree'}))}
    if(key==='workspace.open'){opened.push(p.workspaceId);return {opened:!options.noOpen}}
    assert.fail('unexpected host request')
  }}
  const run=async args=>{
    calls.push(args)
    switch(args.slice(0,2).join(' ')){
      case 'worktree ps':return inv
      case 'bot list':return {bots:[]}
      case 'agent list':return {agents:[]}
      case 'orchestration worker-list':return {workers:[]}
      case 'plugin list':return listing()
      case 'plugin open':return {pluginKey:'812344707.astercrew',editorId:'canvas'}
      case 'worktree create':{
        const child={...make(3),displayName:args[5],defaultBranch:false}
        if(args.includes('--parent-worktree')){
          child.parentWorktreeId=rows[0].worktreeId
          child.parentWorktreeInstanceId=rows[0].worktreeInstanceId
        }
        rows.push(child)
        if(options.result)return options.result(child,rows)
        return {worktree:{id:child.worktreeId,path:child.path}}
      }
      default:assert.fail('unexpected command')
    }
  }
  start({host,storage:{get:async k=>store.get(k),set:async(k,v)=>{
    if(options.noPin&&k===WATCH_KEY)throw new Error('private-storage')
    store.set(k,v)
  }},panels:{handle:(k,f)=>handlers[k]=f,post:k=>events.push(k)},
  commands:{register:(k,f)=>handlers[k]=f}},run,null,null)
  const s=await handlers['map.snapshot']()
  const space=s.workspaces[0],project=s.projects[0]
  const create=payload=>handlers['map.createWorkspace']({targetId:space?.id,name:'  实验  ',...payload},ctx)
  return {s,space,project,create,inv,store,handlers,calls,events,opened,
    writes:()=>calls.filter(a=>a[1]==='create')}
}

test('child uses verified local selectors and current ref, pins once and stays on the map',async()=>{
  const f=await setup()
  safe(f.s)
  assert.equal(f.project.defaultBranch,'main')
  assert.equal(f.space.branch,'feature/start')
  assert.equal(f.space.canBranch,true)
  f.inv.worktrees[0].branch='refs/heads/fresh'
  const [r,dup]=await Promise.all([f.create({pin:true,open:false,repoId:'injected',path:'injected'}),f.create()])
  assert.equal(dup.code,'busy')
  assert.deepEqual(f.writes(),[['worktree','create','--repo','id:private-repo','--name','实验',
    '--parent-worktree','worktree:private-wid-1','--base-branch','refs/heads/fresh']])
  assert.deepEqual(f.calls[f.calls.findIndex(a=>a[1]==='create')-1],['worktree','ps','--limit','10000'])
  assert.equal(r.id,keyOf('space','private-wid-3','private-instance-3'))
  assert.equal(r.snapshot.workspaces.find(x=>x.id===r.id).parent,f.space.id)
  assert.deepEqual(r.snapshot.desk.pins,[r.id])
  assert.equal(r.opened,false)
  assert.deepEqual(f.opened,[])
  assert.deepEqual(f.events,['map.changed'])
  assert.deepEqual((await f.handlers['map.snapshot']()).desk.pins,[r.id])
  safe(r);safe([...f.store.values()])
})

test('project creates at top level, uses the Orca default and can locate a unique new row without an ID',async()=>{
  const f=await setup({result:()=>({created:true})})
  assert.ok(f.project.canBranch)
  const r=await f.create({targetId:f.project.id})
  assert.ok(r.ok)
  assert.deepEqual(f.writes()[0],['worktree','create','--repo','id:private-repo','--name','实验','--no-parent'])
  assert.equal(r.snapshot.workspaces.find(x=>x.id===r.id).parent,'')
  assert.deepEqual(r.snapshot.desk.pins,[])
  safe(r)
})

test('advanced options override the base, existing ancestor pin covers the new workspace',async()=>{
  const f=await setup({result:w=>({worktreeId:w.worktreeId})})
  await f.handlers['map.watch']({op:'add',id:f.project.id,rev:f.s.desk.rev})
  const r=await f.create({branch:'dev/实验',baseBranch:'release/v2',pin:true})
  assert.deepEqual(f.writes()[0].slice(-4),['--base-branch','release/v2','--branch','dev/实验'])
  assert.equal(r.pinned,true)
  assert.deepEqual(r.snapshot.desk.pins,[f.project.id])
  safe(r)
})

test('create and enter saves the verified editor position before workspace.open',async()=>{
  // Read only the shipped blank.aimap as the synthetic home marker.
  const home={...make(4),path:fileURLToPath(new URL('../',import.meta.url)),isActive:true}
  const f=await setup({rows:[make(),home]})
  assert.ok((await f.handlers['map.entry']({},ctx)).ok)
  assert.match(f.store.get(HOME_KEY),/^[a-f0-9]{24}$/)
  const position={tab:'tree',x:-57,y:10,zoom:1.12,focus:f.space.id,query:'private-query'}
  const r=await f.create({open:true,position})
  assert.ok(r.ok&&r.opened)
  assert.deepEqual(f.opened,['worktree:private-wid-3'])
  await f.handlers.returnToMap()
  const {resume}=await f.handlers['map.entry']({},ctx)
  assert.equal(resume.tab,'tree');assert.equal(resume.x,-57);assert.equal(resume.focus,f.space.id)
  safe(resume)
})

test('bad names, refs, flags, masked/demo and invalid IDs cannot invoke the CLI',async()=>{
  const f=await setup(),count=f.calls.length
  const invalid=['-head','a b','x\t','\nfoo','\x7f','x..y','x~1','x^','a:b','a?','a*','a[','x\\b','x@{1}',
    'a//b','/a','b/','end.','.hidden','x/.a','x.lock','x.lock/y','@','HEAD',1,null,false,{}]
  for(const field of ['baseBranch','branch'])for(const value of invalid)
    assert.equal((await f.create({[field]:value})).code,'invalid',String(value))
  for(const name of [null,1,'','   ','  -flag','x\ny','x\x00','a\x80','b\t','x'.repeat(81)])
    assert.equal((await f.create({name})).code,'invalid')
  for(const payload of [{mask:true},{demo:true},{open:1},{pin:'true'},{targetId:'x'.repeat(24)},{targetId:'a'.repeat(23)}])
    assert.equal((await f.create(payload)).code,'invalid')
  assert.equal((await f.create({targetId:'f'.repeat(24)})).code,'expired')
  assert.equal(f.calls.length,count)
  assert.ok((await f.create({name:'a'.repeat(80)})).ok)
})

test('fresh inventory rejects changed host, instance, path, kind, repo, duplicates and truncation',async()=>{
  for(const patch of [{hostId:'remote'},{address:{environment:'other'}},{path:'/elsewhere'},
    {worktreeInstanceId:'replacement'},{workspaceKind:'folder'},{repoId:'other'},{botHome:true}]){
    const f=await setup()
    Object.assign(f.inv.worktrees[0],patch)
    assert.equal((await f.create()).code,'expired')
    assert.equal(f.writes().length,0)
  }
  const f=await setup()
  f.inv.truncated=true
  assert.equal((await f.create()).code,'expired')
  assert.equal((await f.create({targetId:f.project.id})).code,'expired')
  f.inv.truncated=false
  f.inv.worktrees.push(make())
  assert.equal((await f.create()).code,'expired')
  assert.equal(f.writes().length,0)
})

test('ambiguous projects and nonlocal or missing repositories never get a project write',async()=>{
  const other={...make(4),repoId:'another'}
  for(const opts of [{rows:[make(),other]},{rows:[{...make(),workspaceKind:'folder'}]},
    {rows:[{...make(),repoId:''}]},{truncated:true}]){
    const f=await setup(opts)
    assert.ok(f.s.projects.every(p=>p.canBranch===false))
    assert.equal((await f.create({targetId:f.project.id})).code,'expired')
    assert.equal(f.writes().length,0)
  }
  const f=await setup()
  f.inv.worktrees.push(other)
  assert.equal((await f.create({targetId:f.project.id})).code,'expired')
  f.inv.worktrees=[{...make(),hostId:'remote'}]
  assert.equal((await f.create({targetId:f.project.id})).code,'expired')
  assert.equal(f.writes().length,0)
})

test('unsafe inherited ref requires an explicit base and never becomes a CLI argument',async()=>{
  const f=await setup({rows:[{...make(),branch:'--unsafe',defaultBranch:'trunk'}]})
  assert.equal(f.project.defaultBranch,'trunk')
  assert.equal((await f.create()).code,'base')
  assert.equal(f.writes().length,0)
  assert.ok((await f.create({baseBranch:'trunk'})).ok)
})

test('lost replies and ambiguous or stale results never cause a retry, pin or open',async()=>{
  for(const result of [()=>{throw new Error('stderr private-path --repo')},()=>({worktreeId:make().worktreeId}),
    (w,rows)=>{rows.push({...w,worktreeId:'other'});return {}},w=>({worktreeId:w.worktreeId,hostId:'remote'})]){
    const f=await setup({result})
    const r=await f.create({pin:true,open:true})
    assert.ok(['unlocated','uncertain'].includes(r.code))
    assert.equal(f.writes().length,1)
    assert.equal(f.store.has(WATCH_KEY),false)
    assert.deepEqual(f.opened,[])
    safe(r)
  }
})
test('failed follow-up actions report a confirmed creation separately',async()=>{
  const f=await setup({noPin:true,noOpen:true})
  const r=await f.create({pin:true,open:true})
  assert.ok(r.ok&&!r.opened&&!r.pinned)
  assert.equal(f.writes().length,1)
  safe(r)
})

test('Orca worktree.id and instanceId must agree with the newly listed checkout',async()=>{
  for(const replaced of [false,true]){
    const f=await setup({result:w=>({worktree:{
      id:w.worktreeId,repoId:w.repoId,path:w.path,hostId:'local',
      instanceId:replaced?'private-previous':w.worktreeInstanceId
    }})})
    const r=await f.create({pin:true,open:true})
    assert.equal(r.ok,!replaced)
    if(replaced)assert.equal(r.code,'unlocated')
    assert.deepEqual(f.opened,replaced?[]:['worktree:private-wid-3'])
    assert.equal(f.store.has(WATCH_KEY),!replaced)
    assert.equal(f.writes().length,1)
    safe(r)
  }
})

test('an unconfirmed write or an unverified new parent never triggers follow-up actions',async()=>{
  for(const mode of ['no-confirmation','no-parent','other-parent','other-instance']){
    const f=await setup({result:w=>{
      if(mode==='no-confirmation')return {created:false}
      if(mode==='no-parent')delete w.parentWorktreeId
      if(mode==='other-parent')w.parentWorktreeId=make(2).worktreeId
      if(mode==='other-instance')w.parentWorktreeInstanceId='private-other'
      return {worktree:{id:w.worktreeId,path:w.path}}
    }})
    const r=await f.create({pin:true,open:true})
    assert.equal(r.code,mode==='no-confirmation'?'uncertain':'unlocated')
    assert.deepEqual(f.opened,[])
    assert.equal(f.store.has(WATCH_KEY),false)
    assert.equal(f.writes().length,1)
    assert.deepEqual(f.events,['map.changed'])
    safe(r)
  }
})

test('a shared project identity blocks different repo labels both before and after opening the dialog',async()=>{
  const a={...make(),projectId:'private-project'}
  const b={...make(2),projectId:a.projectId,repoId:'private-other',repo:'不同名称'}
  const both=await setup({rows:[a,b]})
  assert.ok(both.s.projects.every(p=>!p.canBranch))
  assert.ok(both.s.workspaces.every(w=>w.canBranch))
  const f=await setup({rows:[a]})
  assert.ok(f.project.canBranch)
  f.inv.worktrees.push(b)
  assert.equal((await f.create({targetId:f.project.id})).code,'expired')
  assert.equal(f.writes().length,0)
  safe(both.s)
})

test('creating in compact mode explicitly marks the new workspace even under an existing project bookmark',async()=>{
  const f=await setup()
  await f.handlers['map.watch']({op:'add',id:f.project.id,rev:f.s.desk.rev})
  const r=await f.create({pin:true,open:false,position:{tab:'desk',compact:true}})
  assert.ok(r.ok&&r.pinned)
  assert.deepEqual(r.snapshot.desk.pins,[f.project.id,r.id])
  assert.deepEqual(f.opened,[])
  safe(r)
})
