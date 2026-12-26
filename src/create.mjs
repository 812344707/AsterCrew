import { isLocal, listSpaces } from './cli.mjs'
import { slimWorkspace } from './collect.mjs'
import { validId } from './organization.mjs'

const present=s=>typeof s==='string'&&!!s.trim()&&!/\p{Cc}/u.test(s)
const git=w=>isLocal(w)&&!w.home&&w.workspaceKind==='worktree'&&present(w.repoId)&&present(w.wid)&&present(w.path)
const ref=s=>present(s)&&s!=='@'&&s!=='HEAD'&&!/^[-/]|[\s~^:?*\[\\]|\.\.|@\{|\/\/|[/.]$/u.test(s)&&
  s.split('/').every(part=>!part.startsWith('.')&&!part.endsWith('.lock'))
const display=s=>ref(s)?s.replace(/^refs\/heads\//,''):''
export function parseCreate(input){
  const {targetId,name,branch='',baseBranch='',pin=false,open=false}=input||{}
  if(!validId(targetId)||!present(name)||name.trim().startsWith('-')||name.trim().length>80||
    typeof pin!=='boolean'||typeof open!=='boolean'||input.demo||input.mask)return null
  if((branch!==''&&!ref(branch))||(baseBranch!==''&&!ref(baseBranch)))return null
  return {targetId,name:name.trim(),branch,baseBranch,pin,open}
}

// A project card uses a repo-derived key. Also guard against several backing
// repositories sharing one project identity or an indistinguishable label.
function repositories(spaces){
  const repos=new Map(),owners=new Map()
  for(const w of spaces){
    if(!isLocal(w)||w.home||!present(w.repoId))continue
    if(!repos.has(w.repoId))repos.set(w.repoId,{keys:new Set(),defaults:new Set(),available:false})
    const r=repos.get(w.repoId)
    for(const key of [w.projectId&&'id:'+w.projectId,present(w.repo)&&'name:'+w.repo.trim()]){
      if(!key)continue
      r.keys.add(key)
      if(!owners.has(key))owners.set(key,w.repoId)
      else if(owners.get(key)!==w.repoId)owners.set(key,null)
    }
    if(!git(w))continue
    r.available=true
    const base=display(w.defaultBranch===true?w.branch:w.defaultBranch)
    if(base)r.defaults.add(base)
  }
  for(const r of repos.values())if([...r.keys].some(k=>!owners.get(k)))r.available=false
  return repos
}

export function creationTargets(raw,snapshot,spacesById,routes){
  const targets=new Map(),repos=repositories(raw.spaces)
  const byProject=new Map()
  for(const row of snapshot.workspaces){
    const w=spacesById.get(routes.get(row.id).wid)
    // A verified branch label is useful even when creation is unavailable.
    if(isLocal(w)&&w.workspaceKind==='worktree')row.branch=display(w.branch)
    row.canBranch=!raw.spacesTruncated&&git(w)
    if(!row.canBranch)continue
    targets.set(row.id,{repoId:w.repoId,wid:w.wid,path:w.path,instance:w.instance})
    if(!byProject.has(row.project))byProject.set(row.project,new Set())
    byProject.get(row.project).add(w.repoId)
  }
  for(const p of snapshot.projects){
    const ids=byProject.get(p.id),repoId=ids?.size===1?[...ids][0]:null
    const repo=repos.get(repoId)
    p.canBranch=!!repo?.available
    if(!p.canBranch)continue
    p.defaultBranch=repo.defaults.size===1?[...repo.defaults][0]:''
    targets.set(p.id,{repoId})
  }
  return targets
}

export async function prepareCreate(run,target,options){
  const inventory=await listSpaces(run)
  if(inventory.truncated||!Array.isArray(inventory.worktrees))return null
  const local=inventory.worktrees.filter(isLocal)
  const {repoId,wid}=target
  let base=options.baseBranch
  if(wid){
    const rows=local.filter(w=>w.worktreeId===wid)
    const w=rows[0]
    if(rows.length!==1||w.botHome||w.path!==target.path||w.repoId!==repoId||w.workspaceKind!=='git'||
       (target.instance&&target.instance!==w.worktreeInstanceId))return null
    if(!base){
      if(!ref(w.branch))return {code:'base'}
      base=w.branch
    }
  }else if(!repositories(local.map(slimWorkspace)).get(repoId)?.available)return null
  const args=['worktree','create','--repo','id:'+repoId,'--name',options.name,
    ...(wid?['--parent-worktree','worktree:'+wid]:['--no-parent'])]
  if(base)args.push('--base-branch',base)
  if(options.branch)args.push('--branch',options.branch)
  return {args,before:new Set(local.map(w=>w.worktreeId))}
}

// Never open an old workspace, or guess between concurrent creations.
export function createdId(result,before,target,name,raw,model){
  if(raw.spacesTruncated)return
  const item=result?.worktree||result
  if(!item||!isLocal(result)||!isLocal(item)||result.created===false||
     (item.repoId&&item.repoId!==target.repoId))return
  const wid=item.worktreeId||result.worktreeId||item.id
  const path=item.path||result.worktreePath
  // "worktree show"/create use instanceId, while "worktree ps" uses worktreeInstanceId.
  // A path and its worktree ID can be reused after the original checkout is removed.
  const instances=[item.instanceId,item.worktreeInstanceId,result.worktreeInstanceId].filter(Boolean)
  const candidates=raw.spaces.filter(w=>git(w)&&!before.has(w.wid)&&w.repoId===target.repoId&&
    (!wid||w.wid===wid||'worktree:'+w.wid===wid)&&(!path||w.path===path)&&
    instances.every(instance=>w.instance===instance)&&
    (w.parent||'')===(target.wid||'')&&(!target.instance||w.parentInstance===target.instance)&&
    (wid||path||w.name===name))
  if(candidates.length!==1)return
  return model.snapshot.workspaces.find(row=>model.routes.get(row.id)?.wid===candidates[0].wid)?.id
}
