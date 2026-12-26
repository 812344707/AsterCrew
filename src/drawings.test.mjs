import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readDrawings,changeDrawing,DRAWING_KEY} from './drawings.mjs'
import {attachCanvas,CANVAS_KEY} from './canvas.mjs'

const load=createRequire(import.meta.url)
const D=load('../ui/drawing-data.js')
const {createDrawingStore}=load('../ui/drawing-store.js')
const M=load('../ui/map-menu.js')
const id=n=>n.toString(16).padStart(24,'0')
const snap={projects:[{id:id(1)}],workspaces:[{id:id(2),project:id(1)}],bots:[{id:id(3)},{id:id(4)}]}
const link={id:id(5),kind:'arrow',color:'violet',dash:false,label:'审核',a:{card:id(2)},b:{card:id(3)}}
const box={...link,kind:'box',a:{x:0,y:-30},b:{x:120,y:60}}
const put=(value=link,rev=0,scope='all')=>({scope,op:'put',id:value.id,value,rev})
const panel={panel:{surface:'panel',contributionId:'map'}}
const editor={panel:{surface:'editor',contributionId:'canvas'}}
function host(){
  const disk=new Map(),posts=[]
  let call
  const storage={get:key=>disk.get(key),set:(key,value)=>disk.set(key,value)}
  const panels={
    handle(name,handler){if(name==='map.drawings')call=handler},
    post(name,body){posts.push([name,body])}
  }
  attachCanvas({storage,panels},()=>snap)
  return {disk,posts,storage,call,request:v=>call(v,panel)}
}
test('drawings are restricted to map surfaces and changes broadcast no labels or raw keys',async()=>{
  const {call,disk,posts}=host()
  for(const ctx of [undefined,{}, {panel:{...panel.panel,surface:'editor'}},{panel:{...editor.panel,surface:'panel'}}]){
    assert.equal((await call(put(),ctx)).code,'invalid')
    assert.equal((await call({scope:'all',op:'read'},ctx)).code,'invalid')
  }
  assert.equal(disk.size,0)
  const value={...link,workspaceId:'unused',path:'/private',a:{...link.a,title:'unused'}}
  const result=await call(put(value),editor)
  assert.deepEqual(result,{ok:true,data:{rev:1,items:[link]}})
  assert.deepEqual(disk.get(CANVAS_KEY).drawings,{all:result.data})
  assert.deepEqual(await call({scope:'all',op:'read'},panel),result)
  assert.deepEqual(posts,[['map.drawingsChanged',{scope:'all',rev:1}]])
})
test('scopes do not share drawings and cannot link a card outside the selected scope',async()=>{
  const {request,disk}=host()
  for(const scope of ['bots','projects'])assert.equal((await request(put(link,0,scope))).code,'missing')
  assert.equal((await request(put({...link,b:{card:'none'}}))).code,'missing')
  assert.equal((await request(put({...link,b:{card:id(42)}}))).code,'missing')
  const bots={...link,a:{card:id(4)}},projects={...link,b:{card:id(1)}}
  assert.ok((await request(put(bots,0,'bots'))).ok)
  assert.ok((await request(put(projects,0,'projects'))).ok)
  assert.deepEqual(Object.keys(disk.get(CANVAS_KEY).drawings).sort(),['bots','projects'])
  assert.deepEqual((await request({op:'read',scope:'all'})).data,readDrawings())
  assert.deepEqual((await request({op:'read',scope:'bots'})).data.items,[bots])
  const unknown={...snap,workspaces:[{id:id(2),project:'none'}]}
  assert.ok(changeDrawing(readDrawings(),put({...link,b:{card:'none'}}),unknown).next)
})
test('invalid coordinates, ids, styles, text and malformed frames cannot be persisted',async()=>{
  const {request,disk,posts}=host()
  for(const patch of [{id:'not-id'},{kind:'text'},{color:'url(#bad)'},{dash:1},{label:'a\u0000b'},
    {label:'a'.repeat(37)},{a:{card:'x'}},{a:box.b},{b:{x:1e6+1,y:0}},{b:{x:NaN,y:1}},
    {b:{x:0,y:10}},{b:{x:1,y:-30}},{a:link.a},{frame:null},
    {frame:{cards:[id(1),id(1)],pad:[1,2,3,4]}},{frame:{cards:[id(1)],pad:[1,2,-1,4]}}]){
    assert.equal((await request(put({...box,...patch}))).code,'invalid')
  }
  for(const entry of [put({...link,a:link.b}),put({...link,frame:{cards:[id(1)],pad:[0,0,0,0]}}),
    {...put(),op:'clear'},{...put(),id:id(7)},put(link,0,'__proto__')]){
    assert.equal((await request(entry)).code,'invalid')
  }
  assert.equal(disk.size,0)
  assert.equal(posts.length,0)
  const frame={cards:[id(3)],pad:[1,2,3,4]}
  assert.equal((await request(put({...box,frame},0,'projects'))).code,'missing')
  const normalized=await request(put({...box,frame,a:{x:0.11,y:-3.16}}))
  assert.deepEqual(normalized.data.items,[{...box,frame,a:{x:.1,y:-3.2}}])
})
test('concurrent panel and editor writes serialize, stale changes and failed saves are not acknowledged',async()=>{
  const {call,posts,disk,storage}=host()
  const [a,b]=await Promise.all([call(put(),panel),call(put(box),editor)])
  assert.ok(a.ok)
  assert.deepEqual(b,{ok:false,code:'stale',data:a.data})
  const remove={op:'remove',scope:'all',id:link.id,rev:1}
  assert.deepEqual((await call(remove,editor)).data,{rev:2,items:[]})
  assert.equal((await call({...remove,rev:2},panel)).code,'missing')
  storage.set=()=>{throw Error('write failed')}
  assert.deepEqual(await call(put(link,2),editor),{ok:false,code:'storage'})
  assert.deepEqual(disk.get(CANVAS_KEY).drawings.all,{rev:2,items:[]})
  assert.equal(posts.length,2)
})
test('malformed or oversized storage fails closed, a full mode can still edit and delete',async()=>{
  const {request,disk}=host()
  const bad={rev:2,items:[link,link]}
  disk.set(DRAWING_KEY+'all',bad)
  assert.equal((await request(put(box,2))).code,'storage')
  assert.equal(disk.get(DRAWING_KEY+'all'),bad)
  assert.ok(!disk.has(CANVAS_KEY))
  for(const raw of [{rev:NaN,items:[]},{rev:0,items:[{}]},{rev:0,items:Array(201).fill(box)}]){
    assert.throws(()=>readDrawings(raw),/drawing_unavailable/)
  }
  const full={rev:4,items:Array.from({length:200},(_,n)=>({...box,id:id(n+5)}))}
  assert.equal(changeDrawing(full,put({...box,id:id(888)},4),snap).code,'limit')
  assert.ok(changeDrawing(full,put(link,4),snap).next)
  assert.equal(changeDrawing(full,{...put(link,4),op:'remove'},snap).next.items.length,199)
  assert.equal(full.items.length,200)
})

