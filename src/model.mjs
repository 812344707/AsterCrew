import { creationTargets } from './create.mjs'
import { createHash } from 'node:crypto'
import { addFrequency } from './frequency.mjs'
import { addSchedules } from './schedules.mjs'

// Stable keys for local identity and display-only project assignments. No paths or raw handles in frames.
export const keyOf = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,24)
const fullName = (v, fallback='') => typeof v==='string' && v.trim() ? v.replace(/[\x00-\x1f\x7f]/g,' ').trim() : fallback
// Keep project, workspace and Bot names intact. Bound only record previews.
const clean = (v,fallback='') => fullName(v,fallback).slice(0,140)
const time = v => typeof v==='number' && Number.isFinite(v) ? v : 0
const stateMap = new Map([['blocked','attention'],['waiting','attention'],['working','running'],['done','done']])
const byKey = (rows,field) => {
  const idx = new Map()
  for (const x of rows) if (x[field]) idx.set(x[field],idx.has(x[field]) ? null : x)
  return idx
}
const interrupted = (a,meta) => meta?.interrupted || ['failure','interruption'].includes(meta?.outcome) || a?.state==='failed'
const priority = ['attention','error','running','waiting','progress','planned','unknown','done']
function connect(index,child,parent,via,warnings){
  if(!index.has(parent)||!index.has(child))return
  let cursor=parent, depth=0
  while(cursor && cursor!==child && depth<64){cursor=index.get(cursor)?.parent;depth++}
  if(cursor===child || depth>=64){warnings.add('检测到无法核实的分支，已断开可疑连线');return}
  const row=index.get(child)
  row.parent=parent
  row.via=via
}
export function stateOf(a,meta,items=[],now=Date.now()) {
  const state = a?.state || meta?.state
  if (state==='blocked' || state==='waiting' || items.some(i=>i.state==='needs_you' && !(time(i.snooze)>now))) return 'attention'
  if (state==='working') return 'running'
  if (interrupted(a,meta)) return 'error'
  if (items.some(i=>i.state==='waiting')) return 'waiting'
  if (items.some(i=>i.state==='in_progress')) return 'progress'
  if (items.some(i=>i.state==='planned')) return 'planned'
  return stateMap.get(state) || 'unknown'
}

function workspaceRoute(w,meta) {
  if (!w?.wid) return null
  return {kind:meta?.terminal?'terminal':'workspace',wid:w.wid,path:w.path,workspaceKind:w.workspaceKind,
    instance:w.instance || null, terminal:meta?.terminal || null, session:meta?.session || null}
}

// A task awaiting review and the assistant's actual turn can have different states.
// Never infer a new completion from a title change, a task edit or a new last-seen time.
function turnOf(a,meta){
  const state=a?.state||meta?.state
  const consistent=!a?.state||!meta?.state||a.state===meta.state
  const ok=!meta?.interrupted&&(!meta?.outcome||meta.outcome==='success')
  const phase=!consistent||!state?'unknown':state==='working'?'working':
    state==='done'&&ok?'done':'other'
  return {phase,at:consistent?time(meta?.turn):0}
}

