// The webview cannot supply a tab, a path or an activation request. Identify a
// completed turn by joining the local worktree, agent and live tab inventories.
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
// The local Orca CLI has no agent-switch command. Use the tab operations from
// its bundled client with the same explicit local-only settings as --environment local.
// If this API is absent or changes, do not substitute a generic workspace jump.
export function localTabs(){
  const load=createRequire(import.meta.url)
  for(const base of ['/Applications',join(homedir(),'Applications')]){
    try{
      const {RuntimeClient}=load(join(base,'Orca.app/Contents/Resources/app.asar.unpacked/out/cli/runtime/client.js'))
      const client=new RuntimeClient(undefined,4500,null,null)
      if(client.isRemote)continue
      return {
        async list(){return (await client.call('session.tabs.listAll',null)).result.snapshots},
        async activate({wid,tabId}){
          const response=await client.call('session.tabs.activate',{worktree:'id:'+wid,tabId,intent:'user',navigation:'host'})
          return response.result
        }
      }
    }catch{}
  }
  throw Error('tabs_unavailable')
}

function matchingTab(snapshots,t,active=false){
  const s=one(snapshots,s=>s.worktree===t.wid)
  if(!s||!Array.isArray(s.tabs))return false
  const tab=one(s.tabs,a=>a.id===t.tabId||a.sessionId===t.session)
  return !!tab&&tab.type==='agent-session'&&tab.id===t.tabId&&tab.sessionId===t.session&&
    (!active||s.activeTabId===t.tabId&&tab.isActive===true)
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
  if(!a||a.kind!=='chat'||a.state!=='done'||!a.pane||!a.wid)return
  const target={...turn,...route,session,pane:a.pane,tabId:'agent-session:'+a.session}
  if(route.kind==='chat'){
    const w=one(inv.worktrees,w=>isLocal(w)&&w.worktreeId===a.wid)
    if(!w)return
    Object.assign(target,{wid:a.wid,path:w.path,instance:w.worktreeInstanceId,home:!!w.botHome})
  }else if(route.kind!=='workspace'||a.wid!==route.wid||keyOf('agent',a.wid,a.session,a.pane)!==turn.id)return
  if(currentSpace(inv,target))return target
}

export function chooseUnread(turns,data,snapshots,visited=[]){
  const active=one(data.inv.worktrees,w=>w.isActive===true&&isLocal(w))
  const candidates=turns.map(t=>targetFor(t,data)).filter(t=>t&&matchingTab(snapshots,t))
  const rank=t=>visited.indexOf(t.spaceId)
  const here=t=>Number(t.wid===active?.worktreeId)
  const visible=t=>Number(here(t)&&matchingTab(snapshots,t,true))
  // Prefer a different workspace, then the least recently served one.
  // With only one workspace left, take the oldest unviewed conversation.
  return candidates.sort((a,b)=>here(a)-here(b)||rank(a)-rank(b)||visible(a)-visible(b)||
    a.at-b.at||a.id.localeCompare(b.id))[0]
}

async function selected(target,run,tabs,allowed,requireActiveTab){
  for(const delay of [0,90,180,320,540]){
    if(delay)await pause(delay)
    if(!allowed())return false
    const [inv,snapshots]=await Promise.all([listSpaces(run),tabs.list()])
    const w=currentSpace(inv,target)
    if(!w||!matchingTab(snapshots,target))return false
    if(w.isActive===true&&one(inv.worktrees,x=>x.isActive===true)===w&&
      (!requireActiveTab||matchingTab(snapshots,target,true)))return allowed()
  }
  return false
}
export async function enterUnread(target,run,tabs,{host,allowed=()=>true}){
  // The desktop ignores background chat focus requests. Only switch after
  // preflighting an exact live tab, then recheck the instance before focusing.
  const inv=await listSpaces(run)
  const w=currentSpace(inv,target)
  if(!w||!allowed())return false
  if(target.kind==='chat'){
    if(!matchingTab(await tabs.list(),target)||!allowed())return false
    const opened=await navigate(target,host,run,allowed)
    return opened.ok&&selected(target,run,tabs,allowed,true)
  }
  if(!w.isActive){
    const [listed,snapshots]=await Promise.all([host.call('workspace.list',{}),tabs.list()])
    if(listed?.truncated||!Array.isArray(listed?.workspaces)||!matchingTab(snapshots,target))return false
    const workspaceId=resolveWorkspace(target,listed.workspaces)
    if(!workspaceId||!allowed())return false
    const opened=await host.call('workspace.open',{workspaceId})
    if(!opened?.opened||!await selected(target,run,tabs,allowed,false))return false
  }else if(one(inv.worktrees,x=>x.isActive===true)!==w)return false
  const activation=await tabs.activate(target)
  if(activation?.worktree!==target.wid||!matchingTab([activation],target))return false
  // The desktop renderer may confirm selection a little after the RPC returns.
  return selected(target,run,tabs,allowed,true)
}
