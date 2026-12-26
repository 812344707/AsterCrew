'use strict'
// An overview group is a view over existing identities. It never parents a
// workspace or contributes another copy of a conversation to roll-up totals.
const MapTeams=(()=>{
  const colors={teal:'青色',violet:'紫色',amber:'橙色',rose:'玫红色',slate:'灰色'}
  const names={project:'项目',bot:'Bot',talk:'对话',space:'工作区'}
  const norm=s=>String(s||'').normalize('NFKC').trim().toLowerCase()
  const owner=(groups,id)=>groups.find(g=>g.members.includes(id))
  const movable=n=>!!n&&Object.hasOwn(names,n.kind)
  function toggle(group){
    const {collapsed,...rest}=group
    return collapsed?rest:{...rest,collapsed:true}
  }
  function nameError(groups,id,raw){
    const name=raw.trim()
    if(!/[^\s\p{Cf}]/u.test(name))return '请填写分组名称'
    if(name.length>48)return '组名最多 48 个字符'
    if(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(name))return '组名不能含换行或控制字符'
    if(groups.some(g=>g.id!==id&&norm(g.name)===norm(name)))return '已有同名分组，请换个名字'
    return ''
  }
  function defaults(groups){
    const taken=new Set(groups.map(g=>norm(g.name)))
    let index=1
    while(taken.has('分组 '+index))index++
    const palette=Object.keys(colors)
    return {name:'分组 '+index,color:palette[groups.length%palette.length]}
  }
  const eligible=(r,scope)=>!r.archived&&(r.kind==='chat'&&scope!=='projects'||r.kind==='direct'&&scope!=='bots')
  const context=(d,r)=>r.kind==='chat'?d.bot(r.bot)?.name||'Bot':r.workspace||d.project(r.project)?.name||'工作区'
  function catalog(d,tree,scope){
    const rows=[]
    if(d.mask)return rows
    if(scope!=='bots')for(const n of tree.projects)rows.push({id:n.id,kind:'project',name:n.label,source:n.children.length+' 个下级',tags:n.tags})
    if(scope!=='projects')for(const n of tree.bots)rows.push({id:n.id,kind:'bot',name:n.label,source:n.ownEntries.length+' 条对话',tags:n.tags})
    for(const r of d.bucket.talk)if(eligible(r,scope)){
      rows.push({id:r.id,kind:'talk',name:r.title,source:context(d,r),tags:[]})
    }
    if(scope!=='bots')for(const n of tree.nodes.values())if(n.kind==='space'){
      const project=tree.nodes.get(n.scope)
      rows.push({id:n.id,kind:'space',name:n.label,source:[project?.label,n.branch!==n.label?n.branch:''].filter(Boolean).join(' / '),tags:[]})
    }
    return rows
  }
  // Show only explicitly chosen conversations. Keep them out of root.children,
  // project paths, frequency totals, the bookmark tree and default overviews.
  function attach(d,tree,groups,scope,positions={}){
    for(const n of tree.nodes.values()){
      if(n.kind==='talk')tree.nodes.delete(n.id)
      else if(n.teamName)delete n.teamName
    }
    const hiddenBots=new Set()
    if(d.mask||!groups.length&&!Object.keys(positions).length)return hiddenBots
    const picked=new Map(groups.flatMap(g=>g.members.map(id=>[id,g.name])))
    // A detached conversation stays visible only where it was explicitly placed.
    for(const r of d.bucket.talk)if(positions[r.id]&&!picked.has(r.id)&&eligible(r,scope))picked.set(r.id,'')
    if(!picked.size)return hiddenBots
    const byId=new Map()
    for(const n of tree.nodes.values()){
      if(!['space','bot','project'].includes(n.kind))continue
      if(picked.has(n.id)){
        n.teamName=picked.get(n.id)
        if(n.kind==='bot')hiddenBots.add(n.id)
      }
      for(const e of n.ownEntries)if(picked.has(e.id))byId.set(e.id,e)
    }
    const unread=new Set(d.s.desk?.unreadRows||[])
    for(const r of d.bucket.talk){
      if(!picked.has(r.id)||!eligible(r,scope)||tree.nodes.has(r.id))continue
      const e=byId.get(r.id)
      const n={id:r.id,kind:'talk',row:r,label:r.title,teamName:picked.get(r.id),context:context(d,r),
        parent:'all',tags:[],children:[],icon:'messages',color:(r.kind==='chat'?d.bot(r.bot):d.project(r.project))?.color||'#587bb9',
        running:r.running||r.status==='running',unread:unread.has(r.id)||!!r.unread,timer:r.timer||'',
        total:e?.total||0,partial:!e?.known,known:!!e?.known,entries:[{row:r}],ownEntries:[]}
      tree.nodes.set(n.id,n)
    }
    return hiddenBots
  }
  // Cards may have multiple lines of text. Grid columns take their widest
  // measured member, rows their tallest. The title has a reserved strip.
  function pack(group,members,narrow,head=42){
    if(group.collapsed){
      const count=members.length
      const running=members.some(b=>b.n.running),unread=members.some(b=>b.n.unread)
      // Reserve the pencil and both status icons even before activity changes.
      const w=narrow?236:Math.min(294,Math.max(230,184+group.name.length*14))
      return {id:group.id,group,x:group.x,y:group.y,w,h:head,head,count,running,unread,members:[],cells:[],narrow}
    }
    const cols=narrow?1:members.length<=3?1:members.length<=8?2:members.length<=15?3:4
    const col=Array(cols).fill(0),row=[]
    for(const [i,b] of members.entries()){
      col[i%cols]=Math.max(col[i%cols],b.w)
      const j=Math.floor(i/cols)
      row[j]=Math.max(row[j]||0,b.h)
    }
    const sum=a=>a.reduce((s,n)=>s+n,0)
    const w=sum(col)+40+(cols-1)*24
    const h=head+sum(row)+28+Math.max(0,row.length-1)*18
    const cells=members.map((b,i)=>{
      const x=i%cols,y=Math.floor(i/cols)
      return {x:20+sum(col.slice(0,x))+24*x+col[x]/2,y:head+10+sum(row.slice(0,y))+18*y+row[y]/2}
    })
    return {id:group.id,group,x:group.x,y:group.y,w,h,head,members,cells,narrow}
  }
  function place(g,x,y){
    g.x=x;g.y=y
    for(const [i,b] of g.members.entries()){
      b.x=x+g.cells[i].x;b.y=y+g.cells[i].y
      b.team=g.id;b.moved=true
    }
  }
  // Nearest free position on either axis. The new frame moves as one, so it
  // cannot sweep intervening unrelated cards into its membership.
  function freeSpot(rect,obstacles,gap=26,viewport){
    const {w,h}=rect
    const bounds=viewport&&w<=viewport.w&&h<=viewport.h?viewport:null
    const fit=(v,lo,hi)=>Math.max(lo,Math.min(v,hi))
    const x=bounds?fit(rect.x,bounds.x,bounds.x+bounds.w-w):rect.x
    const y=bounds?fit(rect.y,bounds.y,bounds.y+bounds.h-h):rect.y
    function distance(items,p,k,size,len){
      const list=items.map(a=>[a[k]-len-gap,a[k]+a[size]+gap]).sort((a,b)=>a[0]-b[0])
      let hi=p,lo=p
      for(const [start,end] of list)if(hi>start&&hi<end)hi=end
      for(const [start,end] of list.sort((a,b)=>b[1]-a[1]))if(lo>start&&lo<end)lo=start
      if(bounds){
        if(hi+len>bounds[k]+bounds[size])hi=Infinity
        if(lo<bounds[k])lo=-Infinity
      }
      return Math.abs(hi-p)<=Math.abs(lo-p)?hi:lo
    }
    const X=distance(obstacles.filter(a=>a.y<y+h+gap&&a.y+a.h+gap>y),x,'x','w',w)
    const Y=distance(obstacles.filter(a=>a.x<x+w+gap&&a.x+a.w+gap>x),y,'y','h',h)
    // A side release on a narrow panel may only have room above or below
    // the frame. If neither axis fits, the view will follow the freed card.
    if(bounds&&!Number.isFinite(X)&&!Number.isFinite(Y))return freeSpot(rect,obstacles,gap)
    return Math.abs(X-x)<=Math.abs(Y-y)?{x:X,y}:{x,y:Y}
  }
  const rect=b=>({x:b.x-b.w/2,y:b.y-b.h/2,w:b.w,h:b.h})
  // Pointer capture keeps events on the moving card. Hit-test the actual
  // painted rectangles in map coordinates, independent of zoom or DOM order.
  function overlap(plan,source,pointer,locked,origin){
    if(!source||(source.team&&source.team!==origin?.id)||!movable(source.n)||locked(source.n.id))return null
    const a=rect(source)
    let hit=null,score=0
    function consider(r,card,frame){
      const dx=Math.min(a.x+a.w,r.x+r.w)-Math.max(a.x,r.x)
      const dy=Math.min(a.y+a.h,r.y+r.h)-Math.max(a.y,r.y)
      if(dx<=0||dy<=0)return
      const fraction=dx*dy/Math.min(a.w*a.h,r.w*r.h)
      if(fraction<.25)return
      if(card&&locked(card.n.id))return
      const inside=pointer.x>=r.x&&pointer.x<=r.x+r.w&&pointer.y>=r.y&&pointer.y<=r.y+r.h
      const rank=fraction+(inside?2:0)
      if(rank>score){score=rank;hit={card,frame}}
    }
    for(const frame of plan.teams)if(frame!==origin)consider(frame,null,frame)
    for(const b of plan.boxes){
      if(!b.team&&b!==source&&movable(b.n))consider(rect(b),b,null)
    }
    return hit
  }
  // The source frame remains fixed until release. Crossing its edge and
  // returning (or simply adjusting within the grid) leaves membership intact.
  function dropIntent(plan,box,origin,pointer,locked,altKey){
    if(origin&&pointer.x>=origin.x&&pointer.x<=origin.x+origin.w&&pointer.y>=origin.y&&pointer.y<=origin.y+origin.h)return null
    if(!altKey){
      const hit=overlap(plan,box,pointer,locked,origin)
      if(hit)return hit
    }
    return origin&&!locked(box.n.id)?{exit:true}:null
  }
  // One group edit per release. Never persist a move to the overlapped
  // position, so undo and later ungrouping restore the original coordinates.
  function join(groups,source,hit,uid){
    if(!hit||hit.exit||owner(groups,source))return
    const before=hit.frame?.group||null
    if(before){
      if(before.members.length>=200)return
      return {before,value:{...before,members:[...before.members,source]}}
    }
    const target=hit.card.n.id
    if(target===source||owner(groups,target))return
    const value={id:uid(),...defaults(groups),x:0,y:0,members:[target,source]}
    return {before,value}
  }
  function applyGroups(list,changes){
    for(const {id,before,value} of changes){
      list=!value?list.filter(g=>g.id!==id):before?list.map(g=>g.id===id?value:g):list.concat(value)
    }
    return list
  }
  function applyPoints(base,points=[]){
    const next={...base}
    for(const {id,after} of points){
      if(after)next[id]=after
      else delete next[id]
    }
    return next
  }
  function release({plan,groups,positions,scope,viewport},box,origin,hit,uid){
    const source=box.n.id,before=origin.group
    if(!hit||owner(groups,source)?.id!==before.id||box.team!==before.id)return
    const remaining=before.members.filter(id=>id!==source)
    // Don't dissolve a group based on the visible count alone. A filtered or
    // temporarily missing member still owns its slot and must not be lost.
    const last=remaining.length===1&&origin.members.find(b=>b.n.id===remaining[0])
    const value=remaining.length&&!last?{...before,members:remaining}:null
    const changes=[{id:before.id,before,value}],points=[]
    const pin=(id,x,y)=>points.push({id,before:positions[id]||null,after:[Math.round(x*10)/10,Math.round(y*10)/10]})
    if(last)pin(last.n.id,last.x,last.y)
    if(hit.exit){
      const obstacles=plan.teams.filter(g=>g!==origin).concat(plan.boxes.filter(b=>!b.team&&b.moved).map(rect))
      if(last)obstacles.push(rect(last))
      if(value){
        // Use the space that will actually remain after this row disappears.
        const kept=origin.members.filter(b=>b!==box)
        if(kept.length){
          const {w,h}=pack(value,kept,origin.narrow,origin.head)
          obstacles.push({x:origin.x,y:origin.y,w,h})
        }
      }
      const p=freeSpot(rect(box),obstacles,18,viewport)
      pin(source,p.x+box.w/2,p.y+box.h/2)
    }else{
      const next=join(applyGroups(groups,changes),source,hit,uid)
      if(!next||next.value.id===before.id)return
      changes.push({id:next.value.id,...next})
    }
    return {op:'regroup',scope,changes,points}
  }
  function reverse(edit){
    const changes=edit.changes.slice().reverse().map(({id,before,value})=>({id,before:value,value:before}))
    const points=edit.points.map(({id,before,after})=>({id,before:after,after:before}))
    return {...edit,changes,points}
  }
  function drop(plan,team){
    const fixed=plan.boxes.filter(b=>b.moved&&!b.team).map(rect)
    return freeSpot(team,plan.teams.filter(g=>g!==team).concat(fixed),16)
  }
  function integrate(plan,tree,opts,T){
    const {groups,query,width,sizes,active,timed}=opts
    plan.teams=[]
    if(tree.mask)return plan
    const match=tree.matcher(query||'')
    function card(id,collapsed=false){
      const n=tree.nodes.get(id)
      if(!movable(n))return
      if(plan.visible.has(id))return plan.visible.get(id)
      if(match&&!match(n)||active&&!n.total&&!n.partial||timed&&
        ![n.timer,...n.entries.map(e=>e.row.timer)].some(t=>['active','paused'].includes(t)))return
      if(collapsed)return {n}
      const size=sizes?.get(id)
      const b={n,x:0,y:0,w:Math.max(width<675?174:194,size?.w||0),h:Math.max(54,size?.h||0),
        below:[],side:1,tint:n.color||opts.palette?.get(id)||'#5c61d9',match:!!match,
        ...(['bot','project'].includes(n.kind)?{frequency:T.weight(n,plan.high)}:{})}
      plan.visible.set(id,b);plan.boxes.push(b)
      return b
    }
    for(const group of groups||[]){
      const members=group.members.map(id=>card(id,group.collapsed)).filter(Boolean)
      if(!members.length)continue
      const g=pack(group,members,width<675,opts.headers?.get(group.id))
      place(g,g.x,g.y)
      plan.teams.push(g)
    }
    let loose=false
    for(const [id,pair] of Object.entries(opts.positions||{})){
      if(tree.nodes.get(id)?.kind!=='talk'||plan.visible.has(id))continue
      const b=card(id)
      if(b){b.x=pair[0];b.y=pair[1];b.moved=true;loose=true}
    }
    if(!plan.teams.length&&!loose)return plan
    plan.empty=false
    const fixed=plan.boxes.filter(b=>!b.team&&b.moved).map(rect)
    const reserved=[]
    for(const g of plan.teams){
      if(g.id===opts.preview?.id)continue
      const p=freeSpot(g,reserved.concat(fixed),16)
      place(g,p.x,p.y)
      reserved.push(g)
    }
    const draft=plan.teams.find(g=>g.id===opts.preview?.id)
    if(draft){
      const {center,obstacles,viewport,origin}=opts.preview
      if(center){draft.x=center.x-draft.w/2;draft.y=center.y-draft.h/2}
      if(origin){draft.x=origin.x;draft.y=origin.y}
      if(viewport){
        // A new row or column should stay in view when the whole frame fits.
        // Don't scroll a large, partially visible group back to its beginning.
        const fit=(v,start,len,size)=>origin&&size>len?v:Math.max(start,Math.min(v,start+len-size))
        draft.x=fit(draft.x,viewport.x,viewport.w,draft.w)
        draft.y=fit(draft.y,viewport.y,viewport.h,draft.h)
      }
      // Dragging selects a specific location. Let automatically laid-out
      // neighbours make room there, leaving fixed cards and frames untouched.
      const others=center&&!viewport?plan.boxes.filter(b=>!b.team).map(rect):fixed
      const p=freeSpot(draft,[...reserved,...others,...obstacles])
      place(draft,Math.round(p.x),Math.round(p.y))
    }
    const frames=plan.teams.map(g=>({x:g.x+g.w/2,y:g.y+g.h/2,w:g.w,h:g.h+8}))
    T.separate(plan,frames)
    return T.reflow(plan)
  }
  return {colors,names,norm,owner,movable,toggle,nameError,defaults,overlap,dropIntent,join,applyGroups,applyPoints,release,reverse,catalog,attach,pack,place,integrate,freeSpot,drop}
})()
if(typeof module!=='undefined')module.exports=MapTeams