export function assemble(raw,pins={},now=Date.now()) {
  const {bots,agents,spaces,relations}=raw
  const warnings=new Set(raw.warnings)
  const rows=[], routes=new Map(), botList=[], projects=new Map()
  const botIds=new Map(), botNames=byKey(bots,'name'), spacesById=byKey(spaces,'wid')
  const sessions=new Map(), panes=new Map(), occupied=new Set(), potentialParents=[]
  const projectOf = w => {
    if (!w || w.home) return ''
    const id=keyOf('project',w.repoId || w.wid)
    projects.set(id,{id,name:fullName(w.repo,fullName(w.name,'未命名项目'))})
    return id
  }
  for (const w of spaces) projectOf(w)
  for (const b of bots) {
    const bot={id:keyOf('bot',b.id),name:fullName(b.name,'未命名 Bot'),agent:clean(b.agent),paused:!!b.paused}
    botIds.set(b.id,bot.id)
    botList.push(bot)
  }
  const ownerOf=w=>botIds.get(w?.owner) || botIds.get(botNames.get(w?.botName)?.id) || ''
  // Only explicit, unique workspace provenance can assign a Bot chat to a project automatically.
  const origins=new Map()
  for (const w of spaces) {
    if(w.home || !w.origin || !w.owner) continue
    const id=keyOf(w.owner,w.origin)
    if(!origins.has(id)) origins.set(id,new Set())
    origins.get(id).add(projectOf(w))
  }
  const register=(r,route,session='',pane='')=>{
    if (occupied.has(r.id)) {warnings.add('存在重复记录，已按标识去重');return}
    occupied.add(r.id)
    if(session) sessions.set(session,sessions.has(session)?null:r.id)
    if(pane) panes.set(pane,panes.has(pane)?null:r.id)
    if(route) routes.set(r.id,route)
    rows.push({bot:'',project:'',workspace:'',agent:'',seen:0,parent:'',via:'',items:[],...r,action:route?.kind || ''})
  }
  const allChats=bots.flatMap(b=>b.chats)
  const uniqueChat=byKey(allChats,'session')
  const agentsBySession=byKey(agents,'session')
  const matched=new Set()
  for(const b of bots) {
    const bot=botIds.get(b.id)
    const remaining=new Set(b.items)
    for (const c of b.chats) {
      const candidate=uniqueChat.get(c.session) ? agentsBySession.get(c.session) : null
      const w=spacesById.get(candidate?.wid)
      const a=candidate && (!w?.home || !ownerOf(w) || ownerOf(w)===bot) ? candidate : null
      if(a) matched.add(a)
      const meta=a ? w?.agents.find(x=>x.session===c.session) ||
        w?.agents.find(x=>!x.session&&a.pane&&x.pane===a.pane) : null
      const items=b.items.filter(i=>i.session && i.session===c.session)
      items.forEach(i=>remaining.delete(i))
      const choices=origins.get(keyOf(b.id,c.session))
      let project=choices?.size===1 ? [...choices][0] : ''
      if(a && w && !w.home) project=projectOf(w)
      const id=keyOf('chat',b.id,c.session)
      const manual=projects.has(pins[id])
      const title=clean(c.title, c.home?'主对话':'未命名对话')
      const lead=items.find(i=>i.state==='needs_you' && !(time(i.snooze)>now))
      register({id,kind:'chat',home:!!c.home,bot,project:manual?pins[id]:project,manual,
        title,agent:clean(a?.agent,clean(b.agent)),seen:Math.max(time(c.updated),time(a?.updated)),
        status:stateOf(a,meta,items,now),turn:turnOf(a,meta),items:items.map(x=>x.number),attention:clean(lead?.title),
        itemInfo:items.map(i=>({id:keyOf('item',b.id,i.number),number:i.number,seen:time(i.updated),title:clean(i.title,'未命名事项'),
          status:time(i.snooze)>now?'snoozed':stateOf(null,null,[i],now)})),
        source:manual?'手动归类':project?'工作区记录':choices?.size>1?'多个项目关联':'未指定项目'
      },{kind:'chat',botId:b.id,name:b.name,chat:c.id},c.session,a?.pane)
    }
    for (const i of remaining) {
      if(!['needs_you','waiting','in_progress','planned'].includes(i.state)) continue
      register({id:keyOf('item',b.id,i.number),kind:'item',title:clean(i.title,'未匹配事项'),bot,items:[i.number],
        status:stateOf(null,null,[i],now),snoozed:time(i.snooze)>now,seen:time(i.updated),source:'原对话未定位'},null)
    }
  }
  for(const a of agents) {
    if(matched.has(a)) continue
    const w=spacesById.get(a.wid)
    const meta=w?.agents.find(m=>a.pane && m.pane===a.pane) || w?.agents.find(m=>a.session && m.session===a.session)
    const id=keyOf('agent',a.wid,a.session || a.pane,a.pane)
    if(meta?.parentPane) potentialParents.push([id,meta.parentPane])
    const route=workspaceRoute(w,meta)
    register({id,kind:a.kind==='terminal'?'terminal':'direct',project:projectOf(w),bot:ownerOf(w),
      title:clean(a.title,clean(w?.name,'未命名会话')),agent:clean(a.agent),workspace:clean(w?.name,clean(a.workspace)),
      seen:time(a.updated),status:stateOf(a,meta),turn:turnOf(a,meta),source:w?.home?'Bot 工作区':ownerOf(w)?'关联工作区':'直接工作区'
    },route,a.session,a.pane)
  }

  const edges=new Map(), dispatchRows=new Map()
  const edge=(child,parent,via)=>{
    if(!child || !parent || child===parent) return
    if(!edges.has(child)) edges.set(child,new Map())
    edges.get(child).set(parent,via)
  }
  for(const [child,pane] of potentialParents) edge(child,panes.get(pane),'子会话')
  for(const d of relations) {
    let child=sessions.get(d.child)
    if(!child) {
      const w=spacesById.get(d.wid)
      child=keyOf('worker',d.id)
      const finished=['succeeded','stopped','failed','cancelled','completed','released'].includes(d.state)
      const status=d.state==='failed'?'error':finished?'done':
        ['working','running','starting'].includes(d.state)?'running':
        ['blocked','waiting'].includes(d.state)?'attention':'unknown'
      register({id:child,kind:'worker',title:clean(d.title,clean(w?.name,'已记录的派工')),project:projectOf(w),
        bot:ownerOf(w),workspace:clean(w?.name),seen:time(d.updated),status,archived:finished,
        source:finished?'历史派工':'派工记录'},workspaceRoute(w))
    }
    dispatchRows.set(d.id,child)
  }
  for (const d of relations) edge(dispatchRows.get(d.id),dispatchRows.get(d.parentDispatch) || sessions.get(d.parent),'派工')
  const index=byKey(rows,'id')
  for (const [child,parents] of edges) {
    if(parents.size!==1){warnings.add('有多个来源的任务，未推断其父节点');continue}
    const [parent,via]=[...parents][0]
    connect(index,child,parent,via,warnings)
  }
  if (rows.length>1200) {
    warnings.add('数据量较大，按状态优先显示 1200 个节点')
    rows.sort((a,b)=>+!!a.archived-+!!b.archived || priority.indexOf(a.status)-priority.indexOf(b.status) || b.seen-a.seen)
    rows.length=1200
    const present=new Set(rows.map(x=>x.id))
    for(const r of rows) if(r.parent&&!present.has(r.parent)){r.parent='';r.via=''}
    for(const id of routes.keys()) if(!present.has(id))routes.delete(id)
  }
  // Keep workspace ancestry separate. A child workspace is not proof of a chat fork.
  const workspaces=[], branches=new Map(), members=new Map()
  for(const row of rows){
    if(row.archived)continue
    const wid=routes.get(row.id)?.wid
    if(!wid)continue
    if(!members.has(wid))members.set(wid,[])
    members.get(wid).push(row)
  }
  const partialAgents=!agents.length || warnings.has('会话清单未完整返回')
  for(const w of spaces){
    if(!w.wid || !spacesById.get(w.wid) || w.home)continue
    const id=keyOf('space',w.wid,w.instance)
    const group=members.get(w.wid)||[]
    group.sort((a,b)=>priority.indexOf(a.status)-priority.indexOf(b.status)||b.seen-a.seen)
    const status=group[0]?.status || (partialAgents || w.agents.length ? 'unknown' : 'empty')
    branches.set(w.wid,id)
    routes.set(id,workspaceRoute(w))
    workspaces.push({id,kind:'space',title:fullName(w.name,'未命名工作区'),action:'workspace',bot:ownerOf(w),project:projectOf(w),
      status,seen:time(w.updated),members:group.map(r=>r.id),source:'工作区记录',parent:'',via:'',items:[]})
  }
  const branchIndex=byKey(workspaces,'id')
  for(const w of spaces) {
    if(!branches.has(w.wid)||!w.parent)continue
    const parent=spacesById.get(w.parent)
    if(!parent || !w.parentInstance || parent.instance!==w.parentInstance) {
      warnings.add('部分工作区上级未核实，已分开展示')
      continue
    }
    connect(branchIndex,branches.get(w.wid),branches.get(w.parent),'子工作区',warnings)
  }
  const snapshot={version:1,at:now,rows,workspaces,bots:botList,projects:[...projects.values()],warnings:[...warnings]}
  addFrequency(snapshot,sessions,raw.frequency)
  addSchedules(snapshot,sessions,raw.schedules)
  const createTargets=creationTargets(raw,snapshot,spacesById,routes)
  return {snapshot,routes,createTargets}
}
