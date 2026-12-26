import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {attachCanvas,CANVAS_KEY,changeGroup} from './canvas.mjs'
import {readLayout,LAYOUT_KEY} from './layout.mjs'
import {readDrawings,DRAWING_KEY,shape} from './drawings.mjs'
const load=createRequire(import.meta.url)
const G=load('../ui/drawing-group.js'),D=load('../ui/drawing-data.js'),M=load('../ui/map-menu.js')
const {createDrawingStore}=load('../ui/drawing-store.js')
const id=i=>i.toString(16).padStart(24,'0')
const title={id:id(5),kind:'text',color:'violet',dash:false,label:'项目分区\n进度 & <核对>',size:22,
  a:{x:10,y:10},b:{x:185,y:82}}
const frame={id:id(6),kind:'box',color:'teal',dash:true,label:'',a:{x:0,y:0},b:{x:380,y:240}}
const edge={id:id(7),kind:'arrow',color:'slate',dash:false,label:'',a:{card:id(1)},b:{card:id(2)}}
const free={...edge,id:id(8),kind:'line',a:{x:36,y:100},b:{x:230,y:130}}
const external={...edge,id:id(9),b:{card:id(3)}}
const boundary={...title,id:id(10),a:{x:305,y:11},b:{x:457,y:74}}
const half={...edge,id:id(11),a:{x:171,y:97}}
const raw={rev:1,items:[frame,title,edge,free,external,boundary,half]}
const snapshot=()=>({bots:[{id:id(2)},{id:id(3)}],workspaces:[{id:id(1),project:id(4)}],projects:[{id:id(4)}]})
const panel={panel:{surface:'panel',contributionId:'map'}},editor={panel:{surface:'editor',contributionId:'canvas'}}
function layout(){
  const boxes=[[1,66,170],[2,259,180],[3,395,170],[4,650,200]].map(([key,x,y])=>({x,y,w:104,h:56,n:{id:id(key)}}))
  return {boxes,visible:new Map(boxes.map(b=>[b.n.id,b])),minX:0,minY:0,width:750,height:240}
}
function fixture(initial=raw){
  const map=layout(),points=readLayout(),data=readDrawings(initial),snap=snapshot()
  const before=data.items[0],locked=G.collect(before,data.items,map,D).value
  const patch=G.patch(before,locked,data.items,points.all,map)
  const change=(p,rev=1)=>({op:'group',scope:'all',id:p.id,rev,value:p.after,points:p.points})
  return {map,points,data,snap,before,locked,patch,change}
}
function host(){
  const h=fixture(),handlers={},posts=[],writes=[]
  const disk=new Map([[DRAWING_KEY+'all',structuredClone(raw)],[LAYOUT_KEY,readLayout()]])
  const storage={get:k=>structuredClone(disk.get(k)),set:(k,v)=>{writes.push(k);disk.set(k,structuredClone(v))}}
  const panels={handle:(k,f)=>handlers[k]=f,post:(k,v)=>posts.push([k,v])}
  const read=attachCanvas({storage,panels},()=>h.snap)
  const draw=(v,ctx=panel)=>handlers['map.drawings'](v,ctx)
  const arrange=(v,ctx=panel)=>handlers['map.layout'](v,ctx)
  const get=async(scope='all')=>(await draw({scope,op:'read'})).data
  return {...h,disk,storage,posts,writes,read,draw,arrange,get}
}
test('independent titles preserve line breaks, move without cards and stay inside the fitting bounds',()=>{
  assert.deepEqual(shape({...title,rawName:'not stored',path:'not stored'}),title)
  const plan=layout(),geo=D.geometry(title,plan)
  assert.deepEqual(geo.r,{x:10,y:10,w:175,h:72})
  assert.deepEqual(geo.mid,{x:97.5,y:46})
  const moved=D.shift(title,geo,-300.1,-28.3)
  assert.equal(moved.a.x,-290.1)
  assert.deepEqual(G.translate(title,-300.1,-28.3),moved)
  assert.ok(D.bounds(plan,[moved]).minX<moved.a.x)
  assert.deepEqual(readDrawings({rev:9,items:[moved]}).items,[moved])
})
test('titles exclude empty labels, unsupported sizes, control characters, card endpoints and malformed rectangles',()=>{
  for(const v of [{label:'  \n '},{label:'x'.repeat(121)},{label:'行\n'.repeat(8)+'末行'},{label:'abc\u202e'},
    {size:12},{size:'22'},{label:'x\t汉'},{a:edge.a},{a:title.b},{b:{x:500,y:88}},{lock:{cards:[id(1)],marks:[]}}]){
    assert.equal(shape({...title,...v}),undefined)
  }
  for(const size of [16,22,30])assert.equal(shape({...title,size}).size,size)
  assert.equal(shape({...frame,label:title.label}),undefined)
})
test('lock captures fully contained cards, titles and free links, excluding partial cards and crossing connectors',()=>{
  const {locked,map,data}=fixture()
  assert.deepEqual(locked.lock.cards,[id(1),id(2)])
  assert.deepEqual(locked.lock.marks,[title,edge,free,half].map(m=>m.id))
  const onlyText=G.collect(frame,[frame,title],{visible:new Map(),boxes:[]},D).value
  assert.deepEqual(onlyText.lock,{cards:[],marks:[title.id]})
  assert.equal(G.collect(frame,[frame],{visible:new Map(),boxes:[]},D).code,'empty')
  const second={...frame,id:id(15)}
  assert.equal(G.collect(second,[locked,...data.items.slice(1),second],map,D).code,'locked')
  assert.equal(G.owner([locked],id(1),'cards'),locked)
  assert.equal(G.owner([locked],title.id),locked)
})
test('group change moves all endpoints exactly once, respects external links and reverses in one operation',()=>{
  const {data,points,patch,locked,map,change,snap}=fixture()
  const a=changeGroup(data,points,change(patch),snap)
  assert.deepEqual(a.moved.all,{[id(1)]:[66,170],[id(2)]:[259,180]})
  const shift=G.patch(locked,G.translate(locked,124.3,-32.2),a.next.items,a.moved.all,map)
  assert.deepEqual(G.positions(a.moved.all,[shift]),{[id(1)]:[190.3,137.8],[id(2)]:[383.3,147.8]})
  const b=changeGroup(a.next,a.moved,change(shift,2),snap)
  assert.deepEqual(b.next.items[1],G.translate(title,124.3,-32.2))
  assert.deepEqual(b.next.items[2],edge)
  assert.deepEqual(b.next.items[3],G.translate(free,124.3,-32.2))
  assert.deepEqual(b.next.items[4],external)
  assert.deepEqual(b.next.items[5],boundary)
  assert.deepEqual(b.next.items[6],{...half,a:{x:295.3,y:64.8}})
  const back=changeGroup(b.next,b.moved,change(G.reverse(shift),3),snap)
  assert.deepEqual(back.next.items,a.next.items)
  assert.deepEqual(back.moved.all,a.moved.all)
  const undo=changeGroup(back.next,back.moved,change(G.reverse(patch),4),snap)
  assert.deepEqual(undo.moved.all,{})
  assert.deepEqual(undo.next.items,data.items)
})
test('invalid groups cannot include duplicate, missing, nested or multiply-owned members',()=>{
  const {locked,data}=fixture()
  for(const lock of [{cards:[],marks:[]},{cards:[id(1)],marks:[frame.id]},{cards:[id(1),id(1)],marks:[]},
    {cards:[],marks:['x']},{cards:[id(3)],marks:[edge.id]},{cards:[id(1)],marks:[id(999)]}]){
    assert.throws(()=>readDrawings({...raw,items:[{...frame,lock},...data.items.slice(1)]}))
  }
  for(const lock of [{cards:[id(1)],marks:[]},{cards:[],marks:[title.id]},{cards:[],marks:[locked.id]}]){
    const other={...frame,id:id(19),lock}
    assert.throws(()=>readDrawings({...raw,items:[locked,...data.items.slice(1),other]}))
  }
})
test('a stale source position or a missing or out-of-scope member rejects the entire move',()=>{
  const {snap,points,data,patch,change}=fixture()
  const input=change(patch)
  assert.equal(changeGroup(data,points,{...input,scope:'bots'},snap).code,'missing')
  assert.equal(changeGroup(data,points,{...input,scope:'projects'},snap).code,'missing')
  assert.equal(changeGroup(data,points,{...input,points:[]},snap).code,'invalid')
  assert.equal(changeGroup(data,points,{...input,rev:4},snap).code,'stale')
  const plan={...points,all:{[id(1)]:[12,35]}}
  assert.equal(changeGroup(data,plan,input,snap).code,'stale')
  assert.equal(changeGroup(data,points,input,{...snap,bots:[]}).code,'missing')
  assert.equal(changeGroup(data,points,{...input,points:[{...input.points[0],after:[3,Infinity]},input.points[1]]},snap).code,'invalid')
  assert.deepEqual(points.all,{})
  assert.deepEqual(data,raw)
})

