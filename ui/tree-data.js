// The ordinary hierarchy counts each conversation once. Explicit group cards are added after aggregation.
const ProjectTree=(()=>{
  const code=n=>String.fromCharCode(65+n%26)
  function alias(i){return (i>=26?alias(Math.floor(i/26)-1):'')+code(i%26)}
  const timerOrder={active:3,paused:2,history:1}
  const safeParent=(node,candidate,byId)=>{
    if(!candidate||node===candidate)return false
    const seen=new Set([node.id])
    for(let p=candidate;p;p=byId.get(p.parent)){
      if(seen.has(p.id))return false
      seen.add(p.id)
    }
    return true
  }
  function build(d,span=7,personal=true,{bots=false}={}){
    const s=d.s, f=s.frequency
    const ok=!!(f?.ok && f.days?.length===30)
    const dates=ok?f.days.slice(-span):[]
    const nodes=new Map(),spaces=s.workspaces||[]
    const make=(id,kind,label,parent,extra={})=>{
      const n={id,kind,label,parent,children:[],entries:[],ownEntries:[],tags:[],timer:'',running:false,...extra}
      nodes.set(id,n)
      return n
    }
    const root=make('all','root','','')
    for(const p of d.projects){
      const unassigned=p.id==='none'
      make(p.id,unassigned?'pending':'project',p.name,root.id,
        {source:p.id,canBranch:!!p.canBranch,defaultBranch:p.defaultBranch,tags:p.tags,icon:unassigned?'dotted':'folder',color:p.color})
    }
    // Keep display-only project hierarchy, including projects without any recent traffic.
    function parent(node,next){
      if(safeParent(node,next,nodes))node.parent=next.id
    }
    for(const p of d.projects){
      const ancestor=nodes.get(p.parent)
      if(p.id!=='none'&&ancestor?.kind==='project')parent(nodes.get(p.id),ancestor)
    }
    const owners=new Map(),unread=new Set(s.desk?.unread||[])
    if(bots)for(const b of d.bots||[]){
      if(b.id==='direct'||nodes.has(b.id))continue
      make(b.id,'bot',b.name,root.id,{source:b.id,tags:b.tags,icon:'robot',color:b.color,
        paused:b.paused,unread:unread.has(b.id)})
    }
    for(const [i,w] of spaces.entries()){
      const scope=nodes.get(w.project)?.kind==='project'?w.project:'none'
      const n=make(w.id,'space',d.mask?'工作区 '+String(i+1).padStart(2,'0'):w.title,scope,
        {scope,color:nodes.get(scope).color,icon:'space',action:w.action,status:w.status,
          canBranch:!d.mask&&!!w.canBranch,branch:d.mask?'':w.branch,
          running:w.status==='running',unread:unread.has(w.id),
          workspaceId:!d.mask&&w.action==='workspace'?w.id:''})
      for(const k of w.members||[])owners.set(k,owners.has(k)?null:n)
    }
    for(const w of spaces){
      const a=nodes.get(w.id),b=nodes.get(w.parent)
      if(b?.kind==='space'&&b.scope===a.scope)parent(a,b)
    }
    for(const r of d.bucket.talk){
      const w=r.kind==='chat'?nodes.get(r.bot):owners.get(r.id)
      if(!w||(r.kind==='chat'?w.kind!=='bot':r.kind!=='direct'||w.scope!==r.project))continue
      const record=ok?f.chats?.[r.id]:null
      const days=Array(span).fill(0)
      for(const point of record?.daily||[]){
        const j=point[0]-30+span
        if(j>=0&&j<span)days[j]+=point[personal?1:2]
      }
      const total=days.reduce((sum,val)=>sum+val,0)
      w.ownEntries.push({
        id:r.id,label:r.title,row:r,owner:w.id,
        days,ownDays:days.slice(),total,
        covered:record?1:0,undated:record?.undated||0,known:ok&&!!record
      })
      if(r.running||r.status==='running')w.running=true
      if((timerOrder[r.timer]||0)>(timerOrder[w.timer]||0))w.timer=r.timer
    }
    for(const n of nodes.values())if(n.parent)nodes.get(n.parent).children.push(n)
    const amount=n=>n.known?n.total:-1
    const compare=(x,y)=>amount(y)-amount(x)||(y.entries?.length||0)-(x.entries?.length||0)||
       x.label.localeCompare(y.label,'zh-CN',{numeric:true})
    const rank=n=>n.kind==='pending'?2:n.kind==='project'?0:1
    function aggregate(n){
      n.days=Array(span).fill(0)
      n.covered=n.undated=0
      n.entries=n.ownEntries.slice()
      for(const e of n.ownEntries){
        n.covered+=e.covered
        n.undated+=e.undated
        for(let k=0;k<span;k++)n.days[k]+=e.ownDays[k]
      }
      if(n.children.length){
        for(const child of n.children){
          aggregate(child)
          n.covered+=child.covered
          n.undated+=child.undated
          for(let k=0;k<span;k++)n.days[k]+=child.days[k]
          n.entries.push(...child.entries)
        }
        n.children.sort((a,b)=>rank(a)-rank(b)||compare(a,b))
      }
      n.entries.sort(compare)
      n.total=n.days.reduce((sum,val)=>sum+val,0)
      n.active=n.entries.filter(x=>x.ownDays.some(v=>v>0)).length
      n.known=ok&&(n.entries.length===0||n.covered>0)
      n.partial=n.covered<n.entries.length
    }
    aggregate(root)
    const pending=nodes.get('none')
    if(!pending.children.length)root.children=root.children.filter(n=>n!==pending)
    function path(n){
      const line=[]
      for(let next=n;next&&next!==root;next=nodes.get(next.parent))line.unshift(next)
      return line
    }
    if(d.mask){
      // Alphabetical placeholders cannot be mistaken for frequency labels.
      for(const kind of ['project','space','bot']){
        const names={project:'项目',space:'工作区',bot:'Bot'}
        const group=[...nodes.values()].filter(n=>n.kind===kind)
        const keys=[...new Set(group.map(n=>n.source||n.id))].sort()
        const labels=new Map(keys.map((id,i)=>[id,names[kind]+' '+alias(i)]))
        for(const n of group)n.label=labels.get(n.source||n.id)
      }
    }
    function top(n,index=-1){
      const count=x=>index<0?x.ownDays.reduce((sum,v)=>sum+v,0):x.ownDays[index]
      return n.entries.filter(x=>x.known&&count(x)>0)
        .sort((a,b)=>count(b)-count(a)||b.row.seen-a.row.seen)
    }
    const projects=[...nodes.values()].filter(x=>x.kind==='project')
    return {nodes,root,pending,projects,mask:!!d.mask,matcher:query=>matcher(nodes,query),bots:root.children.filter(n=>n.kind==='bot'),ok,dates,path,top,span,personal,spaceCount:spaces.length,
      projectParents:projects.filter(n=>n.parent!=='all').length,
      spaceParents:spaces.filter(w=>nodes.get(nodes.get(w.id).parent)?.kind==='space').length}
  }
  // Strength is deliberately computed from the full tree, never from the viewport
  // or the search results. A branch keeps its width when you open or focus it.
  function weight(n,high){
    if(!n.known)return {type:'unknown',stroke:1.65}
    if(!n.total)return {type:'silent',stroke:1.25}
    const ratio=Math.min(1,n.total/Math.max(1,high))
    return {type:'active',stroke:1.05+9*Math.sqrt(ratio)}
  }
  const colors=['#5c61d9','#139887','#bb68a2','#3a8bd4','#cd8038','#8f67cb','#168fa6','#5f83bd','#539663','#d47168','#9b66c6','#658b46']
  const norm=t=>t.normalize('NFKC').toLowerCase().trim()
  // Keep the verified Git ref as a separate line only for a distinct display name.
  const branchLabel=n=>n.kind==='space'&&n.branch&&n.branch!==n.label?n.branch:''
  // A picked #tag matches an entire label, even when it contains spaces.
  // Keep normal substring matching for free text and partially typed queries.
  function matcher(nodes,query){
    const text=norm(query).replace(/\s+/gu,' ')
    if(!text)return null
    const exact=n=>n.tags.some(t=>norm('#'+t)===text)
    if(text.startsWith('#')&&[...nodes.values()].some(exact))return exact
    const words=text.split(' ')
    return n=>{
      const hay=norm([n.label,n.teamName,n.context,branchLabel(n),...n.tags,...n.tags.map(t=>'#'+t)].join(' '))
      return words.every(k=>hay.includes(k))
    }
  }
  function find(tree,query){
    const match=matcher(tree.nodes,query)
    const include=new Set(),matches=new Set()
    if(match)for(const n of tree.nodes.values()){
      if(n===tree.root||!match(n))continue
      matches.add(n.id)
      for(const ancestor of tree.path(n))include.add(ancestor.id)
    }
    return {include,matches,filter:!!match}
  }
  function layout(tree,opts={}){
    const {focus='all', query='', active=false, open=new Set(), shut=new Set(), level='auto', width=1280, order=new Map(), palette=new Map(),scope='all',timed=false,positions={},sizes}=opts
    const {include,matches,filter}=find(tree,query)
    const inScope=n=>scope==='bots'?n.kind==='bot':scope==='projects'?n.kind!=='bot':true
    const target=tree.nodes.get(focus)
    const origin=filter||!target||!inScope(target)?tree.root:target
    const narrow=width<675,compact=width<1160,shallow=width<860
    const high=Math.max(1,...tree.root.children.map(n=>n.total))
    const wires=[],boxes=[],visible=new Map()
    // Flatten only the display tree. Children outside the folded group keep
    // their own cards, paths and counts, with no fictitious parent wire.
    const folded=new Set(tree.mask?[]:(opts.groups||[]).filter(g=>g.collapsed).flatMap(g=>g.members))
    // Restore paths to manually positioned and linked descendants unless explicitly folded.
    const placedParents=new Set()
    if(level==='auto')for(const id of [...Object.keys(positions),...(opts.linked||[])]){
      const node=tree.nodes.get(id)
      if(node&&inScope(node))for(const p of tree.path(node).slice(0,-1))placedParents.add(p.id)
    }
    const hasTimer=n=>n.timer==='active'||n.timer==='paused'
    const eligible=n=>!opts.hiddenBots?.has(n.id)&&inScope(n)&&(!timed||hasTimer(n)||n.entries.some(e=>hasTimer(e.row)))&&(!active||n.total>0||n.partial)&&(!filter||include.has(n.id))
    // The status buttons are transient. They disclose matching paths in just
    // this project and never alter the saved hierarchy or workspace flags.
    const grouped=new Set((opts.groups||[]).flatMap(g=>g.members))
    const hidden=new Set(),disclose=new Set()
    const peek=opts.peek,project=tree.nodes.get(peek?.id)
    const signal=n=>n.kind==='space'&&!grouped.has(n.id)
    if(project?.kind==='project'&&['running','unread'].includes(peek.kind)&&eligible(project)){
      function select(n){
        let hit=signal(n)&&n[peek.kind]
        for(const child of n.children)if(eligible(child)){
          if(select(child))hit=true
          else hidden.add(child.id)
        }
        if(hit)disclose.add(n.id)
        return hit
      }
      if(!select(project))hidden.clear()
    }
    const allowed=n=>!hidden.has(n.id)&&eligible(n)
    function descendantCounts(kids){
      let running=0,unread=0
      function visit(n){
        if(signal(n)){
          if(n.running)running++
          if(n.unread)unread++
        }
        for(const child of n.children)if(eligible(child))visit(child)
      }
      kids.forEach(visit)
      if(running||unread)return {running,unread}
    }
    const dense=!narrow&&origin===tree.root&&origin.children.filter(allowed).length>=15
    function children(n){
      // Keep a stable layout while counts change, including when the time range switches.
      if(!order.has(n.id))order.set(n.id,new Map())
      const slots=order.get(n.id)
      for(const c of n.children)if(!slots.has(c.id))slots.set(c.id,slots.size)
      return n.children.filter(allowed).sort((a,b)=>slots.get(a.id)-slots.get(b.id))
    }
    function hue(n,base){
      if(n.kind==='bot')return n.color
      if(n.kind==='pending')return '#8492aa'
      if(n.kind!=='project')return base
      if(!palette.has(n.id))palette.set(n.id,colors[palette.size%colors.length])
      return palette.get(n.id)
    }
    for(const p of tree.projects.slice().sort((a,b)=>a.id.localeCompare(b.id)))hue(p)
    const auto=n=>{
      if(level==='all')return true
      if(level==='projects')return n.children.some(c=>c.kind==='project')
      return false
    }
    function measure(n,depth,base){
      const tint=hue(n,base)
      const kids=children(n)
      const main=n.kind==='project'||n.kind==='pending'
      const hub=n===origin
      const minW=n===tree.root?0:
        narrow?166:main?(compact?168:196):compact?158:188
      const minH=n===tree.root?0:narrow?51:dense?(main?50:n.kind==='bot'?38:42):main?62:48
      const size=sizes?.get(n.id)
      const width=Number.isFinite(size?.w)?Math.max(minW,size.w):minW
      const height=Number.isFinite(size?.h)?Math.max(minH,size.h):minH
      let expanded=hub||disclose.has(n.id)||open.has(n.id)||!shut.has(n.id)&&(filter||timed||placedParents.has(n.id)||auto(n))
      if(!expanded&&!shut.has(n.id)&&level==='auto'&&!narrow){
        if(origin===tree.root)expanded=!shallow&&depth===1&&n.kind==='project'&&kids.length<=(dense?1:3)
        else expanded=depth===1&&kids.length<=5&&origin.children.length<=7
        if(n.kind==='project'&&kids.some(k=>k.kind==='project'))expanded=true
      }
      let shown=expanded?kids:[]
      if(!hub&&!filter&&!timed&&!disclose.has(n.id)&&!placedParents.has(n.id)&&!open.has(n.id)&&!shut.has(n.id)&&
        (level==='projects'||(main&&level==='auto'&&(kids.length>3||depth>1||narrow)))&&origin===tree.root)
        shown=shown.filter(c=>c.kind==='project')
      const below=shown.flatMap(k=>{
        const child=measure(k,depth+1,tint)
        return folded.has(k.id)?child.below:[child]
      })
      const gap=depth===0?(dense?12:18):10
      const span=Math.max(height,below.reduce((sum,c)=>sum+c.span,0)+Math.max(0,below.length-1)*gap)
      const summary=n.kind==='project'&&shown.length<kids.length?
        descendantCounts(kids.filter(child=>!shown.includes(child))):undefined
      return {n,tint,depth,w:width,h:height,below,gap,span,summary,
        peek:n===project&&disclose.has(n.id)?peek.kind:null,canOpen:!!kids.length,hasChildren:!!n.children.length,
        expanded:!!kids.length&&shown.length===kids.length,match:matches.has(n.id)}
    }
    const base=tree.path(origin).find(x=>x.kind==='project')
    const hub=measure(origin,0,base?hue(base):origin.kind==='pending'?'#8492aa':'#5a60d6')
    // The implicit root is for aggregation only. It has no card, wire or saved position.
    const forest=origin===tree.root
    const gutter=narrow?0:compact?18:26,forkGap=compact?53:85
    // In the sidebar use the available height instead of sending each
    // generation a full card-width to the right.
    const vertical=narrow&&opts.height>0&&(!forest||hub.below.some(b=>b.below.length))
    let cursor=forest?0:hub.h+16
    function place(box,x,y,side,from){
      box.x=x;box.y=y;box.side=side
      boxes.push(box);visible.set(box.n.id,box)
      if(from?.n===tree.root){
        box.frequency=weight(box.n,high)
      }else if(from&&from.n.id===box.n.parent){
        let d
        if(vertical){
          const start=from.x-from.w/2,end=x-box.w/2
          const bend=end>start?start+4:start-9
          const stem=end>start?`M ${bend} ${from.y+from.h/2-4}`:`M ${start} ${from.y} H ${bend}`
          d=`${stem} V ${y-6} Q ${bend} ${y} ${bend+6} ${y} H ${end}`
        }else{
          const start=from.x+side*from.w/2,end=x-side*box.w/2,dx=(end-start)*.51
          d=`M ${start} ${from.y} C ${start+dx} ${from.y}, ${end-dx} ${y}, ${end} ${y}`
        }
        wires.push({from:from.n.id,to:box.n.id,tint:box.tint,...weight(box.n,high),d})
      }
      if(from)stack(box.below,box,side)
    }
    function stack(nodes,parent,side){
      if(vertical){
        for(const child of nodes){
          const indent=14*Math.min(3,child.depth-(forest?1:0))
          const y=cursor+child.h/2
          cursor+=child.h+16
          place(child,indent+child.w/2,y,1,parent)
        }
        return
      }
      const spacing=parent.gap
      const span=nodes.reduce((v,b)=>v+b.span,0)+Math.max(0,nodes.length-1)*spacing
      let y=parent.y-span/2
      const gap=parent.n===tree.root?gutter:narrow?51:parent===hub?(compact?91:141):forkGap
      for(const child of nodes){
        const x=parent.x+side*(parent.w/2+gap+child.w/2)
        place(child,x,y+child.span/2,side,parent)
        y+=child.span+spacing
      }
    }
    function botPairs(nodes,side){
      // Names wrap independently. Reserve the widest inner card for both
      // columns and advance each pair by the taller card's measured height.
      const heights=[]
      let innerWidth=0
      for(let i=0;i<nodes.length;i+=2){
        innerWidth=Math.max(innerWidth,nodes[i].w)
        heights.push(Math.max(nodes[i].h,nodes[i+1]?.h||0))
      }
      let top=-(heights.reduce((sum,h)=>sum+h,0)+Math.max(0,heights.length-1)*18)/2
      for(const [i,b] of nodes.entries()){
        const h=heights[Math.floor(i/2)]
        const x=side*(gutter+b.w/2+(i%2)*(innerWidth+24))
        place(b,x,top+h/2,side,hub)
        if(i%2)top+=h+18
      }
    }
    if(forest){hub.x=0;hub.y=0}
    else place(hub,vertical?hub.w/2:0,vertical?hub.h/2:0,0,null)
    const left=[],right=[]
    // A centered two-sided mind map. Match sibling slots across refreshes and collapses.
    // Account for the default workspace forks, not the currently expanded state.
    // Otherwise opening a branch could send unrelated projects to the other side.
    const estimate=b=>b.n.kind==='project'&&b.n.children.length<=3?Math.max(62,b.n.children.length*58-10):62
    const push=(lane,b)=>lane.length%2?lane.push(b):lane.unshift(b)
    let diff=0
    for(let i=0;i<hub.below.length;i+=2){
      const a=hub.below[i],b=hub.below[i+1]
      const size=estimate(a)-(b?estimate(b):0)
      const swap=diff*size>0
      push(swap?right:left,a)
      if(b)push(swap?left:right,b)
      diff+=swap?-size:size
    }
    const projects=hub.below.filter(b=>b.n.kind!=='bot')
    const bots=hub.below.filter(b=>b.n.kind==='bot')
    const paired=opts.pairBots??(bots.length>=28)
    const laneSizes=[projects,bots].map(lane=>lane.reduce((sum,b)=>sum+estimate(b),0))
    if(narrow||opts.single)stack(hub.below,hub,1)
    else if(dense&&bots.length>=14&&projects.length&&bots.length>projects.length*1.24){
      stack(projects,hub,-1);botPairs(bots,1)
    }else if(!projects.length&&paired){
      botPairs(left,-1);botPairs(right,1)
    }else if(Math.min(...laneSizes)>0&&Math.max(...laneSizes)<=2.1*Math.min(...laneSizes)){
      stack(projects,hub,-1);stack(bots,hub,1)
    }else{stack(left,hub,-1);stack(right,hub,1)}
    // Set a wrapping width from the longest visible path. Reserve the
    // space between generations before allocating room to each name.
    const columns=Math.max(1,...boxes.map(b=>b.depth+(forest?0:1)))
    const available=(width-60)/.68-(columns-1)*forkGap
    const nameWidth=narrow?Math.max(176,Math.min(width-74,270)):
      Math.max(196,Math.min(width<980?270:320,Math.floor(available/columns)))
    const plan={boxes,wires,visible,hub,high,filter,dense,vertical,nameWidth,empty:!boxes.length}
    // Measure automatic layout independently of pins so the first drag
    // doesn't flip the remaining projects back to opposite sides.
    if(opts.single||opts.pairBots!=null)return reflow(plan)
    const fit=p=>Math.min((width-60)/p.width,(opts.height-110)/p.height)
    // A pair of wide names may need two columns on a laptop, while a tall
    // stack can use four on a broad display. Compare the actual text sizes.
    if(!narrow&&forest&&!projects.length&&bots.length>=12&&opts.height>110&&sizes?.size){
      reflow(plan)
      const other=layout(tree,{...opts,pairBots:!paired})
      if(fit(other)>fit(plan))return position(other,positions)
    }
    if(!narrow&&forest&&opts.height>0&&sizes?.size&&
      projects.some(b=>b.below.length)&&boxes.some(b=>b.side<0)&&boxes.some(b=>b.side>0)){
      reflow(plan)
      if(plan.width*.68>width-60){
        const single=layout(tree,{...opts,single:true})
        if(fit(single)>fit(plan))return position(single,positions)
      }
    }
    return position(plan,positions)
  }
  function position(plan,positions){
    for(const b of plan.boxes){
      const pair=positions[b.n.id]
      if(Array.isArray(pair)&&pair.length===2&&pair.every(Number.isFinite)){
        b.x=pair[0];b.y=pair[1];b.moved=true
      }
    }
    return reflow(separate(plan))
  }
  // Give custom positions priority when an automatic row lands in their space.
  // User-placed cards can still be deliberately stacked on top of one another.
  function separate(plan,frames=[]){
    const placed=plan.boxes.filter(b=>b.moved&&!b.team).concat(frames)
    if(!placed.length)return plan
    for(const b of plan.boxes){
      if(b.moved)continue
      const rows=placed.filter(a=>Math.abs(a.x-b.x)<(a.w+b.w)/2+18)
      const gap=a=>(a.h+b.h)/2+10
      if(rows.some(a=>Math.abs(a.y-b.y)<gap(a))){
        let up=b.y,down=b.y
        rows.sort((a,b)=>(a.y-gap(a))-(b.y-gap(b)))
        for(const a of rows)if(Math.abs(down-a.y)<gap(a))down=a.y+gap(a)
        rows.sort((a,b)=>(b.y+gap(b))-(a.y+gap(a)))
        for(const a of rows)if(Math.abs(up-a.y)<gap(a))up=a.y-gap(a)
        b.y=b.y-up<down-b.y?up:down
        b.shifted=true
      }
      placed.push(b)
    }
    return plan
  }
  // Reconnect at the facing edges, even after crossing the root or changing sides.
  function curve(a,b){
    const dx=b.x-a.x,dy=b.y-a.y
    if(Math.abs(dx)>=(a.w+b.w)/2||Math.abs(dy)<(a.h+b.h)/2){
      const side=dx>=0?1:-1,x=a.x+side*a.w/2,X=b.x-side*b.w/2,m=(x+X)/2
      return `M ${x} ${a.y} C ${m} ${a.y}, ${m} ${b.y}, ${X} ${b.y}`
    }
    const side=dy>=0?1:-1,y=a.y+side*a.h/2,Y=b.y-side*b.h/2,m=(y+Y)/2
    return `M ${a.x} ${y} C ${a.x} ${m}, ${b.x} ${m}, ${b.x} ${Y}`
  }
  function reflow(plan){
    const {boxes,wires,visible}=plan
    if(!boxes.length&&!plan.teams?.length)return Object.assign(plan,{minX:0,minY:0,width:1,height:1})
    for(const wire of wires){
      const a=visible.get(wire.from),b=visible.get(wire.to)
      if(a.moved||b.moved||a.shifted||b.shifted)wire.d=curve(a,b)
    }
    const teams=plan.teams||[]
    const maxX=Math.max(...boxes.map(b=>b.x+b.w/2),...teams.map(g=>g.x+g.w)),minX=Math.min(...boxes.map(b=>b.x-b.w/2),...teams.map(g=>g.x))
    const maxY=Math.max(...boxes.map(b=>b.y+b.h/2),...teams.map(g=>g.y+g.h)),minY=Math.min(...boxes.map(b=>b.y-b.h/2),...teams.map(g=>g.y))
    if(plan.hub.n.kind==='root'){
      plan.hub.x=(minX+maxX)/2
      plan.hub.y=(minY+maxY)/2
    }
    return Object.assign(plan,{minX,minY,width:maxX-minX,height:maxY-minY})
  }
  return {build,weight,find,layout,colors,reflow,curve,branchLabel,separate}
})()
if(typeof module!=='undefined')module.exports=ProjectTree
