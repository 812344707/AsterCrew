// Desk has two projections of the same bookmarks. Only hierarchy expands paths.
const OverviewData=(()=>{
  const pinned=n=>n.timer==='active'||n.timer==='paused'||n.row?.timer==='active'||n.row?.timer==='paused'
  function ordered(tree,ids=[]){
    const byId=new Map(tree.root.children.filter(n=>n.kind==='project').map(n=>[n.id,n]))
    const result=[]
    for(const id of ids)if(byId.has(id)){result.push(byId.get(id));byId.delete(id)}
    result.push(...byId.values())
    if(tree.pending.children.length)result.push(tree.pending)
    return result
  }
  function move(ids,id,index){
    const from=ids.indexOf(id)
    if(from<0||!Number.isInteger(index)||index<0||index>=ids.length||index===from)return ids
    const next=ids.slice()
    next.splice(from,1);next.splice(index,0,id)
    return next
  }
  function curve(a,b){
    const l=a.x+a.width,r=b.x
    const cx=(r-l)*.49
    return `M ${l} ${a.y} C ${l+cx} ${a.y}, ${r-cx} ${b.y}, ${r} ${b.y}`
  }
  // Preserve the real edges. Ancestors are context, not invitations to add their other children.
  function selection(tree,ids,descend=true){
    const visible=new Set(),expanded=new Set()
    function below(n){
      if(expanded.has(n.id))return
      expanded.add(n.id);visible.add(n.id)
      for(const c of n.children)below(c)
    }
    for(const id of ids){
      const n=tree.nodes.get(id)
      if(!n||n===tree.root)continue
      if(descend)below(n)
      for(const a of tree.path(n))visible.add(a.id)
    }
    return visible
  }
  const projectName=(tree,n)=>!tree.mask&&n.kind==='space'?tree.nodes.get(n.scope)?.label||'':''
  function bookmarkMatch(tree,query){
    const match=tree.matcher(query)
    return match&&((n)=>match(n.kind==='space'?{...n,context:projectName(tree,n)}:n))
  }
  // Calculate collisions before filtering: narrowing the search must never
  // remove the project name that distinguishes the chosen workspace.
  function duplicateLabels(tree,ids){
    const labels=new Map(),buckets=new Map()
    if(tree.mask)return labels
    for(const id of new Set(ids)){
      const n=tree.nodes.get(id)
      if(n?.kind!=='space')continue
      const name=n.label.normalize('NFKC').toLowerCase().trim()
      if(!buckets.has(name))buckets.set(name,[])
      buckets.get(name).push(n)
    }
    for(const group of buckets.values())if(group.length>1){
      const projects=group.map(n=>projectName(tree,n))
      for(const [i,n] of group.entries()){
        const project=projects[i]
        const same=projects.indexOf(project)!==projects.lastIndexOf(project)
        const extra=same&&(n.branch&&n.branch!==n.label?n.branch:tree.nodes.get(n.parent)?.label)
        labels.set(n.id,extra&&extra!==project?project+' · '+extra:project)
      }
    }
    return labels
  }
  function inheritedUnread(tree,ids){
    const pinned=new Set(ids)
    let count=0
    for(const n of tree.nodes.values()){
      if(n.kind==='space'&&n.unread&&!pinned.has(n.id)&&tree.path(n).some(p=>pinned.has(p.id)))count++
    }
    return count
  }
  function marked(tree,ids=[],query='',status='all'){
    const match=bookmarkMatch(tree,query)
    return [...new Set(ids)].map(id=>tree.nodes.get(id)).filter(n=>{
      if(!n||!['space','bot'].includes(n.kind))return false
      if(status==='unread'&&!n.unread||status==='running'&&!n.running)return false
      return !match||match(n)
    })
  }
  // Count owners once, not conversations or context-only ancestors. A row
  // with both signals is relevant to both filters.
  function statusCounts(tree,ids,compact,query,api){
    const picked=new Set(ids)
    const {matches,filter}=compact?{}:api.find(tree,query)
    const match=compact&&bookmarkMatch(tree,query)
    const totals={running:0,unread:0}
    for(const n of tree.nodes.values()){
      if((n.kind!=='space'&&n.kind!=='bot')||(!n.running&&!n.unread))continue
      const path=compact?[n]:tree.path(n)
      if(!path.some(a=>picked.has(a.id)))continue
      if(match&&!match(n))continue
      if(filter&&!path.some(a=>matches.has(a.id)))continue
      if(n.running)totals.running++
      if(n.unread)totals.unread++
    }
    return totals
  }
  function layout(tree,api,opts={}){
    const {width=1400,height=680,query='',timed=false,full=false,ids=[],expanded=new Set(),folded=new Set(),scope=null}=opts
    const {filter,matches}=api.find(tree,query)
    const filtered=filter||timed||!!scope
    const roots=ordered(tree,ids)
    const colors=new Map(tree.projects.slice().sort((a,b)=>a.id.localeCompare(b.id))
      .map((p,i)=>[p.id,api.colors[i%api.colors.length]]))
    const eligible=new Map()
    // Search within an owner includes that owner's descendants, and matching a leaf
    // keeps its full path. A time filter always uses the unfiltered weights.
    function scan(n,inside=false){
      if(scope&&!scope.has(n.id))return false
      const hit=inside||!filter||matches.has(n.id)
      const kids=n.children.filter(c=>scan(c,hit))
      if(!kids.length&&(!hit||timed&&!pinned(n)))return false
      eligible.set(n.id,kids)
      return true
    }
    const activeRoots=roots.filter(r=>scan(r))
    const high=Math.max(1,...roots.map(n=>n.total))
    const compact=new Set()
    const options=[]
    const hasTimer=n=>pinned(n)||n.entries.some(pinned)
    const priority=(a,b)=>b.total-a.total||Number(hasTimer(b))-Number(hasTimer(a))||b.entries.length-a.entries.length
    const lead=n=>{
      compact.add(n.id)
      const kids=eligible.get(n.id)
      if(!kids.length)return
      const [first,...rest]=kids.slice().sort(priority)
      options.push(...rest)
      lead(first)
    }
    // Show one active path from every project first. Spend spare rows on additional
    // forks, prioritizing fixed timers. Large projects cannot crowd out the others.
    if(!filtered&&!full){
      for(const r of activeRoots)lead(r)
      let slots=Math.min(24,Math.floor((height-12)/45))-activeRoots.length
      while(options.length&&slots-->0){
        options.sort((a,b)=>Number(hasTimer(b))-Number(hasTimer(a))||priority(a,b))
        lead(options.shift())
      }
    }
    let rows=0,depth=0
    const boxes=[],edges=[],columns=[],byId=new Map(),bands=[]
    function place(n,parent,level,tint,wide){
      const kids=eligible.get(n.id)
      const all=wide||expanded.has(n.id)
      const shown=folded.has(n.id)?[]:all?kids:kids.filter(c=>compact.has(c.id))
      const b={n,level,parent,tint:colors.get(n.id)||tint,start:rows,children:[],
        canFold:kids.length>0,more:shown.length<kids.length,matched:matches.has(n.id)}
      if(!columns[level])columns[level]=[]
      boxes.push(b);columns[level].push(b);byId.set(n.id,b)
      if(parent){
        const e={a:parent,b,tint:b.tint,...api.weight(n,high)}
        edges.push(e);b.edge=e
      }
      if(!shown.length)rows++
      else for(const k of shown)b.children.push(place(k,b,level+1,b.tint,all))
      b.end=rows
      b.limited=b.more||b.children.some(k=>k.limited)
      depth=Math.max(depth,level+1)
      return b
    }
    for(const n of activeRoots)bands.push(place(n,null,0,'#8291aa',full||filtered))
    const padding=width<580?12:width<980?16:24
    const gap=width<580?37:width<980?48:depth>=6?52:width>1350?82:60
    const minimum=width<480?146:width<800?166:width<1250?181:196
    const maximum=width>1200?316:275
    const cardWidth=Math.max(minimum,Math.min(maximum,Math.floor((width-padding*2-gap*(depth-1))/Math.max(depth,1))))
    const withStatus=boxes.some(b=>opts.showStatus?.(b.n))
    const step=withStatus?64:Math.max(45,Math.min(61,Math.floor((height-12)/Math.max(1,rows))))
    const padY=Math.max(6,Math.min(16,Math.floor((height-rows*step)/2)))
    const cardHeight=withStatus?56:Math.min(46,step-8)
    for(const b of boxes){
      b.x=padding+b.level*(cardWidth+gap)
      b.width=cardWidth
      b.low=(b.start+.5)*step+padY
      b.high=(b.end-.5)*step+padY
      b.y=(b.low+b.high)/2
    }
    return {roots,bands,boxes,edges,columns,byId,step,cardHeight,cardWidth,padding,padY,gap,depth,
      high,filter,filtered,rows,totalHeight:rows*step+padY*2,
      totalWidth:Math.max(width,padding*2+depth*cardWidth+Math.max(0,depth-1)*gap)}
  }
  // Keep parents in view within their own row band while a large branch scrolls.
  function position(box,scrollY,h,step){
    if(box.low===box.high)return box.low
    const a=Math.max(box.low,scrollY+step/2),b=Math.min(box.high,scrollY+h-step/2)
    return Math.max(box.low,Math.min(box.high,(a+b)/2))
  }
  return {ordered,move,layout,curve,position,pinned,selection,marked,statusCounts,duplicateLabels,inheritedUnread,bookmarkMatch}
})()
if(typeof module!=='undefined')module.exports=OverviewData
