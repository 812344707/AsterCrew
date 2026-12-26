import {listing} from './fixtures.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mountWorker,mockHost} from 'orca/testing'
import activate,{start} from './worker.mjs'
import {router,hostRow} from './fixtures.mjs'

test('Orca loads the shipped worker entry, unknown IDs cannot start a command',async()=>{
  const worker=await mountWorker({default:activate})
  try {
    assert.equal((await worker.request('map.open',{id:'invalid'})).ok,false)
    assert.equal((await worker.request('map.assign',{id:'invalid'})).ok,false)
    assert.deepEqual(worker.logs,[])
  }finally{await worker.deactivate()}
})
test('Orca mock host validates declared capabilities for the panel and editor',async()=>{
  const {run}=router()
  const opened=[]
  const host=mockHost({results:{
    'workspace.list':{workspaces:[hostRow],truncated:false},
    'workspace.open':p=>{opened.push(p.workspaceId);return {opened:true}}
  }})
  const worker=await mountWorker({default:orca=>start(orca,run)},{host})
  try{
    const snapshot=await worker.request('map.snapshot',{force:true},{panel:'map'})
    assert.equal(snapshot.bots.length,1)
    assert.equal(snapshot.warnings.length,0)
    const meta=await worker.request('map.organize',{kind:'bot',id:snapshot.bots[0].id,tags:['统计'],project:snapshot.projects[0].id,parent:'',rev:0},{panel:'canvas'})
    assert.ok(meta.ok)
    const updated=await worker.request('map.snapshot',{force:true},{panel:'map'})
    assert.deepEqual(updated.bots[0].tags,['统计'])
    const current=await worker.request('map.assign',{id:snapshot.rows[0].id,project:snapshot.projects[0].id},{panel:'canvas'})
    assert.equal(current.ok,true)
    assert.equal(worker.posts.at(-1).event,'map.changed')
    const result=await worker.request('map.open',{id:snapshot.workspaces[0].id},{panel:'map'})
    assert.equal(result.code,'workspace')
    assert.deepEqual(opened,[hostRow.id])
    assert.equal(worker.refusals.length,0)
    assert.equal(worker.logs.length,0)
  } finally{await worker.deactivate()}
})

test('Orca mock worker dispatches both native commands with a sidebar-only return when no map file is registered',async()=>{
  const {run,calls}=router()
  const opens=[]
  const worker=await mountWorker({default:orca=>start(orca,async args=>{
    if(args[0]==='plugin'&&args[1]==='list')return listing()
    if(args[0]!=='plugin')return run(args)
    opens.push(args)
    return {pluginKey:'812344707.astercrew',panelId:'map'}
  },null,null)})
  try{
    assert.equal(await worker.command('returnToMap'),undefined)
    assert.deepEqual(opens,[['plugin','open','812344707.astercrew','--panel','map']])
    assert.equal(await worker.command('nextUnread'),'没有已完成的未读对话')
    assert.ok(!calls.some(args=>args.includes('open')||args.includes('create')||args.includes('send')))
    assert.deepEqual(worker.refusals,[])
    assert.deepEqual(worker.logs,[])
  }finally{await worker.deactivate()}
})

test('Orca mock accepts scoped positions and independent panel preferences via existing private storage',async()=>{
  const {run}=router()
  const worker=await mountWorker({default:orca=>start(orca,run,null,null)})
  try{
    const s=await worker.request('map.snapshot',{}, {panel:'map'})
    const b=s.bots[0].id
    // mountWorker always supplies surface=panel, even for a string named canvas.
    const move={op:'move',scope:'bots',id:b,x:28,y:-31,rev:0}
    assert.equal((await worker.request('map.layout',move,{panel:'canvas'})).code,'invalid')
    const place=await worker.request('map.layout',move,{panel:'map'})
    assert.equal(place.ok,true,place.code)
    const mode=await worker.request('map.layout',{op:'desk',mode:'hierarchy',rev:1},{panel:'map'})
    assert.equal(mode.ok,true,mode.code)
    const refreshed=await worker.request('map.snapshot',{force:true},{panel:'map'})
    assert.equal(refreshed.layout.desk.panel,'hierarchy')
    assert.deepEqual(refreshed.layout.bots[b],[28,-31])
    assert.deepEqual(worker.refusals,[])
    assert.deepEqual(worker.logs,[])
  }finally{await worker.deactivate()}
})

test('a right-panel Bot visit restores just the native panel after focus and consumes its position once',async()=>{
  const base=router(),calls=[]
  let focused=false
  const run=async args=>{
    calls.push(args)
    if(args[0]==='plugin'&&args[1]==='list')return listing()
    if(args[0]==='plugin')return {pluginKey:'812344707.astercrew',panelId:'map'}
    const result=await base.run(args)
    if(args[2]==='open')focused=true
    if(args[0]==='worktree')for(const w of result.worktrees)w.isActive=w.worktreeId===(focused?'home':'w')
    return result
  }
  const worker=await mountWorker({default:orca=>start(orca,run)})
  try{
    const panel={panel:'map'}
    const s=await worker.request('map.snapshot',{},panel)
    const chat=s.rows.find(r=>r.kind==='chat')
    const position={tab:'desk',compact:false,filter:'running',x:88,y:1302,anchor:s.bots[0].id,anchorY:102,
      open:[s.workspaces[0].id],query:'private test string',path:'/not-an-entry'}
    const result=await worker.request('map.open',{id:chat.id,position,panelId:'ignored'},panel)
    assert.deepEqual(result,{ok:true,code:'chat'})
    const opens=calls.filter(a=>a.includes('open'))
    assert.deepEqual(opens,[['bot','chats','open','chat:orca_session_id:A0','--bot','助手 A','--focus'],
      ['plugin','open','812344707.astercrew','--panel','map']])
    const state=await worker.request('map.entry',{},panel)
    assert.equal(state.sidebar,true)
    assert.equal(state.resume.tab,'desk')
    for(const key of ['compact','filter','x','y','anchor','anchorY','open'])assert.deepEqual(state.resume[key],position[key])
    assert.ok(!JSON.stringify(state).includes('private')&&!JSON.stringify(state).includes('not-an-entry'))
    assert.equal((await worker.request('map.entry',{},panel)).resume,undefined)
    assert.deepEqual(worker.refusals,[])
    assert.deepEqual(worker.logs,[])
  }finally{await worker.deactivate()}
})