test('0.10.0 layouts and modes are read without writes and retained after a first group edit',async()=>{
  const h=host()
  const oldLayout=readLayout()
  oldLayout.bots[id(2)]=[-91,113];oldLayout.desk.panel='hierarchy';oldLayout.rev=8
  h.disk.set(LAYOUT_KEY,structuredClone(oldLayout))
  const oldBots={rev:2,items:[free]}
  h.disk.set(DRAWING_KEY+'bots',oldBots)
  assert.deepEqual(await h.read(),oldLayout)
  assert.deepEqual(await h.get(),raw)
  assert.equal(h.writes.length,0)
  const result=await h.draw(h.change(h.patch),editor)
  assert.ok(result.ok)
  assert.deepEqual(h.writes,[CANVAS_KEY])
  assert.deepEqual(h.disk.get(LAYOUT_KEY),oldLayout)
  assert.deepEqual(h.disk.get(DRAWING_KEY+'all'),raw)
  assert.deepEqual(await h.get('bots'),oldBots)
  assert.deepEqual((await h.read()).bots,oldLayout.bots)
  assert.equal((await h.read()).desk.panel,'hierarchy')
  assert.deepEqual(h.snap.layout,result.layout)
  assert.ok(!JSON.stringify([h.posts,h.snap.layout]).includes('项目分区'))
  assert.deepEqual(h.posts.map(row=>row[0]),['map.layoutChanged','map.drawingsChanged'])
  assert.equal((await h.draw(h.change(h.patch),{panel:{surface:'panel',contributionId:'canvas'}})).code,'invalid')
})
test('a failed group save leaves the entire last state and published cards untouched',async()=>{
  const h=host()
  const a=await h.draw(h.change(h.patch))
  const shift=G.patch(h.locked,G.translate(h.locked,-98,52),a.data.items,a.layout.all,h.map)
  h.storage.set=()=>{throw Error('storage full')}
  const result=await h.draw(h.change(shift,2))
  assert.deepEqual(result,{ok:false,code:'storage'})
  assert.deepEqual(await h.get(),a.data)
  assert.deepEqual(await h.read(),a.layout)
  assert.deepEqual(h.snap.layout,a.layout)
  assert.equal(h.posts.length,2)
})
test('individual moves, resets and deletions respect locks without preventing unlock or removing their content',async()=>{
  const h=host()
  const a=await h.draw(h.change(h.patch))
  const move={op:'move',scope:'all',id:id(1),rev:a.layout.rev,x:-90,y:50}
  assert.equal((await h.arrange(move)).code,'locked')
  assert.equal((await h.draw({op:'remove',id:title.id,scope:'all',rev:2})).code,'locked')
  assert.equal((await h.draw({op:'put',id:title.id,scope:'all',rev:2,value:{...title,size:16}})).code,'locked')
  const normal=await h.arrange({...move,id:id(3)})
  assert.equal(normal.ok,true)
  const reset=await h.arrange({op:'reset',rev:normal.layout.rev,scope:'all'})
  assert.deepEqual(reset.layout.all,a.layout.all)
  const drop=G.patch(h.locked,null,a.data.items,a.layout.all,h.map)
  const result=await h.draw(h.change(drop,2))
  assert.deepEqual(result.data.items,raw.items.slice(1))
  assert.deepEqual((await h.read()).all,a.layout.all)
  assert.ok((await h.arrange({...move,rev:reset.layout.rev})).ok)
  assert.equal((await h.draw(h.change(G.reverse(drop),3))).code,'stale')
})
test('two surfaces cannot move or change the same group concurrently and stale geometry cannot replace it',async()=>{
  const h=host(),a=await h.draw(h.change(h.patch))
  const shifts=[50,77].map(dx=>G.patch(h.locked,G.translate(h.locked,dx,-1),a.data.items,a.layout.all,h.map))
  const wrong=structuredClone(shifts[0]);wrong.points[1].after[0]+=77
  assert.equal((await h.draw(h.change(wrong,2))).code,'invalid')
  const [one,two]=await Promise.all([h.draw(h.change(shifts[0],2),editor),h.draw(h.change(shifts[1],2),panel)])
  assert.equal(one.ok,true);assert.equal(two.code,'stale')
  assert.deepEqual(two.layout,one.layout)
  assert.deepEqual(two.data,one.data)
  assert.equal(h.writes.length,2)
})
test('client groups queued lock, move, undo and redo in consistent undo units',async()=>{
  const h=host(),warn=[]
  let layout=readLayout()
  const client=createDrawingStore(async input=>{
    const result=await h.draw(input)
    if(result.layout)layout=result.layout
    return result
  },()=>{},s=>warn.push(s))
  await client.load('all')
  const state=client.state('all')
  const points=()=>G.positions(layout.all,state.queue)
  const write=p=>client.edit('all',p.id,p.after,p)
  assert.ok(write(h.patch))
  const shifted=G.translate(h.locked,100,47)
  assert.ok(write(G.patch(h.locked,shifted,state.items,points(),h.map)))
  assert.deepEqual(points()[id(2)],[359,227])
  client.history('all');client.history('all')
  assert.deepEqual(points(),{})
  assert.deepEqual(state.items,raw.items)
  client.history('all',true);client.history('all',true)
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(points()[id(2)],[359,227])
  assert.deepEqual((await h.get()).items,state.items)
  assert.deepEqual((await h.read()).all,points())
  assert.deepEqual(state.items[1],G.translate(title,100,47))
  assert.deepEqual(warn,[])
  assert.equal(state.queue.length,0)
})
test('context commands distinguish standalone titles, boxes and locked frames and respect masking',()=>{
  const ids=list=>list.flat().map(k=>k.id)
  assert.deepEqual(ids(M.shape(title)),['edit','label','remove'])
  assert.ok(ids(M.shape(frame)).includes('lock'))
  assert.ok(!ids(M.shape(fixture().locked)).includes('frame'))
  assert.ok(M.shape(fixture().locked).flat().some(a=>a.label==='解锁内容'))
  const opt={scope:'all',scopes:{all:'所有'},drawing:true}
  assert.ok(ids(M.canvas(opt)).includes('addText'))
  assert.ok(!ids(M.canvas({...opt,mask:true})).includes('addText'))
})

