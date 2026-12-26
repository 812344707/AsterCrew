// The board uses only the worker snapshot. Empty or unconfirmed facts stay visible as such.
const BoardData=(()=>{
  const scopes={talk:'全部对话',chat:'Bot 对话',direct:'工作区对话',item:'待办',branch:'派工与分支',terminal:'终端'}
  const states={
    all:['全部','messages'],running:['运行中','activity'],attention:['等我确认','userCheck'],
    error:['异常','alert'],done:['已结束','check'],other:['其他状态','layers'],
    unknown:['待核实','help'],progress:['进行中','activity'],waiting:['等待中','clock'],
    planned:['计划中','clock'],snoozed:['已暂缓','clock']
  }
  const primary=['running','attention','error','done']
  const sequence=['attention','error','running','progress','waiting','planned','unknown','snoozed','done']
  const clean=s=>String(s??'').normalize('NFKC').trim().toLowerCase()
  const norm=s=>clean(s).replace(/[\s，。？！?、!：“”「」#]/gu,'')
  const unique=items=>[...new Set(items)]
  const rank=(a,b)=>sequence.indexOf(a.status)-sequence.indexOf(b.status)||b.seen-a.seen
  const blank=()=>({kind:'talk',state:'all',days:0,cross:false,onlyOpen:false,chart:'map',byBot:false,bot:'',project:'',tag:'',term:''})
  const unit=kind=>({talk:'对话',chat:'对话',direct:'对话',item:'待办',branch:'记录',terminal:'终端'})[kind]
  function age(s){
    if(s==null||!Number.isFinite(s))return '时间未知'
    if(s<1)return '刚刚'
    if(s<60)return Math.floor(s)+' 分钟前'
    if(s<1440)return Math.floor(s/60)+' 小时前'
    return Math.floor(s/1440)+' 天前'
  }
  const colors=['#5958cd','#158b78','#3677c9','#a25b84','#9a67c3','#258697','#ab6b3f','#546db3']
  const icons=['flask','bars','book','layers','code','pen','pie','books']
  const indexBy=list=>new Map(list.map(x=>[x.id,x]))
  function init(s,mask=false,groups=MapGroups){
    const projected=groups.build(s,{mode:'owners',mask:false,query:'',tag:'',status:'all'})
    function entities(list,bot){
      return list.map((x,i)=>({
        id:x.id,name:mask?(bot?'Bot ':'项目 ')+String(i+1).padStart(2,'0'):x.name,
        canBranch:!mask&&!bot&&!!x.canBranch,defaultBranch:mask?'':x.defaultBranch,
        color:colors[(i+(bot?2:0))%colors.length],icon:bot?icons[i%icons.length]:'folder',
        tags:mask?[]:(x.tags||[]),paused:!!x.paused,parent:x.parent||'',project:x.project||''
      }))
    }
    const projects=entities(s.projects,false),bots=entities(s.bots,true)
    projects.push({id:'none',name:'待归属',icon:'dotted',color:'#8995ab',tags:[]})
    bots.push({id:'direct',name:'工作区直属',icon:'layers',color:'#75869e',tags:[]})
    const bMap=indexBy(bots),pMap=indexBy(projects)
    const bot=id=>bMap.get(id),project=id=>pMap.get(id)
    const tags=[...new Map([...projects,...bots].flatMap(x=>x.tags).map(tag=>[clean(tag),tag])).values()]
    const bucket={talk:[],chat:[],direct:[],item:[],branch:[],terminal:[]}
    const children=new Map(),all=new Map(),itemKeys=new Set()
    const time=t=>t&&Number.isFinite(t)?Math.max(0,(s.at-t)/60000):null
    let pos=0,itemIndex=0
    function addItem(r,it,chat){
      const k=r.bot+':'+it.number
      if(itemKeys.has(k))return
      itemKeys.add(k)
      // Keep the selected item anchored to the same Bot and number as activity order changes.
      itemIndex++
      const id=chat?it.id:r.id
      const item={id,kind:'item',title:mask?'待办 '+itemIndex:it.title,bot:r.bot,project:r.project,
        source:chat?'关联对话':'原对话未定位',sourceId:chat?r.id:'',number:mask?'':it.number,
        action:chat?r.action:'',route:chat?r.id:'',status:it.status||'unknown',seen:it.seen||0,age:time(it.seen),parent:'',items:[]}
      bucket.item.push(item)
      all.set(id,item)
    }
    for(const raw of s.rows){
      const x=projected.all.get(raw.id)
      const row={id:x.id,kind:x.kind,
        running:x.running,unread:x.unread,
        bot:bot(x.bot)?x.bot:'direct',project:project(x.project)?x.project:'none',
        timer:s.schedules?.chats?.[x.id]||'',
        parent:x.parent||'',via:x.via||'',source:x.source||'',archived:!!x.archived,
        title:mask?(groups.kinds[x.kind]||'记录')+' '+(++pos):x.title,
        status:x.status in states?x.status:'unknown',items:mask?[]:x.itemInfo||[],seen:x.seen||0,age:time(x.seen),
        action:x.action||'',route:x.id,attention:mask?'':x.attention||'',manual:!!x.manual,
        workspace:mask?'':x.workspace||'',agent:mask?'':x.agent||''}
      if(x.kind==='item'){
        addItem(row,{number:x.items?.[0]??x.id,title:x.title,status:x.snoozed?'snoozed':x.status,seen:x.seen},false)
        continue
      }
      if(!x.archived&&(x.kind==='chat'||x.kind==='direct')){
        bucket.talk.push(row);bucket[x.kind].push(row)
        for(const it of x.itemInfo||[])addItem(row,it,true)
      }
      if(x.kind==='terminal'&&!x.archived)bucket.terminal.push(row)
      if(x.kind==='worker'||x.parent)bucket.branch.push(row)
      all.set(row.id,row)
    }
    for(const row of all.values()){
      if(!row.parent||!all.has(row.parent)){row.parent='';continue}
      if(!children.has(row.parent))children.set(row.parent,[])
      children.get(row.parent).push(row)
    }
    for(const items of Object.values(bucket))items.sort(rank)
    const coverage=new Map()
    for(const row of bucket.talk){
      if(row.bot==='direct'||row.project==='none')continue
      if(!coverage.has(row.bot))coverage.set(row.bot,new Set())
      coverage.get(row.bot).add(row.project)
    }
    const cross=new Set([...coverage.keys()].filter(id=>coverage.get(id).size>1))
    const hasTag=(r,tag)=>[...bot(r.bot).tags,...project(r.project).tags].some(t=>clean(t)===clean(tag))
    const terms=(r,term)=>[bot(r.bot).name,project(r.project).name,r.title,r.workspace,r.agent,r.attention,...r.items.map(i=>i.title),...bot(r.bot).tags,...project(r.project).tags].some(field=>norm(field).includes(norm(term)))
    function select(q){
      const scope=bucket[q.kind].filter(r=>
        (!q.project||q.project===r.project)&&(!q.bot||q.bot===r.bot)&&(!q.tag||hasTag(r,q.tag))&&
        (!q.cross||cross.has(r.bot)&&r.project!=='none')&&(!q.days||r.age!=null&&r.age>q.days*1440)&&
        (!q.onlyOpen||r.status!=='done')&&(!q.term||terms(r,q.term)))
      const counts={all:scope.length}
      for(const r of scope){
        counts[r.status]=(counts[r.status]||0)+1
        if(!primary.includes(r.status))counts.other=(counts.other||0)+1
      }
      const rows=scope.filter(r=>q.state==='all'||q.state===r.status||q.state==='other'&&!primary.includes(r.status))
      if(q.days)rows.sort((a,b)=>b.age-a.age)
      return {scope,counts,rows,ps:unique(rows.map(r=>r.project)).filter(x=>x!=='none'),bs:unique(rows.map(r=>r.bot)).filter(x=>x!=='direct')}
    }
    const label=q=>[
      q.kind!=='talk'&&scopes[q.kind],q.project&&(project(q.project)?.name||'项目不可用'),
      q.bot&&(bot(q.bot)?.name||'Bot 不可用'),q.tag&&'#'+q.tag,q.term&&'含「'+q.term+'」',
      q.cross&&'跨项目 Bot',q.days&&q.days+' 天未更新',q.onlyOpen&&!q.days&&'未结束',
      q.state!=='all'&&states[q.state][0],q.byBot&&q.chart==='bars'&&'Bot 分布'
    ].filter(Boolean).join(' · ')||'团队总览'
    return {s,mask,all,children,projects,bots,tags,bot,project,bucket,cross,coverage,select,label}
  }
  function buckets(rows,axis,limit){
    const keep=new Map()
    const other=axis==='bot'?'direct':'none'
    for(const row of rows){
      const id=row[axis]
      if(!keep.has(id))keep.set(id,{id,n:0,linked:0,urgent:0})
      const r=keep.get(id)
      r.n++
      if(row.project!=='none'&&row.bot!=='direct')r.linked++
      if(['attention','running','error'].includes(row.status))r.urgent++
    }
    const ranked=[...keep.values()].filter(x=>x.id!==other).sort((a,b)=>b.linked-a.linked||b.urgent-a.urgent||b.n-a.n)
    const result=keep.has(other)?[keep.get(other)]:[]
    if(keep.size<=limit)return [...ranked,...result]
    const show=limit-1-result.length, rest=ranked.slice(show)
    return [...ranked.slice(0,show),{id:'more',ids:rest.map(x=>x.id),n:rest.reduce((n,x)=>n+x.n,0)},...result]
  }
  function graph(rows,limitP=6,limitB=8){
    const ps=buckets(rows,'project',limitP),bs=buckets(rows,'bot',limitB)
    const links=new Map()
    const locate=(xs,id)=>xs.some(x=>x.id===id)?id:'more'
    for(const row of rows){
      const p=locate(ps,row.project),b=locate(bs,row.bot)
      const id=p+'-'+b
      if(!links.has(id))links.set(id,{p,b,n:0})
      links.get(id).n++
    }
    // Keep direct workspace traffic on one side of the graph and unresolved projects on the other.
    // Within the two short lists sort peers by the weighted center of their neighbours.
    const edges=[...links.values()]
    function reorder(nodes,peers,axis,opp){
      const index=new Map(peers.map((p,i)=>[p.id,i]))
      const cost=x=>{
        if(axis==='b'&&x.id==='direct')return -1
        if(axis==='p'&&x.id==='none')return peers.length+1
        const hits=edges.filter(l=>l[axis]===x.id)
        const weight=l=>l.n*(l.b==='direct'||l.p==='none'?1:2)
        return hits.reduce((n,l)=>n+weight(l)*index.get(l[opp]),0)/hits.reduce((n,l)=>n+weight(l),0)
      }
      const centers=new Map(nodes.map(x=>[x.id,cost(x)]))
      nodes.sort((a,b)=>centers.get(a.id)-centers.get(b.id))
    }
    for(let i=0;i<2;i++){reorder(bs,ps,'b','p');reorder(ps,bs,'p','b')}
    return {ps,bs,links:edges}
  }
  const nums=s=>{
    if(/^\d+$/.test(s))return Number(s)
    const digits='零一二三四五六七八九'
    const [t,u]=s.replaceAll('两','二').split('十')
    return u==null?digits.indexOf(t):(digits.indexOf(t)||1)*10+digits.indexOf(u)
  }
  function parse(raw,d){
    const q=blank()
    let t=norm(raw)
    if(!t||['总览','团队总览','首页','全部','所有','清除筛选','重置','看板'].includes(t))return {q}
    if(/发消息|发送给|审批通过|重启|停用|删除|转账|支付|发给|关闭|取消任务|帮我完成|改名|修改|打上标签|自动派工|新建|创建任务|写入|暂停任务|接管|清除数据/.test(t))return {error:'这里只能查询和查看，不能通过问题操作真实任务。'}
    const search=t.match(/^(?:搜索|搜一下|搜|找一下|关键词|包含|标题包含)(.+)$/)
    if(search){if(d.mask)return {error:'已隐去名称，请先显示名称再查找关键词。'};q.term=search[1].slice(0,60);return {q}}
    if(/未运行|没在工作|不在运行|未完成的已完成|没有运行|没在运行|不在运行|非运行|没有异常|无异常|未出错|模型用量|token|费用|成本|预算|预计|预测|效率|耗时|并发|并行|昨天|上周|上月|趋势|超时|摄像|分钟|小时|最近.+天|过去.+天|排除|除了|不包括|今天完成/.test(t))
      return {error:'当前只读取 Orca 的状态快照，无法回答用量、耗时、趋势或历史区间问题。'}
    const namedTag=String(raw).match(/#([^\s，,?？]+)/)?.[1]
    const byLength=(a,b)=>b.name.length-a.name.length
    if(namedTag||/标签/.test(t)){
      const tag=d.tags.slice().sort((a,b)=>b.length-a.length).find(tag=>namedTag?norm(namedTag).startsWith(norm(tag)):t.includes(norm(tag)))
      if(!tag)return {error:'没有匹配的本机标签。可以先在「团队地图」里给项目或 Bot 添加标签。'}
      q.tag=tag;t=t.replace(norm(tag),'').replace(/标签|标记为/g,'')
    }
    const overview=/按机器人|各机器人|每个机器人|每个bot|按bot|各bot|bot工作量|机器人工作量|机器人分布/.test(t)
    if(overview){q.chart='bars';q.byBot=true}
    if(/分布|工作量|按项目|状态统计|对比|占比|负载|进度|各项目/.test(t))q.chart='bars'
    if(/派工|分支|子会话|子任务/.test(t))q.kind='branch'
    else if(/终端|terminal/.test(t))q.kind='terminal'
    else if(/待办|事项|todo/.test(t))q.kind='item'
    else if(/工作区直属|工作区对话|直接会话/.test(t))q.kind='direct'
    else if(/bot对话|机器人对话|bot会话|机器人的对话|机器人发起/.test(t))q.kind='chat'
    q.cross=/跨项目|多个项目|两个项目|跨了项目|跨组|多项目|不止一个项目/.test(t)
    if(/(没有|未|没|无|待)(明确|指定|设置|关联|所属|分配|划分|确定)?(归属|归类|项目|分类)|未分配|没有所属项目/.test(t)){
      q.project='none'
      if(q.kind==='talk')q.kind='chat'
    }
    if(q.cross&&q.project==='none')return {error:'跨项目统计需要明确归属，请分别查看「跨项目 Bot」和「待归属」。'}
    if(q.kind==='talk'&&(q.cross||!q.byBot&&/(哪些|哪个|所有|全部|每个|哪个|有多少个?|运行中[的]?|异常[的]?)(bot|机器人)|^(bot|机器人)(在|运行|待|需要|有|等)/.test(t)))q.kind='chat'
    if(q.kind==='branch'||q.kind==='item')t=t.replace(/历史|已归档/g,'')
    const duration=t.match(/([0-9]+|[一二两三四五六七八九十]+)天/)
    if(duration){
      q.days=nums(duration[1])
      if(!(q.days>=1&&q.days<=365)||!/(未|没|停|无|超过|超出|没有|以上)/.test(t))return {error:'可查超过 1 至 365 天没有更新的记录，例如「3 天没有进展」。'}
      t=t.replace(duration[0],'').replace(/没有进展|未更新|没有更新|没更新|没进展|无进展|未推进|没有推进|没动过|没有动静|超过|超出|停滞|以上/g,'')
    }else if(/长期未更新|停滞|好久没|没进展|没有进展/.test(t))q.days=3
    if(/未结束|还没做完|没完成|未完成|没结束/.test(t)){
      q.onlyOpen=true;t=t.replace(/未结束|还没做完|没完成|未完成|没结束/g,'')
    }
    const matchEntity=(items,field)=>{
      const matches=items.filter(v=>!['none','direct'].includes(v.id)&&norm(v.name)&&t.includes(norm(v.name))&&(norm(v.name).length>1||norm(v.name)===t)).sort(byLength)
      if(!matches.length)return false
      const hit=matches[0]
      if(matches.filter(x=>norm(x.name)===norm(hit.name)).length>1)return 'ambiguous'
      q[field]=hit.id
      t=t.replace(norm(hit.name),'')
      return true
    }
    const p=matchEntity(d.projects,'project'), b=matchEntity(d.bots,'bot')
    if(p==='ambiguous'||b==='ambiguous')return {error:'存在重名项目或 Bot，请从筛选菜单中选择具体对象。'}
    if(!q.tag&&t){
      const tag=d.tags.slice().sort((a,b)=>b.length-a.length).find(tag=>norm(tag)&&t.includes(norm(tag))&&norm(tag).length>1)
      if(tag){q.tag=tag;t=t.replace(norm(tag),'')}
    }
    t=t.replace(/运行情况|运行状态|运行概览/g,'概览')
    const candidates=[
      ['attention',/等[待着]?[我你]|待确认|待[我你]|需要[你我]|需我|卡在我|我.{0,4}(?:处理|确认|回复|做什么|决定|拍板)|需要确认|待处理|待回复|等输入|阻塞/],
      ['running',/运行|正在[执行做工跑忙]|在[执跑做忙工]|忙什么|活跃|在干嘛|还在干/],
      ['error',/有问题|出问题|异常|失败|错误|报错|中断|故障|出错/],
      ['done',/已结束|已完成|做完|已完结|结束了|完成了/],
      ['unknown',/待核实|状态未知|不确定/],['progress',/进行中|推进中/],
      ['planned',/计划中|计划的|未开始/],['waiting',/等待中|等待外部/],['snoozed',/暂缓|稍后处理/]
    ].filter(([,pattern])=>pattern.test(t)).map(([k])=>k)
    if(candidates.length>1)return {error:'一次可以查询一种状态。要比较多个状态，请问「按项目看状态分布」。'}
    if(candidates.length)q.state=candidates[0]
    if(q.state==='done'&&q.onlyOpen)return {error:'请分别查询已结束和未结束的对话。'}
    if(q.days&&q.state!=='done')q.onlyOpen=true
    // Preserve unknown words as a visible text filter, never present unrelated global counts as the answer.
    let term=t.replace(/(?:比较|按项目|状态统计|哪些机器人|哪些bot|哪个机器人|哪几个机器人|哪几个bot|哪些项目|有多少个|有几个|有多少|全部对话|待我确认|等我确认|等着我|需我处理|需要我|需要你|待处理|待确认|待回复|我来处理|等我|在等我|等你|确认|等着|我今天|我现在|需要|处理|拍板|回复|决定|卡在我|阻塞|待核实|状态未知|不确定|正在运行|运行中|运行|正在执行|正在忙|正在工作|在做什么|正在做什么|在忙什么|在做|在跑|忙什么|在忙|在工作|执行中|进度|失败|异常|错误|报错|中断|有问题|出问题|故障|出错|已结束|已完成|已完结|完成了|做完|结束了|进行中|等待中|计划中|暂缓|计划的|未开始|等待外部|推进中|稍后处理|参与了|参与|跨项目|多个项目|两个项目|跨了项目|跨组|多项目|不止一个项目|尚未|没有|归属|归类|分类|指定|关联|分配|所属|待办|事项|派工|分支|子任务|子会话|工作区|直属|直接|会话|终端|terminal|todo|机器人|bot|agent|各个|当前|现在|今天|今日|所有|全部|最近|团队|项目|助手|对话|任务|情况|工作量|整体|工作|分布|负载|占比|状态|统计|地图|协作|从属|关系|有哪些|有哪些事|哪些事|哪些|哪个|哪几|谁|什么|简报|总览|概览|大屏|智能看板|看板|汇总|数量|对比|每个|ai|看看|查询|查看|我要|可以|列出|一下|帮我|帮忙|麻烦|展示|生成|显示|给我|怎样|如何|怎么样|多少|几个|运行中|进行|进展|记[录]|[请我还在的了下有把想看待各这是事着按没无未个中都要和与组吗吗呢吧嘛谁一条几点里])/gu,'')
    term=term.replace(/^[，,。？\s]+|[，,。？\s]+$/g,'')
    if(term&&(!q.project||term.length>1)&&!['不止','超过','没有进展','长时间','派出','跟进','发起'].includes(term)){
      if(term.length>60)return {error:'问题较长，可以试试项目名加一个状态，或使用「搜索 关键词」。'}
      q.term=term
    }
    if(q.term&&d.mask)return {error:'已隐藏名称。请先显示名称再按关键词查找。'}
    if(q.term&&!d.select({...blank(),kind:q.kind,term:q.term}).rows.length)
      return {error:'未找到对应名称或关键词。可以用上方快捷问题，或从项目和 Bot 菜单选择。'}
    return {q}
  }
  return {scopes,states,primary,sequence,blank,init,parse,age,unit,graph,norm,clean,unique}
})()
if(typeof module!=='undefined')module.exports=BoardData