test('map drawings in the Orca mock host only use private storage and never touch workspace actions or layout',async()=>{
  const {run,calls}=router()
  const worker=await mountWorker({default:orca=>start(orca,run,null,null)})
  const panel={panel:'map'}
  try{
    const s=await worker.request('map.snapshot',{},panel)
    const value={id:'abcd'.repeat(6),a:{card:s.bots[0].id},b:{card:s.workspaces[0].id},
      kind:'arrow',color:'teal',dash:true,label:'流程文字'}
    const op={op:'put',scope:'all',id:value.id,value,rev:0}
    const before=calls.length
    assert.equal((await worker.request('map.drawings',op,{panel:'canvas'})).code,'invalid')
    const saved=await worker.request('map.drawings',op,panel)
    assert.deepEqual(saved,{ok:true,data:{rev:1,items:[value]}})
    assert.equal(worker.posts.at(-1).event,'map.drawingsChanged')
    assert.equal(JSON.stringify(worker.posts).includes(value.label),false)
    const read=await worker.request('map.drawings',{op:'read',scope:'all'},panel)
    assert.deepEqual(read,saved)
    assert.equal(calls.length,before)
    const refreshed=await worker.request('map.snapshot',{force:true},panel)
    assert.equal(JSON.stringify(refreshed).includes(value.label),false)
    assert.deepEqual(s.layout,refreshed.layout)
    assert.ok(!calls.some(args=>args.includes('open')||args.includes('send')||args.includes('create')))
    assert.deepEqual(worker.refusals,[])
    assert.deepEqual(worker.logs,[])
  }finally{await worker.deactivate()}
})

test('the worker opens only visible grouped or detached conversations and never trusts a supplied route',async()=>{
  const {run,calls}=router()
  const worker=await mountWorker({default:orca=>start(orca,run,null,null)})
  try{
    const panel={panel:'map'}
    const request=(name,v)=>worker.request('map.'+name,v,panel)
    const s=await request('snapshot',{})
    const chat=s.rows.find(r=>r.kind==='chat'),workspace=s.workspaces[0]
    const open=id=>request('open',{id,talkOnly:true,chat:'ignore-me'})
    const g={id:'a'.repeat(24),name:'准备',color:'rose',x:60,y:-80,members:[chat.id,workspace.id]}
    const patch={op:'group',scope:'all',id:g.id,before:null,rev:s.layout.rev,value:g}
    assert.equal((await open(chat.id)).code,'expired')
    const created=await request('layout',patch)
    assert.equal(created.ok,true)
    assert.equal((await open(workspace.id)).code,'expired')
    assert.deepEqual((await request('snapshot',{force:true})).layout.groups.all,[g])
    assert.equal((await open(chat.id)).code,'chat')
    const moved=await request('layout',{op:'regroup',scope:'all',rev:created.layout.rev,
      changes:[{id:g.id,before:g,value:null}],points:[{id:chat.id,before:null,after:[15,-390]}]})
    assert.ok(moved.ok)
    assert.deepEqual((await request('snapshot',{force:true})).layout.all[chat.id],[15,-390])
    assert.equal((await open(chat.id)).code,'chat')
    assert.ok((await request('layout',{op:'hideTalk',scope:'all',rev:moved.layout.rev,id:chat.id})).ok)
    assert.equal((await open(chat.id)).code,'expired')
    const route=['bot','chats','open','chat:orca_session_id:A0','--bot','助手 A','--focus']
    assert.deepEqual(calls.filter(a=>a[2]==='open'),[route,route])
    assert.deepEqual(worker.refusals,[])
  }finally{await worker.deactivate()}
})

test('sidebar window help respects privacy and ignores user-supplied paths when there is no verified map',async()=>{
  const {run,calls}=router()
  const worker=await mountWorker({default:orca=>start(orca,run,null,null)})
  try{
    const ctx={panel:'map'},input={path:'/other/home.aimap',window:'other'}
    assert.equal((await worker.request('map.showEditor',input,{panel:'canvas'})).code,'invalid')
    const initial=await worker.request('map.showEditor',input,ctx)
    assert.equal(initial.ok,false)
    assert.match(initial.message,/blank\.aimap/)
    assert.ok(!initial.message.includes('/other'))
    await worker.request('map.shortcutState',{masked:true},ctx)
    assert.equal((await worker.request('map.showEditor',input,ctx)).code,'masked')
    assert.ok(!calls.some(c=>c.includes('open')||c.includes('create')))
    assert.deepEqual(worker.refusals,[])
  }finally{await worker.deactivate()}
})