function plan(...rows){
  const boxes=rows.map(([num,x,y,w=80,h=40])=>({n:{id:id(num)},x,y,w,h}))
  return {boxes,visible:new Map(boxes.map(b=>[b.n.id,b])),minX:-50,minY:-50,width:360,height:210}
}
test('pan, zoom, six-pixel edge snapping and angle constraints use map coordinates',()=>{
  const layout=plan([2,0,0],[3,200,0])
  assert.deepEqual(D.fromScreen({x:41,y:90},{x:21,y:0,zoom:.5}),{x:40,y:180})
  assert.deepEqual(D.snap({x:43,y:0},layout,2),link.a)
  assert.deepEqual(D.snap({x:44.111,y:0},layout,2),{x:44.1,y:0})
  assert.deepEqual(D.snap({x:50,y:0},layout,.5),link.a)
  assert.deepEqual(D.snap({x:0,y:0},layout,1,id(3)),link.b)
  const p={x:0,y:0}
  assert.equal(D.constrain(p,{x:90,y:2}).y,0)
  assert.deepEqual(D.constrain(p,{x:10,y:-44},true),{x:44,y:-44})
  assert.equal(D.valid({...link,b:link.a}),false)
  assert.equal(D.valid({...link,b:{x:90,y:2}}),true)
})
test('arrow tips follow card edges, disappear with a hidden end and bend around intervening cards',()=>{
  const row=plan([2,0,0],[3,200,0])
  const g=D.geometry(link,row)
  assert.deepEqual(g.handles,[{x:42,y:0},{x:158,y:0}])
  row.boxes[1].x=210
  assert.equal(D.geometry(link,row).end.x,168)
  assert.equal(D.geometry(link,plan([2,0,0])),null)
  for(const y of [55,380]){
    const column=plan([2,0,0],[3,0,y],[1,0,y/2])
    const curved=D.geometry(link,column)
    assert.ok(curved.c.x>curved.start.x&&curved.d.x>curved.end.x)
    assert.ok(curved.mid.x>40)
    assert.equal(D.geometry({...link,kind:'line'},column).c,undefined)
  }
  assert.ok(D.geometry(link,plan([2,0,0],[1,100,0],[3,200,0])).mid.y>20)
  assert.equal(D.geometry(link,plan([2,0,0],[1,100,90],[3,200,0])).c,undefined)
  const move=D.shift(link,g,10,20)
  assert.deepEqual(move.a,{x:52,y:20})
  assert.deepEqual(move.b,{x:168,y:20})
  assert.deepEqual(D.resize(link,g,1,{card:id(1)},row),{...link,b:{card:id(1)}})
})
test('group frames follow only fully enclosed cards after relayout and can be fixed, resized or detached',()=>{
  const first=plan([1,50,0],[2,110,10],[3,60,30])
  const follow=D.pin(box,first)
  assert.deepEqual(follow.frame,{cards:[id(1),id(3)],pad:[10,10,20,10]})
  assert.equal(D.pin(box,plan([1,100,0])),undefined)
  const next=plan([1,10.15,100],[3,10.15,200],[2,150,200])
  const g=D.geometry(follow,next)
  assert.deepEqual(g.r,{x:-39.85,y:70,w:110,h:160})
  assert.equal(D.geometry(follow,plan([2,30,10])),null)
  assert.equal(D.geometry(follow,plan([1,40,10])).r.h,60)
  const free=D.unpin(follow,g)
  assert.ok(!free.frame)
  const drag=D.shift(follow,g,12,8)
  assert.equal(drag.a.y,78);assert.ok(!drag.frame)
  const larger=D.resize(follow,g,2,{x:260,y:280},next,false)
  assert.deepEqual(larger.a,free.a)
  assert.ok(!larger.frame)
  assert.deepEqual(D.pin(larger,next).frame.cards,[id(1),id(3),id(2)])
  assert.deepEqual(D.geometry(free,first),D.geometry(free,next))
  const restore=readDrawings({items:[larger],rev:1}).items[0]
  assert.deepEqual(restore,larger)
})
test('fit accounts for remote free annotations and skips unavailable linked endpoints',()=>{
  const layout=plan([2,0,0])
  const line={...box,kind:'line',a:{x:-800,y:0},b:{x:200,y:400}}
  const bounds=D.bounds(layout,[link,line])
  assert.ok(bounds.minX<-800&&bounds.minY+bounds.height>400)
  assert.deepEqual(D.bounds(layout,[link]),{minX:-50,minY:-50,width:360,height:210})
})
test('context menu offers the right operation for each shape and hides draw controls under privacy mode',()=>{
  const keys=groups=>groups.flat().map(i=>i.id)
  const canvas={scope:'all',scopes:{all:'所有'},drawing:true}
  assert.ok(keys(M.canvas(canvas)).includes('draw'))
  assert.ok(!keys(M.canvas({...canvas,mask:true})).includes('draw'))
  const card={n:{kind:'bot',ownEntries:[]}}
  const opts={drawing:true,createTitle:()=>''}
  assert.ok(keys(M.card(card,opts)).includes('link'))
  assert.ok(!keys(M.card(card,{...opts,mask:true})).includes('link'))
  assert.deepEqual(keys(M.shape(link)),['edit','label','reverse','dash','remove'])
  assert.deepEqual(keys(M.shape(box)),['edit','label','lock','frame','dash','remove'])
  assert.deepEqual(keys(M.shape({...link,kind:'line'})),['edit','label','dash','remove'])
})

