'use strict'
const DrawingData=(()=>{
  const distance=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y)
  const round=x=>Math.round(x*10)/10
  const point=p=>({x:round(p.x),y:round(p.y)})
  function fromScreen(p,{x,y,zoom}){
    return {x:(p.x-x)/zoom,y:(p.y-y)/zoom}
  }
  function snap(p,plan,zoom,preferred){
    if(preferred&&plan.visible.has(preferred))return {card:preferred}
    let closest,score=6/zoom
    for(const b of plan.boxes){
      const dx=Math.max(0,Math.abs(p.x-b.x)-b.w/2),dy=Math.max(0,Math.abs(p.y-b.y)-b.h/2)
      const d=Math.hypot(dx,dy)
      if(d<=score){closest=b.n.id;score=d}
    }
    return closest?{card:closest}:point(p)
  }
  const locate=(p,plan)=>p.card?plan?.visible.get(p.card):p
  function constrain(start,p,box){
    const dx=p.x-start.x,dy=p.y-start.y
    if(box){
      const edge=Math.max(Math.abs(dx),Math.abs(dy))
      return point({x:start.x+edge*(dx<0?-1:1),y:start.y+edge*(dy<0?-1:1)})
    }
    const angle=Math.round(Math.atan2(dy,dx)*4/Math.PI)*Math.PI/4,len=Math.hypot(dx,dy)
    return point({x:start.x+len*Math.cos(angle),y:start.y+len*Math.sin(angle)})
  }
  function rect(a,b){
    return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)}
  }
  function corners(r){
    return [{x:r.x,y:r.y},{x:r.x+r.w,y:r.y},{x:r.x+r.w,y:r.y+r.h},{x:r.x,y:r.y+r.h}]
  }
  function valid(s){
    if(s.a.card||s.b.card)return s.kind!=='box'&&s.kind!=='text'&&s.a.card!==s.b.card
    if(s.kind==='text')return !!s.label.trim()&&s.a.x<s.b.x&&s.a.y<s.b.y
    if(s.kind==='box')return s.a.x!==s.b.x&&s.a.y!==s.b.y
    return distance(s.a,s.b)>.01
  }
  function edges(boxes){
    return [Math.min(...boxes.map(b=>b.x-b.w/2)),Math.min(...boxes.map(b=>b.y-b.h/2)),
      Math.max(...boxes.map(b=>b.x+b.w/2)),Math.max(...boxes.map(b=>b.y+b.h/2))]
  }
  // Capture only fully enclosed cards at the end of a gesture. Overlaps are
  // not membership, and drawing a frame never changes the actual project tree.
  function pin(s,plan){
    const r=rect(s.a,s.b)
    const inside=plan.boxes.filter(b=>b.x-b.w/2>=r.x-.1&&b.y-b.h/2>=r.y-.1&&
      b.x+b.w/2<=r.x+r.w+.1&&b.y+b.h/2<=r.y+r.h+.1)
    if(!inside.length||inside.length>200)return
    const [l,t,right,bottom]=edges(inside)
    const pad=[l-r.x,t-r.y,r.x+r.w-right,r.y+r.h-bottom].map(x=>round(Math.max(x,0)))
    return {...s,frame:{cards:inside.map(b=>b.n.id),pad}}
  }
  function unpin(s,g){
    const {frame,...fixed}=s
    return {...fixed,a:point(g.handles[0]),b:point(g.handles[2])}
  }
  function port(a,b){
    if(!a.w)return point(a)
    const x=b.x-a.x,y=b.y-a.y
    const t=Math.min((a.w/2+2)/Math.abs(x),(a.h/2+2)/Math.abs(y))
    return Number.isFinite(t)?{x:a.x+x*t,y:a.y+y*t}:point(a)
  }
  function geometry(s,plan){
    const a=locate(s.a,plan),b=locate(s.b,plan)
    if(!a||!b)return null // A filtered or folded card is not a free endpoint.
    if(s.kind==='text'){
      const r=rect(a,b)
      return {r,handles:corners(r),mid:{x:r.x+r.w/2,y:r.y+r.h/2}}
    }
    if(s.kind==='box'){
      let r=rect(a,b)
      if(s.frame){
        const visible=s.frame.cards.map(id=>plan.visible.get(id)).filter(Boolean)
        if(!visible.length)return null
        const [l,t,right,bottom]=edges(visible),[x,y,u,v]=s.frame.pad
        r={x:l-x,y:t-y,w:right-l+x+u,h:bottom-t+y+v}
      }
      return {r,handles:corners(r),mid:{x:r.x+14,y:r.y}}
    }
    let start=port(a,b),end=port(b,a)
    const dx=Math.abs(b.x-a.x),dy=Math.abs(b.y-a.y)
    // A short gap leaves no room for the arrowhead. A long, aligned link can
    // otherwise run behind every intervening row when a sidebar reflows.
    if(a.w&&b.w&&s.kind==='arrow'){
      const alignedX=dx<(a.w+b.w)/2,alignedY=dy<(a.h+b.h)/2
      const side=alignedX&&(!alignedY||dy>dx)
      if(alignedX||alignedY){
        const along=p=>side?p.y:p.x,cross=p=>side?p.x:p.y
        const gap=side?dy-(a.h+b.h)/2:dx-(a.w+b.w)/2
        const from=Math.min(along(a),along(b)),to=Math.max(along(a),along(b))
        const half=c=>(side?c.w:c.h)/2
        const boundary=(c,sign)=>sign*cross(c)+half(c)+2
        let blocked=false,outerMax=Math.max(boundary(a,1),boundary(b,1)),outerMin=Math.max(boundary(a,-1),boundary(b,-1))
        if(gap>=42)for(const box of plan.boxes){
          if(box===a||box===b||along(box)<=from||along(box)>=to)continue
          const f=(along(box)-along(a))/(along(b)-along(a))
          if(Math.abs(cross(box)-cross(a)-(cross(b)-cross(a))*f)>(side?box.w:box.h)/2+6)continue
          outerMax=Math.max(outerMax,boundary(box,1))
          outerMin=Math.max(outerMin,boundary(box,-1))
          blocked=true
        }
        if(blocked||gap<42){
          // A chain A → B → C needs distinct incoming and outgoing ports at B.
          // Prefer the side with room for a caption between neighbouring columns.
          const room=Math.max(54,Math.min(118,16+s.label.length*10))
          let positive=Infinity,negative=Infinity
          for(const box of plan.boxes){
            if(box===a||box===b||along(box)<from-(side?box.h:box.w)/2||along(box)>to+(side?box.h:box.w)/2)continue
            const p=cross(box)-half(box)-outerMax,n=-cross(box)-half(box)-outerMin
            if(p>=0)positive=Math.min(positive,p)
            if(n>=0)negative=Math.min(negative,n)
          }
          const sign=positive<room*1.3&&negative>positive?-1:1
          const edge=(c,dir)=>side?{x:sign*boundary(c,sign),y:c.y+dir*Math.min(16,c.h/4)}:
            {x:c.x+dir*c.w/6,y:sign*boundary(c,sign)}
          const direction=along(a)<=along(b)?1:-1
          start=edge(a,direction);end=edge(b,-direction)
          const outer=sign*((sign===1?outerMax:outerMin)+room)
          const control=p=>side?{x:outer,y:p.y}:{x:p.x,y:outer}
          const c=control(start),d=control(end)
          return {start,end,c,d,bend:side?sign:0,handles:[start,end],mid:{x:(start.x+3*c.x+3*d.x+end.x)/8,y:(start.y+3*c.y+3*d.y+end.y)/8}}
        }
      }
    }
    return {start,end,handles:[start,end],mid:{x:(start.x+end.x)/2,y:(start.y+end.y)/2}}
  }
  function shift(s,geo,dx,dy){
    if(s.kind==='text')return {...s,a:point({x:s.a.x+dx,y:s.a.y+dy}),b:point({x:s.b.x+dx,y:s.b.y+dy})}
    if(s.frame)s=unpin(s,geo)
    const move=p=>point({x:p.x+dx,y:p.y+dy})
    return {...s,a:move(s.kind==='box'?s.a:geo.start),b:move(s.kind==='box'?s.b:geo.end)}
  }
  function resize(s,g,i,p,plan,locked){
    if(s.kind==='box'){
      if(s.frame)s=unpin(s,g)
      const a=point(g.handles[(i+2)%4])
      return {...s,a,b:locked?constrain(a,p,true):point(p)}
    }
    const fixed=locate(i===0?s.b:s.a,plan)
    const next=locked&&!p.card&&fixed?constrain(fixed,p,false):p
    return {...s,[i===0?'a':'b']:next}
  }
  function bounds(plan,items){
    let left=plan.minX,right=left+plan.width,top=plan.minY,bottom=top+plan.height
    for(const s of items){
      const g=geometry(s,plan)
      if(!g)continue
      for(const p of [...g.handles,g.c,g.d])if(p){
        left=Math.min(left,p.x-12);right=Math.max(right,p.x+12)
        top=Math.min(top,p.y-12);bottom=Math.max(bottom,p.y+12)
      }
      if(s.label&&s.kind!=='text'){
        const w=Math.min(125,10+s.label.length*7)
        left=Math.min(left,g.mid.x-(g.r?10:w));right=Math.max(right,g.mid.x+(g.r?w*2:w))
        top=Math.min(top,g.mid.y-22);bottom=Math.max(bottom,g.mid.y+22)
      }
    }
    return {minX:left,minY:top,width:right-left,height:bottom-top}
  }
  return {distance,point,fromScreen,snap,locate,constrain,valid,geometry,shift,resize,bounds,pin,unpin}
})()
if(typeof module!=='undefined')module.exports=DrawingData
