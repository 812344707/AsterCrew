// Shared projection for the wide graph and the compact sidebar.
const MapGroups = (() => {
  const names={attention:'等我确认',error:'异常',running:'运行中',waiting:'等待中',progress:'进行中',planned:'计划中',unknown:'待核实',done:'已结束',empty:'暂无会话'}
  const kinds={chat:'Bot 对话',item:'待办',direct:'工作区对话',terminal:'终端',worker:'执行任务',space:'工作区'}
  const rank=x=>Object.keys(names).indexOf(x.status)
  const compare=(a,b)=>rank(a)-rank(b)||b.seen-a.seen
  const unique=a=>[...new Set(a)]
  const lower=s=>String(s??'').toLocaleLowerCase()
  const tagCode=s=>String(s??'').normalize('NFKC').trim().replace(/^#+\s*/u,'').replace(/\s+/gu,' ').toLowerCase()
  function visibleTags(tags,filter,limit){
    const visible=tags.slice(0,limit)
    const active=filter&&tags.find(t=>tagCode(t)===tagCode(filter))
    if(active&&!visible.includes(active)&&visible.length)visible[visible.length-1]=active
    return visible
  }
  // Keep choices and their order stable while the user checks or unchecks tags.
  function tagDraft(initial,available){
    const choices=new Map(),selected=new Map()
    for(const tag of initial)choices.set(tagCode(tag),tag)
    for(const [key,tag] of available)if(!choices.has(key))choices.set(key,tag)
    for(const tag of initial)selected.set(tagCode(tag),tag)
    function add(text){
      const pending=new Map()
      for(const part of text.normalize('NFKC').split(/[,、;\n]/u)){
        if(/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(part))return '标签不能包含控制字符。'
        const tag=part.trim().replace(/^#+\s*/u,'').replace(/\s+/gu,' ')
        if(!tag)continue
        if(Array.from(tag).length>24)return '每个标签最多 24 个字符。'
        const key=tagCode(tag)
        if(!selected.has(key)&&!pending.has(key))pending.set(key,choices.get(key)||tag)
      }
      if(selected.size+pending.size>12)return '请先取消一个标签，最多可选 12 个。'
      for(const [key,tag] of pending){choices.set(key,tag);selected.set(key,tag)}
      return ''
    }
    function toggle(tag){
      if(selected.delete(tagCode(tag)))return ''
      return add(tag)
    }
    const changed=()=>selected.size!==initial.length||initial.some(tag=>!selected.has(tagCode(tag)))
    return {choices,selected,add,toggle,changed,values:()=>changed()?[...selected.values()]:initial.slice()}
  }
  function family(entries,entities){
    const inside=new Set(entries.map(x=>x.id))
    const buckets=new Map(),out=[],visited=new Set()
    for(const entry of entries){
      const parent=entities.get(entry.id)?.parent
      const group=inside.has(parent)?parent:''
      if(!buckets.has(group))buckets.set(group,[])
      buckets.get(group).push(entry)
    }
    function walk(x,depth){
      if(visited.has(x.id))return
      visited.add(x.id)
      out.push({...x,depth})
      for(const item of buckets.get(x.id)||[])walk(item,depth+1)
    }
    for(const x of buckets.get('')||[])walk(x,0)
    for(const x of entries)walk(x,0)
    return out
  }
  function descendants(id,entities){
    const seen=new Set([id]),queue=[id]
    for(const head of queue)for(const e of entities.values()){
      if(e.parent===head&&!seen.has(e.id)){queue.push(e.id);seen.add(e.id)}
    }
    return seen
  }
  function build(input,view){
    const {mode,mask,query,status}=view
    const remap=(list,term)=>new Map(list.map((x,i)=>[x.id,mask?term+' '+String(i+1).padStart(2,'0'):x.name]))
    const bots=remap(input.bots,'Bot'), projects=remap(input.projects,'项目')
    const entities=new Map(),tagMap=new Map()
    for(const [collection,map,kind] of [[input.projects,projects,'project'],[input.bots,bots,'bot']]){
      for(const entity of collection){
        const {id,parent='',project='',rev=0}=entity
        const tags=mask?[]:[...(entity.tags||[])]
        entities.set(id,{id,name:map.get(id),kind,parent,project,rev,tags})
        for(const tag of tags)if(!tagMap.has(tagCode(tag)))tagMap.set(tagCode(tag),tag)
      }
    }
    const tag=mask?'':tagCode(view.tag)
    const entityTags=id=>entities.get(id)?.tags||[]
    const tagMatch=(...ids)=>!tag||ids.some(id=>entityTags(id).some(t=>tagCode(t)===tag))
    const tagsText=id=>entityTags(id).map(t=>'#'+t).join(' ')
    const conceal=(x,i)=>mask?{...x,title:kinds[x.kind]+' '+(i+1),workspace:'',attention:'',items:[],itemInfo:[]}:x
    const reminders=new Set(input.desk?.unreadRows||[])
    const unreadSpaces=new Set(input.desk?.unread||[])
    const working=new Set()
    const rows=input.rows.map(conceal).map(r=>{
      const project=entities.get(r.bot)?.project
      const chat=(r.kind==='chat'||r.kind==='direct')&&!r.archived
      // A task can need attention while its owner is still processing a turn.
      const running=r.status==='running'||chat&&r.turn?.phase==='working'
      if(running&&!r.archived)working.add(r.id)
      const row={...r,running,unread:chat&&reminders.has(r.id)}
      if(r.project||!projects.has(project)||!['chat','item'].includes(r.kind))return row
      return {...row,project,source:r.kind==='item'?'沿用 Bot 默认项目 · 原对话未定位':'沿用 Bot 默认项目'}
    })
    const spaces=(input.workspaces||[]).map(conceal).map(w=>({...w,
      running:w.status==='running'||!!w.members?.some(id=>working.has(id)),unread:unreadSpaces.has(w.id)}))
    const all=new Map([...rows,...spaces].map(x=>[x.id,x]))
    const children=new Map()
    for (const r of all.values()) if (all.has(r.parent)){
      if(!children.has(r.parent)) children.set(r.parent,[])
      children.get(r.parent).push(r)
    }
    const spaceMode=mode==='spaces'
    const thread=mode==='branches'||spaceMode
    const botMode=mode==='bots'
    const pool=spaceMode?spaces:thread?rows.filter(r=>children.has(r.id)||r.parent||r.kind==='worker'):rows.filter(r=>!r.archived)
    const text=row=>[row.title,bots.get(row.bot),projects.get(row.project),tagsText(row.bot),tagsText(row.project),row.workspace,row.agent,row.attention,row.source,kinds[row.kind],
      ...(row.itemInfo||[]).map(i=>'#'+i.number+' '+i.title)].join(' ')
    const tokens=lower(query.trim()).split(/\s+/).filter(Boolean)
    const matches=s=>tokens.every(t=>lower(s).includes(t))
    const tagged=pool.filter(r=>tagMatch(r.project,r.bot))
    const counts={all:tagged.length}
    for (const r of tagged) counts[r.status]=(counts[r.status] || 0)+1
    const kept=tagged.filter(r=>(status==='all'||r.status===status)&&
      (matches(text(r)) || (spaceMode && r.members?.some(id=>all.has(id)&&matches(text(all.get(id)))))))
    const groups=new Map()
    const bucket=(id,name,kind,meta='')=>{
      if(!groups.has(id)) groups.set(id,{id,name,kind,meta,rows:[],roots:[]})
      return groups.get(id)
    }
    const byId=new Set(kept.map(r=>r.id))
    if(thread){
      for (const r of kept){
        let root=r
        for(let d=0;d<64 && all.has(root.parent);d++){
          root=all.get(root.parent)
          byId.add(root.id)
        }
        const g=bucket('t'+root.id,root.title,spaceMode?'project':'thread',bots.get(root.bot)||projects.get(root.project)||'来源未定位')
        g.head=root
        g.rows.push(r)
      }
    }else{
      for(const r of kept){
        const id=botMode?r.bot:r.project
        const label=botMode?bots.get(id):projects.get(id)
        const g=bucket(id||'other',label||(botMode?'直接工作区':'待归类'),botMode?'bot':'project')
        g.rows.push(r)
      }
      if(status==='all'){
        for(const entity of botMode?input.bots:input.projects){
          const {id}=entity
          const name=botMode?bots.get(id):projects.get(id)
          if(!groups.has(id)&&tagMatch(id)&&matches(name+' '+tagsText(id)))bucket(id,name,botMode?'bot':'project',entity.paused?'已暂停':'暂无对话')
        }
      }
    }
    const sorted=[...groups.values()]
    for(const g of sorted){
      g.rows.sort(compare)
      g.roots=thread?(children.get(g.head.id)||[]).filter(r=>byId.has(r.id)).sort(compare):g.rows
      g.attention=g.rows.filter(x=>x.status==='attention').length
      g.running=g.rows.filter(x=>x.status==='running').length
      g.errors=g.rows.filter(x=>x.status==='error').length
    }
    sorted.sort((a,b)=>!a.rows.length-!b.rows.length || (a.rows.length?compare(a.rows[0],b.rows[0]):0))
    const subtitle=r=>r.kind==='space'?r.members.length+' 个节点 · '+(projects.get(r.project)||'待归类'):unique([thread?(bots.get(r.bot)||r.workspace||kinds[r.kind]):botMode?
      (projects.get(r.project)||r.workspace||(r.home?'主对话':kinds[r.kind])):(bots.get(r.bot)||r.workspace||kinds[r.kind]),r.home?'主对话':'']).filter(Boolean).join(' · ')
    const ownerGroups=[]
    if(mode==='owners'){
      const projectGroups=new Map(),allBots=new Set(),realProjects=new Set()
      function projectGroup(id){
        const key=id||'other'
        if(!projectGroups.has(key))projectGroups.set(key,{id:key,name:projects.get(id)||'待归属',rows:[],units:new Map()})
        return projectGroups.get(key)
      }
      function unit(g,bot){
        const key=bot||'direct'
        if(!g.units.has(key))g.units.set(key,{id:key,name:bots.get(bot)||'工作区直属',rows:[],origin:new Set()})
        return g.units.get(key)
      }
      for(const r of rows)if(!r.archived&&r.bot)allBots.add(r.bot)
      for(const row of kept){
        const g=projectGroup(row.project)
        const bot=unit(g,row.bot)
        g.rows.push(row)
        bot.rows.push(row)
        if(row.project&&row.bot)realProjects.add(row.project)
        if(row.project&&row.bot)bot.origin.add(row.manual?'对话指定':row.source?.startsWith('沿用')?'默认项目':'工作区关联')
      }
      if(status==='all'){
        for(const [id,name] of projects)if(tagMatch(id)&&matches(name+' '+tagsText(id)))projectGroup(id)
        for(const [id,name] of bots){
          const home=entities.get(id).project
          const pid=projects.has(home)?home:''
          if(!pid && allBots.has(id))continue
          if(!tagMatch(id,pid)||!matches([name,projects.get(pid),tagsText(id),tagsText(pid)].join(' ')))continue
          const g=projectGroup(pid)
          unit(g,id).origin.add(pid?'默认项目':'')
          if(pid)realProjects.add(pid)
        }
      }
      const byState=(a,b)=>Number(!a.rows.length)-Number(!b.rows.length)||(a.rows.length?compare(a.rows[0],b.rows[0]):0)
      for(const g of projectGroups.values()){
        g.rows.sort(compare)
        const units=[...g.units.values()]
        for(const u of units)u.rows.sort(compare)
        g.nBots=units.filter(x=>x.id!=='direct').length
        g.units=family(units.sort((a,b)=>Number(a.id==='direct')-Number(b.id==='direct')||byState(a,b)),entities)
      }
      const list=[...projectGroups.values()].sort((a,b)=>Number(realProjects.has(b.id))-Number(realProjects.has(a.id))||byState(a,b))
      ownerGroups.push(...family(list,entities))
    }
    return {groups:sorted,all,bots,projects,children,counts,subtitle,kept,thread,spaceMode,byId,ownerGroups,entities,tagMap,childRows:r=>
      thread?(children.get(r.id)||[]).filter(x=>byId.has(x.id)).sort(compare):[]}
  }
  return {build,names,kinds,tagCode,tagDraft,visibleTags,descendants}
})()
if(typeof module!=='undefined') module.exports=MapGroups