test('an elastic group and a locked drawing never control the same card in either creation order',async()=>{
  const h=host()
  const value={id:id(41),name:'资料准备',color:'teal',x:0,y:0,members:[id(2)]}
  const input={op:'group',rev:0,id:value.id,before:null,value,scope:'all'}
  assert.equal((await h.arrange(input)).ok,true)
  assert.equal((await h.draw(h.change(h.patch))).code,'grouped')
  assert.equal((await h.arrange({...input,rev:1,before:value,value:null})).ok,true)
  assert.equal((await h.draw(h.change(h.patch))).ok,true)
  const count=h.writes.length,prior=await h.read()
  const result=await h.arrange({...input,rev:prior.rev})
  assert.equal(result.code,'locked')
  assert.equal(h.writes.length,count)
  assert.deepEqual(await h.read(),prior)
  const map=layout()
  map.boxes[0].team=value.id
  assert.equal(G.collect(frame,h.data.items,map,D).code,'grouped')
})

test('reset preserves original grouped positions and the group but clears unrelated cards',async()=>{
  const h=host()
  for(const [i,key] of [id(1),id(2)].entries()){
    assert.equal((await h.arrange({op:'move',scope:'all',id:key,x:44,y:52,rev:i})).ok,true)
  }
  const value={id:id(41),name:'复核',color:'violet',x:90,y:120,members:[id(1)]}
  const input={op:'group',rev:2,id:value.id,before:null,value,scope:'all'}
  const [created,stale]=await Promise.all([h.arrange(input),h.arrange(input,editor)])
  assert.ok(created.ok)
  assert.equal(stale.code,'stale')
  const reset=await h.arrange({op:'reset',scope:'all',rev:3})
  assert.deepEqual(reset.layout.all,{[id(1)]:[44,52]})
  assert.deepEqual(reset.layout.groups.all,[value])
  assert.deepEqual((await h.get()).items,h.data.items)
  h.storage.set=()=>{throw Error('full')}
  assert.equal((await h.arrange({...input,rev:4,before:value,value:null})).code,'storage')
  assert.deepEqual(await h.read(),reset.layout)
})

