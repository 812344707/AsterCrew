// Desktop can report one active worktree per window. No frame-provided path,
// workspace id or window title is accepted as evidence of focus.
import { isLocal } from './cli.mjs'
import { keyOf } from './model.mjs'

export const entryKey=w=>keyOf('map-entry',w.worktreeId,w.worktreeInstanceId,w.path)
export const usableMap=w=>isLocal(w)&&!w.botHome&&!w.isArchived&&!!w.path&&!!w.worktreeId&&!!w.worktreeInstanceId
export const activeRows=inv=>inv?.worktrees?.filter(w=>w.isActive===true)||[]

export function distinctLocalWindows(inv,active=activeRows(inv)){
  if(inv?.truncated||!Array.isArray(inv?.worktrees)||!active.length)return false
  const ids=new Set(),paths=new Set()
  for(const w of inv.worktrees){
    if(!w.isActive)continue
    if(!isLocal(w)||w.isArchived||!w.worktreeId||!w.path||(!w.botHome&&!w.worktreeInstanceId)||
      ids.has(w.worktreeId)||paths.has(w.path))return false
    ids.add(w.worktreeId);paths.add(w.path)
  }
  return inv.worktrees.every(w=>w.isActive===true||!ids.has(w.worktreeId)&&!paths.has(w.path))
}

export async function focusedRow(inv,host){
  if(inv?.truncated||!Array.isArray(inv?.worktrees))return
  const id=(await host?.call('workspace.readContext',{}))?.workspaceId
  if(!id)return
  let matches=inv.worktrees.filter(w=>w.worktreeId&&
    [w.identity?.key,w.worktreeId,'worktree:'+w.worktreeId,'folder:'+w.worktreeId].includes(id))
  // Some host builds return an opaque workspace id. Follow it through the
  // host list only if the local path and workspace type map one-to-one.
  if(!matches.length){
    const listed=await host.call('workspace.list',{})
    if(listed?.truncated||!Array.isArray(listed?.workspaces))return null
    const rows=listed.workspaces.filter(w=>w.id===id)
    const row=rows[0]
    if(rows.length!==1||!isLocal(row)||!row.path||
      listed.workspaces.filter(w=>w.path===row.path).length!==1)return null
    matches=inv.worktrees.filter(w=>w.path===row.path&&w.worktreeId&&
      (w.workspaceKind==='git'?'worktree':w.workspaceKind)===row.kind)
  }
  return matches.length===1&&isLocal(matches[0])&&!matches[0].isArchived?matches[0]:null
}

// Never infer the source of a jump from an idle editor. Only confirmations
// after a successful host action can use the verified companion as evidence.
export async function windowFocus(inv,host,mapKey,{confirm=false}={}){
  const active=activeRows(inv)
  if(inv?.truncated)return {ambiguous:true}
  if(active.length<2){
    const current=active[0]
    return current&&(!isLocal(current)||current.isArchived)?{ambiguous:true}:{current}
  }
  if(!distinctLocalWindows(inv,active))return {ambiguous:true}
  let focused
  try{focused=await focusedRow(inv,host)}catch{return {ambiguous:true}}
  if(focused===null||focused&&!active.includes(focused))return {ambiguous:true}
  const map=mapKey&&active.find(w=>usableMap(w)&&entryKey(w)===mapKey)
  const current=focused||(confirm&&map&&active.length===2&&active.find(w=>w!==map))
  if(!current)return {ambiguous:true}
  return {current,map,others:active.filter(w=>w!==current).map(entryKey).sort()}
}

export function unchangedWindows(a,b){
  if(a?.ambiguous||b?.ambiguous)return false
  const left=a?.others||[],right=b?.others||[]
  return left.length===right.length&&left.every((v,i)=>v===right[i])
}
