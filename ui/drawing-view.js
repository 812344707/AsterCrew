'use strict'
// Paint in map coordinates. Connection strokes and frames are below the cards,
// while drag handles remain above them, even during a card move.
function createDrawingLayer(world,E){
  const svg=name=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg','svg')
    node.setAttribute('class','ink-layer '+name)
    node.setAttribute('aria-hidden','true')
    return node
  }
  const layer=svg('ink-shapes'),titles=svg('ink-titles'),handles=svg('ink-handles')
  world.querySelector('#pc-boxes').before(layer)
  world.append(titles,handles)
  const ctx=document.createElement('canvas').getContext('2d')
  ctx.font='600 13px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif'
  // Moving a card can repaint hundreds of unchanged labels on every frame.
  const metrics=new WeakMap()
  function measure(s,max){
    const cached=metrics.get(s)
    if(cached?.max===max&&cached.label===s.label)return cached
    const lines=['']
    for(const ch of s.label){
      const i=lines.length-1
      if(ctx.measureText(lines[i]+ch).width>max)lines.push(ch)
      else lines[i]+=ch
    }
    const w=Math.ceil(Math.max(...lines.map(t=>ctx.measureText(t).width)))+18,h=lines.length*17+7
    const result={w,h,lines,max,label:s.label}
    metrics.set(s,result)
    return result
  }
  // Titles have a world-space footprint. Use the same measurements for drawing,
  // group hit testing and fitting a map, independently of the current zoom.
  const titleCtx=document.createElement('canvas').getContext('2d')
  const titleMetrics=new WeakMap()
  function titleLines(text,size,max=330){
    titleCtx.font=`650 ${size}px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif`
    const lines=[]
    for(const line of text.split('\n')){
      let run=''
      for(const ch of line){
        if(run&&titleCtx.measureText(run+ch).width>max){lines.push(run);run=''}
        run+=ch
      }
      lines.push(run)
    }
    return {lines,width:Math.ceil(Math.max(...lines.map(t=>titleCtx.measureText(t).width))),step:Math.ceil(size*1.35)}
  }
  function textBox(s,center,max){
    const {width,step,lines}=titleLines(s.label,s.size,max)
    const w=Math.max(56,width+34),h=lines.length*step+16
    const a=DrawingData.point({x:center.x-w/2,y:center.y-h/2})
    return {...s,a,b:DrawingData.point({x:a.x+w,y:a.y+h})}
  }
  function title(s,g,chosen){
    const {x,y,w,h}=g.r
    if(!titleMetrics.has(s))titleMetrics.set(s,titleLines(s.label,s.size,Math.max(s.size,w-33.9)))
    const {lines,step}=titleMetrics.get(s)
    return `<g data-ink="${s.id}" class="ink-text tone-${s.color}${chosen?' ink-chosen':''}" transform="translate(${x} ${y})">
      <rect class="ink-title-face" rx="9" width="${w}" height="${h}"/>
      <rect class="ink-title-accent" x="7" y="8" width="4" height="${h-16}" rx="2"/>
      ${lines.map((t,i)=>`<text x="19" y="${h/2+(i-(lines.length-1)/2)*step+s.size*.35}" style="font-size:${s.size}px">${E(t)}</text>`).join('')}</g>`
  }
  function badge(s,g,u){
    if(!s.lock)return ''
    const wide=g.r.w>132*u,w=wide?72:27
    const y=s.label&&measure(s,202).w*u+(w+34)*u>g.r.w?g.r.y+g.r.h:g.r.y
    return `<g class="ink-lock-badge" transform="translate(${g.r.x+g.r.w-12*u} ${y}) scale(${u})">
      <rect x="${-w}" y="-12" rx="7" width="${w}" height="24"/>
      <path transform="translate(${6-w} -8)" d="M4 7V5a4 4 0 0 1 8 0v2M3 7h10v8H3ZM8 10v2"/>
      ${wide?'<text x="-8" y="4">已锁定</text>':''}</g>`
  }
  function caption(s,g,u){
    if(!s.label)return ''
    const {lines,w,h}=measure(s,g.bend?134:202)
    let x=g.mid.x+(g.r?w*u/2:0)
    if(g.bend){
      const edge=Math.max(g.bend*g.start.x,g.bend*g.end.x)
      x=g.bend*Math.max(g.bend*x,edge+w*u/2+3)
    }
    return `<g class="ink-caption" transform="translate(${x} ${g.mid.y}) scale(${u})">
      <rect x="${-w/2}" y="${-h/2}" rx="6" width="${w}" height="${h}"/>
      ${lines.map((t,i)=>`<text x="0" y="${(i-(lines.length-1)/2)*17+4.5}">${E(t)}</text>`).join('')}</g>`
  }
  function stroke(s,g,u,zoom){
    const attrs=`stroke-width="${2.6*u}" ${s.dash?'stroke-dasharray="'+8*u+' '+5*u+'"':''}`
    let tag,geometry,tip=''
    if(g.r){
      const r=g.r
      tag='rect'
      geometry=`x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${Math.min(13,r.w/3,r.h/3)}"`
    }else{
      tag='path'
      const {start:a,end:b,c,d}=g
      const line=c?`C ${c.x} ${c.y} ${d.x} ${d.y}`:'L'
      geometry=`d="M ${a.x} ${a.y} ${line} ${b.x} ${b.y}"`
      if(s.kind==='arrow'){
        const last=d||a,angle=Math.atan2(b.y-last.y,b.x-last.x)*180/Math.PI
        const k=Math.min(u,DrawingData.distance(last,b)/16)
        tip=`<path class="ink-tip" transform="translate(${b.x} ${b.y}) rotate(${angle}) scale(${k})" d="M1 0 -11 -6 -9 0 -11 6Z"/>`
      }
    }
    return `<${tag} class="ink-outline" ${geometry} stroke-width="${7*u}"/>
      <${tag} class="ink-stroke" ${geometry} ${attrs}/>${tip}
      <${tag} class="ink-hit" ${geometry} stroke-width="${Math.min(48,13/zoom)}"/>`
  }
  function paint(items,plan,zoom,selected,preview){
    if(!plan||!items.length&&!preview){layer.replaceChildren();titles.replaceChildren();handles.replaceChildren();return}
    const u=Math.max(.72,Math.min(1.45,1/zoom))
    let content='',knobs='',labels=''
    const list=preview?[...items.filter(v=>v.id!==preview.id),preview]:items
    for(const s of list){
      const g=DrawingData.geometry(s,plan)
      if(!g)continue
      const chosen=s.id===selected
      if(s.kind==='text'){labels+=title(s,g,chosen);continue}
      content+=`<g data-ink="${s.id}" class="ink-${s.kind} tone-${s.color}${chosen?' ink-chosen':''}${s.lock?' ink-locked':''}${s===preview?' ink-preview':''}">
        ${stroke(s,g,u,zoom)}${caption(s,g,u)}${badge(s,g,u)}</g>`
      if(chosen&&s!==preview&&!s.lock){
        knobs=g.handles.map((p,i)=>`<g data-ink="${s.id}" data-knob="${i}" class="tone-${s.color}" transform="translate(${p.x} ${p.y}) scale(${1/zoom})">
          <circle class="ink-grip" r="5"/><circle class="ink-grab" r="9"/></g>`).join('')
      }
    }
    layer.innerHTML=content
    titles.innerHTML=labels
    handles.innerHTML=knobs
  }
  return {paint,textBox}
}
