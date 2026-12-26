// Keep only the relationship between a local, listed conversation and a timer.
// In particular, never retain the automation name, prompt, run output or CLI error.
import {sid} from './cli.mjs'

const timer = rule => {
  const spec=typeof rule?.rrule==='string'?rule.rrule.trim():''
  return /(?:^|[:;\n])FREQ=(?:MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)\b/i.test(spec) ||
    /^(?:[\d*,/?-]+\s+){4}[\d*,/?-]+$/.test(spec) ||
    /^(hourly|daily|weekdays|weekly)$/i.test(spec) ||
    (rule?.once===true&&!!rule.by&&!rule.events?.length&&!rule.triggers?.length)
}
const local=r=>r?.executionTargetType==='local'&&(!r.runContext?.hostId||r.runContext.hostId==='local')
const cursorOk=x=>typeof x==='string'&&x.length>0&&x.length<=512&&!/^[\s-]|[\x00-\x1f]/.test(x)
const ranks={history:1,paused:2,active:3}

export async function readSchedules(raw,run){
  const sessions=new Map(),bots=new Map(),marks=new Map()
  const put=(session,value)=>{
    if(session)sessions.set(session,sessions.has(session)?null:value)
  }
  for(const b of raw.bots){
    if(b.id)bots.set(b.id,bots.has(b.id)?null:b)
    for(const c of b.chats)put(c.session,{bot:b.id,home:c.home})
  }
  for(const a of raw.agents)if(a.kind==='chat'&&!sessions.get(a.session)?.bot)put(a.session,{wid:a.wid})
  const mark=(session,value)=>{
    if(sessions.get(session)&&(!marks.has(session)||ranks[value]>ranks[marks.get(session)]))marks.set(session,value)
  }
  let ok=false,partial=false
  try{
    const list=await run(['automations','list'])
    if(!Array.isArray(list?.automations))throw new Error('list')
    partial=!!(list.truncated||list.nextCursor)
    const rules=new Map()
    for(const a of list.automations){
      if(!a?.id)continue
      rules.set(a.id,rules.has(a.id)||!local(a)||!timer(a)?null:{
        botId:a.bot?.botId,target:a.bot?.runsIn,enabled:a.enabled,workspace:a.workspaceId
      })
    }
    for(const r of rules.values()){
      if(!r?.botId||typeof r.enabled!=='boolean')continue
      const bot=bots.get(r.botId)
      if(!bot)continue
      const candidates=bot.chats.filter(c=>r.target==='chat'?c.home:
        typeof r.target==='string'&&r.target.startsWith('chat:')&&!!c.session&&
          (sid(r.target)===c.session||r.target==='chat:'+c.id))
      if(candidates.length===1)mark(candidates[0].session,r.enabled?'active':'paused')
    }
    ok=true
    if(!marks.size&&![...rules.values()].some(Boolean))return {marks,ok,partial}
    // A new-conversation timer can have a large number of old runs. An exact
    // scheduled run proves past use only, never that this chat is the next target.
    const cursors=new Set()
    let cursor
    for(let page=0;page<10;page++){
      const result=await run(['automations','runs','--limit','100',...(cursor?['--cursor',cursor]:[])])
      if(!Array.isArray(result?.runs))throw new Error('history')
      for(const item of result.runs){
        if(item?.sessionKind!=='chat'||item.trigger!=='scheduled'||!item.chatSessionId||
          !['running','completed','failed','succeeded'].includes(item.status))continue
        const r=rules.get(item.automationId),session=sid(item.chatSessionId),who=sessions.get(session)
        if(!r||!who)continue
        if(r.botId ? r.botId!==who.bot : !who.wid||who.wid!==item.workspaceId)continue
        mark(session,'history')
      }
      cursor=result.nextCursor
      if(!cursor){partial||=!!result.truncated;break}
      if(!cursorOk(cursor)||cursors.has(cursor)||page===9){partial=true;break}
      cursors.add(cursor)
    }
  }catch{partial=true}
  return {marks,ok,partial}
}

export function addSchedules(snapshot,sessions,schedules){
  if(!schedules)return
  const chats={}
  for(const [session,state] of schedules.marks){
    const id=sessions.get(session)
    if(id&&Object.hasOwn(ranks,state))chats[id]=state
  }
  const selected=Object.fromEntries(snapshot.rows.filter(x=>
    (x.kind==='chat'||x.kind==='direct')&&chats[x.id]).map(x=>[x.id,chats[x.id]]))
  snapshot.schedules={ok:schedules.ok,partial:schedules.partial,chats:selected}
}