test('member release, layout revision and sibling pin are saved and published once, even with a concurrent editor',async()=>{
  const h=host(),g={id:id(60),name:'校对',color:'amber',x:0,y:30,members:[id(3),id(4)]}
  const change={id:g.id,before:g,value:null}
  const input={op:'regroup',rev:1,scope:'all',changes:[change],points:[
    {id:id(3),before:null,after:[20,-140]},{id:id(4),before:null,after:[320,140]}
  ]}
  const made=await h.arrange({op:'group',scope:'all',rev:0,id:g.id,before:null,value:g})
  const count=h.writes.length,posts=h.posts.length
  const write=h.storage.set
  h.storage.set=()=>{throw Error('storage busy')}
  assert.equal((await h.arrange(input)).code,'storage')
  assert.deepEqual(await h.read(),made.layout)
  assert.equal(h.posts.length,posts)
  h.storage.set=write
  const [placed,stale]=await Promise.all([h.arrange(input),h.arrange(input,editor)])
  assert.ok(placed.ok)
  assert.equal(stale.code,'stale')
  assert.deepEqual(placed.layout,stale.layout)
  assert.equal(h.posts.length,posts+1)
  assert.equal(h.writes.length,count+1)
  assert.equal(placed.layout.rev,2)
  assert.deepEqual(placed.layout.groups.all,[])
  assert.deepEqual(placed.layout.all,{[id(3)]:[20,-140],[id(4)]:[320,140]})
  assert.deepEqual((await h.get()).items,h.data.items)
})
test('a transfer into a locked card fails without removing the source or moving its sibling',async()=>{
  const h=host(),g={id:id(71),name:'准备',color:'teal',x:120,y:80,members:[id(3),id(4)]}
  assert.ok((await h.draw(h.change(h.patch))).ok)
  const made=await h.arrange({op:'group',scope:'all',rev:(await h.read()).rev,id:g.id,before:null,value:g})
  assert.ok(made.ok)
  const count=h.writes.length,posts=h.posts.length
  const dest={...g,id:id(72),name:'整理',members:[id(2),id(3)]}
  const result=await h.arrange({op:'regroup',scope:'all',rev:made.layout.rev,
    changes:[{id:g.id,before:g,value:null},{id:dest.id,before:null,value:dest}],
    points:[{id:id(4),before:null,after:[400,-200]}]})
  assert.equal(result.code,'locked')
  assert.equal(h.writes.length,count)
  assert.equal(h.posts.length,posts)
  assert.deepEqual(await h.read(),made.layout)
})
