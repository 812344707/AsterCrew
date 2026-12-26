'use strict'
// These operations are shared by the renderer and worker. A group stores only
// fixed membership. Endpoints attached to cards must never be translated twice.
const DrawingGroup=(()=>{
  const round=v=>Math.round(v*10)/10
  const point=(p,dx,dy)=>p.card?p:{x:round(p.x+dx),y:round(p.y+dy)}
  const translate=(s,dx,dy)=>({...s,a:point(s.a,dx,dy),b:point(s.b,dx,dy)})
  const owner=(items,id,key='marks')=>items.find(s=>s.lock?.[key].includes(id))
  function collect(s,items,plan,D){
    const g=D.geometry(s,plan)
    if(!g||s.kind!=='box'||s.lock)return {code:'invalid'}
    const r=g.r
    const contains=p=>p.x>=r.x-.1&&p.x<=r.x+r.w+.1&&p.y>=r.y-.1&&p.y<=r.y+r.h+.1
    const inside=plan.boxes.filter(b=>contains({x:b.x-b.w/2,y:b.y-b.h/2})&&
      contains({x:b.x+b.w/2,y:b.y+b.h/2}))
    if(inside.some(b=>b.team))return {code:'grouped'}
    const cards=inside.map(b=>b.n.id)
    if(cards.length>200)return {code:'limit'}
    if(cards.some(id=>owner(items,id,'cards')))return {code:'locked'}
    const marks=[]
    for(const m of items){
      if(m.id===s.id)continue
      const geo=D.geometry(m,plan)
      if(!geo)continue
      if([m.a.card,m.b.card,...(m.frame?.cards||[])].some(id=>id&&!cards.includes(id)))continue
      if(!geo.handles.every(contains))continue
      if(m.lock||owner(items,m.id))return {code:'locked'}
      marks.push(m.id)
    }
    if(!cards.length&&!marks.length)return {code:'empty'}
    return {value:{...D.unpin(s,g),lock:{cards,marks}}}
  }
  // A single patch is also the unit of undo and of conflict detection.
  function patch(before,after,items,positions,plan){
    const group=before?.lock||after?.lock
    const moving=!!(before?.lock&&after?.lock)
    const dx=moving?round(after.a.x-before.a.x):0,dy=moving?round(after.a.y-before.a.y):0
    const points=[]
    for(const id of group.cards){
      const prior=positions[id]||null,b=plan?.visible.get(id)
      const next=!after?.lock?prior:moving?
        prior&&[round(prior[0]+dx),round(prior[1]+dy)]:
        b&&[round(b.x),round(b.y)]
      if(after?.lock&&!next)return null
      points.push({id,before:prior,after:next})
    }
    const members=[]
    for(const id of group.marks){
      const m=items.find(v=>v.id===id)
      if(!m)return null
      members.push({id,before:m,after:moving?translate(m,dx,dy):m})
    }
    return {id:(before||after).id,before,after,points,members}
  }
  function reverse(p){
    const flip=({id,before,after})=>({id,before:after,after:before})
    return p.points?{...flip(p),members:p.members.map(flip),points:p.points.map(flip)}:flip(p)
  }
  function positions(base,queue){
    let result=base
    for(const p of queue)if(p.points?.length){
      if(result===base)result={...base}
      for(const pt of p.points){
        if(pt.after)result[pt.id]=pt.after
        else delete result[pt.id]
      }
    }
    return result
  }
  return {owner,translate,collect,patch,reverse,positions}
})()
if(typeof module!=='undefined')module.exports=DrawingGroup
