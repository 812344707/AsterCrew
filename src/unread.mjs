// Build destinations from current local Orca inventories, never from webview input.
import { setTimeout as pause } from 'node:timers/promises'
import { isLocal, listSpaces, resolveWorkspace, sid, navigate } from './cli.mjs'
import { slimAgent, slimWorkspace } from './collect.mjs'
import { assemble, keyOf } from './model.mjs'
import { annotate } from './organization.mjs'

const one=(list,match)=>{
  if(!Array.isArray(list))return
  const hits=list.filter(match)
  if(hits.length===1)return hits[0]
}
function currentSpace(inv,t){
  if(inv?.truncated)return
  const w=one(inv?.worktrees,w=>isLocal(w)&&w.worktreeId===t.wid)
  if(!w||w.isArchived||!w.path||w.path!==t.path||w.worktreeInstanceId!==t.instance)return
  if(t.kind==='chat'){
    if(!!w.botHome!==t.home||(!w.botHome&&!w.worktreeInstanceId)||
      (w.botHome&&w.botOwner?.botId&&w.botOwner.botId!==t.botId)||
      (w.botHome&&w.bot&&w.bot!==t.name)||keyOf('bot',t.botId)!==t.spaceId||
      keyOf('chat',t.botId,t.session)!==t.id)return
  }else if(w.botHome||!w.worktreeInstanceId||keyOf('space',t.wid,t.instance)!==t.spaceId)return
  const m=one(w.agents,a=>sid(a.orcaSessionId)===t.session||a.paneKey===t.pane)
  if(!m||sid(m.orcaSessionId)!==t.session||m.paneKey!==t.pane||m.hasLivePty||m.state!=='done'||
    m.interrupted||m.mainAgent?.outcome&&m.mainAgent.outcome!=='success'||
    m.mainAgent?.state&&m.mainAgent.state!=='done')return
  const at=m.mainAgent?.state==='done'?m.mainAgent.stateStartedAt:m.stateStartedAt
  if((at||0)!==t.at)return
  return w
}

// A keypress refreshes the two state inventories, without rescanning frequency,
// schedules, chat history or old dispatches for every hop.
export async function readTurns(run,raw,org){
  const [inv,agents]=await Promise.all([listSpaces(run),run(['agent','list'])])
  if(inv?.truncated||agents?.truncated||!Array.isArray(inv?.worktrees)||!Array.isArray(agents?.agents))throw Error('partial')
  const local=agents.agents.filter(isLocal).map(slimAgent)
  const spaces=inv.worktrees.filter(isLocal).map(slimWorkspace)
  const model=annotate(assemble({spaces,agents:local,bots:raw.bots,relations:[],warnings:[]}),org)
  return {model,inv,local}
}
export function targetFor(turn,{model,inv,local}){
  const route=model.routes.get(turn.id)
  const session=route?.kind==='chat'?sid(route.chat):route?.session
  if(!session||!/^[-a-zA-Z0-9_.]{1,160}$/.test(session))return
  const a=one(local,a=>a.session===session)
  if(!a||a.state!=='done'||!a.pane||!a.wid||a.kind!=='chat')return
  const target={...turn,...route,session,pane:a.pane}
  if(route.kind==='chat'){
    const w=one(inv.worktrees,w=>isLocal(w)&&w.worktreeId===a.wid)
    if(!w)return
    Object.assign(target,{wid:a.wid,path:w.path,instance:w.worktreeInstanceId,home:!!w.botHome})
  }else if(route.kind!=='workspace'||a.wid!==route.wid||
    keyOf('agent',a.wid,a.session,a.pane)!==turn.id)return
  if(currentSpace(inv,target))return target
}

export function chooseUnread(turns,data,visited=[]){
  const active=one(data.inv.worktrees,w=>w.isActive===true&&isLocal(w))
  const candidates=turns.map(t=>targetFor(t,data)).filter(Boolean)
  const rank=t=>visited.indexOf(t.spaceId)
  const here=t=>Number(t.wid===active?.worktreeId)
  // A workspace-only hop stays unread. Rotate even when no reminder was
  // consumed, so a workspace with many chats cannot monopolize the shortcut.
  return candidates.sort((a,b)=>here(a)-here(b)||rank(a)-rank(b)||
    a.at-b.at||a.id.localeCompare(b.id))[0]
}

async function selected(target,run,allowed){
  // The window may apply the focus request a little after the public command.
  // Retry only reads. Never retry an open or switch automatically.
  for(const delay of [0,90,180,320,540]){
    if(delay)await pause(delay)
    if(!allowed())return false
    const inv=await listSpaces(run)
    const w=currentSpace(inv,target)
    if(!w)return false
    if(w.isActive===true&&one(inv.worktrees,x=>x.isActive===true)===w)return allowed()
  }
  return false
}
export async function enterUnread(target,run,{host,allowed=()=>true}){
  const valid=async()=>allowed()&&!!currentSpace(await listSpaces(run),target)&&allowed()
  if(!(await valid()))return false
  if(target.kind==='chat'){
    // navigate verifies the Bot and the open chat, and rechecks this turn
    // immediately before requesting focus through 'bot chats open --focus'.
    const result=await navigate(target,host,run,valid)
    if(!result.ok||result.code!=='chat')return false
  }else if(target.kind==='workspace'){
    const listed=await host.call('workspace.list',{})
    if(listed?.truncated||!Array.isArray(listed?.workspaces))return false
    const workspaceId=resolveWorkspace(target,listed.workspaces)
    if(!workspaceId||!(await valid()))return false
    if((await host.call('workspace.open',{workspaceId}))?.opened!==true)return false
  }else return false
  // A public workspace open never proves that a particular chat was selected.
  return await selected(target,run,allowed)?target.kind:false
}