const settle=()=>new Promise(resolve=>setImmediate(resolve))
function client(send){
  const messages=[]
  const api=createDrawingStore(send,()=>{},text=>messages.push(text))
  return {...api,messages}
}
test('rapid edits, undo and redo serialize in order and leave independent mode histories intact',async()=>{
  const {request,disk}=host(),store=client(request)
  assert.equal(store.edit('all',link.id,link),false)
  await store.load('all')
  await store.load('bots')
  const edited={...link,dash:true,label:'复核',color:'slate'}
  for(const s of [link,edited,null])assert.ok(store.edit('all',link.id,s))
  store.history('all');store.history('all');store.history('all',true)
  assert.deepEqual(store.state('all').items,[edited])
  assert.ok(store.edit('bots',box.id,box))
  await settle()
  assert.deepEqual(disk.get(CANVAS_KEY).drawings.all,{rev:6,items:[edited]})
  assert.deepEqual(disk.get(CANVAS_KEY).drawings.bots,{rev:1,items:[box]})
  assert.equal(store.state('all').writing,false)
  assert.deepEqual(store.messages,[])
  assert.equal(store.edit('all',link.id,{...edited,a:{card:id(2)}}),false)
  store.history('all',true)
  await settle()
  assert.deepEqual(store.state('all').items,[])
  assert.equal(store.state('bots').undo.length,1)
})
test('separate marks from two views survive a race, but editing the same mark never overwrites the winner',async()=>{
  const {request,disk}=host(),left=client(request),right=client(request)
  const second={...box,id:id(6)}
  await Promise.all([left.load('all'),right.load('all')])
  left.edit('all',link.id,link)
  right.edit('all',second.id,second)
  await settle()
  assert.deepEqual(disk.get(CANVAS_KEY).drawings.all.items,[link,second])
  assert.deepEqual(right.messages,[])
  left.notify({scope:'all',rev:2})
  await settle()
  assert.deepEqual(left.state('all').items,[link,second])
  const fresh={...link,label:'当前'}
  left.edit('all',link.id,fresh)
  right.edit('all',link.id,{...link,label:'冲突'})
  await settle()
  assert.deepEqual(disk.get(CANVAS_KEY).drawings.all.items,[fresh,second])
  assert.deepEqual(right.state('all').items,[fresh,second])
  assert.equal(right.state('all').undo.length,0)
  assert.match(right.messages[0],/另一处/)
})
test('a storage failure rolls back optimistic marks, does not silently claim a save and allows retry',async()=>{
  const {request,storage}=host(),store=client(request)
  const save=storage.set
  storage.set=()=>{throw Error('failure')}
  await store.load('all')
  store.edit('all',box.id,box)
  store.edit('all',box.id,{...box,color:'rose'})
  await settle()
  assert.deepEqual(store.state('all').items,[])
  assert.equal(store.state('all').undo.length,0)
  assert.match(store.messages[0],/保存/)
  storage.set=save
  assert.ok(store.edit('all',link.id,link))
  await settle()
  assert.deepEqual(store.state('all').items,[link])
})
test('an in-flight read cannot replace another view’s newer version with a local pending edit',async()=>{
  const {request}=host(),store=client(request)
  await store.load('all')
  await request(put(link))
  const refresh=store.load('all',true)
  store.edit('all',link.id,box)
  await refresh;await settle()
  assert.deepEqual(store.state('all').items,[link])
  assert.match(store.messages[0],/另一处/)
})

test('adjacent arrows in a workflow use separate ports and can switch sides to avoid a neighbouring column',()=>{
  const cards=plan([2,0,0],[3,0,58],[4,0,116])
  const second={...link,a:link.b,b:{card:id(4)}}
  const incoming=D.geometry(link,cards),outgoing=D.geometry(second,cards)
  assert.ok(incoming.end.y<58&&outgoing.start.y>58)
  const crowded=plan([2,0,0],[3,0,58],[1,100,0])
  assert.ok(D.geometry(link,crowded).mid.x<-40)
  const reversed=D.geometry({...link,a:link.b,b:link.a},cards)
  assert.deepEqual(reversed.start,incoming.end)
  assert.deepEqual(reversed.end,incoming.start)
})
test('drawing manager is limited to unmasked views with drawings and no mark mutates a workspace',()=>{
  const opts={scope:'all',scopes:{all:'所有'},drawing:true,drawCount:5}
  const has=o=>M.canvas({...opts,...o}).flat().some(i=>i.id==='marks')
  assert.ok(has({}));assert.ok(!has({mask:true}));assert.ok(!has({drawCount:0}));assert.ok(!has({drawing:false}))
  for(const shape of [box,link,{...link,kind:'line'}]){
    const actions=M.shape(shape).flat().map(v=>v.id)
    assert.ok(!actions.some(k=>['open','visit','create','assign','read','add'].includes(k)))
  }
})
test('a mode bounds the total number of tracked frame members independently of the drawing count',()=>{
  const cards=Array.from({length:200},(_,n)=>id(n+100))
  const snapshot={...snap,bots:cards.map(id=>({id}))}
  const group={...box,frame:{cards,pad:[3,4,5,6]}}
  const items=Array.from({length:12},(_,n)=>({...group,id:id(n+10)}))
  const data={rev:12,items}
  assert.equal(changeDrawing(data,put(group,12),snapshot).code,'limit')
  assert.ok(changeDrawing(data,put(box,12),snapshot).next)
  assert.ok(changeDrawing(data,put({...items[3],color:'rose'},12),snapshot).next)
})
