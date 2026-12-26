import { allowedBot, listBots, listSpaces, openChats, isLocal, sid } from './cli.mjs'

const from = (x, key) => {
  if (!Array.isArray(x?.[key])) throw new Error('unexpected response')
  return x[key]
}
async function pool(values, concurrency, doOne) {
  let index = 0
  const result = new Array(values.length)
  await Promise.all(Array.from({length: Math.min(values.length,concurrency)}, async () => {
    while (index < values.length) {
      const i = index++
      result[i] = await doOne(values[i])
    }
  }))
  return result
}

export function slimAgent(a) {
  return {
    session:sid(a.orcaSessionId), pane:a.paneKey, wid:a.worktreeId, title:a.title,
    agent:a.agent, kind:a.kind, state:a.state, updated:a.updatedAt
  }
}
export function slimWorkspace(w) {
  return {
    wid:w.worktreeId, instance:w.worktreeInstanceId, path:w.path, name:w.displayName,
    workspaceKind:w.workspaceKind==='git' ? 'worktree' : 'folder', repo:w.repo, repoId:w.repoId,
    branch:w.branch, defaultBranch:w.defaultBranch, projectId:w.projectId,
    home:w.botHome, botName:w.bot, owner:w.botOwner?.botId, origin:sid(w.botOwner?.originChatSessionId),
    parent:w.parentWorktreeId, parentInstance:w.parentWorktreeInstanceId, updated:w.lastActivityAt, agents:(w.agents || []).map(a => ({
      session:sid(a.orcaSessionId), pane:a.paneKey, parentPane:a.parentPaneKey,
      terminal:a.hasLivePty && typeof a.address==='string' && a.address.startsWith('term_') ? a.address : null,
      outcome:a.mainAgent?.outcome, interrupted:a.interrupted, state:a.state,
      turn:a.mainAgent?.state===a.state?a.mainAgent?.stateStartedAt:a.stateStartedAt
    }))
  }
}

// A status change need not read the complete history of every Bot. Never
// publish a partial live inventory as a complete one.
export async function liveInventory(run){
  const [inv,result]=await Promise.all([listSpaces(run),run(['agent','list'])])
  if(inv?.truncated||result?.truncated)throw Error('partial')
  return {inv,agents:from(result,'agents').filter(isLocal).map(slimAgent),
    spaces:from(inv,'worktrees').filter(isLocal).map(slimWorkspace)}
}

export function sameMembership(a,b){
  if(!a||a.spaces.length!==b.spaces.length||a.agents.length!==b.agents.length)return false
  const membersMatch=(before,after,fields)=>{
    const identity=x=>JSON.stringify(fields.map(k=>x[k]))
    const ids=new Set(before.map(identity))
    return ids.size===before.length&&after.every(x=>ids.delete(identity(x)))
  }
  return membersMatch(a.spaces,b.spaces,['wid','instance','home','owner','botName','origin','repoId'])&&
    membersMatch(a.agents,b.agents,['wid','session','pane','kind'])
}

// Discard prompt/reply fields at the edge. No transcripts, files or provider histories.
export function collector(run) {
  const dispatchCache = new Map()
  return async function collect() {
    const warnings = new Set()
    let spacesTruncated=false,botsIncomplete=false
    function botWarning(warning){botsIncomplete=true;warnings.add(warning)}
    const partial = async (source, read, fallback) => {
      try { return await read() }
      catch { warnings.add(source); return fallback }
    }
    const [bots,agents,spaces,workers] = await Promise.all([
      partial('Bot 名单不可用', async () => {
        const r = await listBots(run)
        if (r.truncated||r.nextCursor) botWarning('Bot 清单未完整返回')
        if (r.unreachable?.length) botWarning('部分 Bot 当前不可达')
        return from(r,'bots').map(({id,name,agent,paused})=>({id,name,agent,paused}))
      }, null),
      partial('会话状态不可用', async () => {
        const r = await run(['agent','list'])
        if (r.truncated) warnings.add('会话清单未完整返回')
        return from(r,'agents').filter(isLocal).map(slimAgent)
      }, null),
      partial('工作区清单不可用', async () => {
        const r = await listSpaces(run)
        if (r.truncated) {spacesTruncated=true;warnings.add('工作区清单未完整返回')}
        return from(r,'worktrees').filter(isLocal).map(slimWorkspace)
      }, null),
      partial('派工记录不可用', async () => {
        const r = await run(['orchestration','worker-list','--full','--limit','100'])
        if (r.nextCursor || r.truncated) warnings.add('只展示最近 100 条派工记录')
        if (r.scope?.source === 'bound') warnings.add('派工记录仅限当前运行')
        return from(r,'workers').filter(w=>!w.projection?.host?.kind || w.projection.host.kind==='local')
          .map(w=>({id:w.dispatchId,task:w.taskId,state:w.workerState,run:w.runId,
            wid:w.resource?.worktreeId || w.projection?.workspace?.id}))
      }, [])
    ])
    if (!bots && !agents && !spaces) throw new Error('runtime_unavailable')

    if(!bots)botsIncomplete=true
    const counts=new Map()
    for(const b of bots||[])counts.set(b.name,(counts.get(b.name)||0)+1)
    const entries = await pool(bots || [],3,async bot => {
      if (!allowedBot(bot) || counts.get(bot.name)!==1) {
        botWarning('存在同名或不可定位的 Bot，已跳过其对话')
        return {...bot,chats:[],items:[]}
      }
      const chats = await partial('部分 Bot 对话查询失败', async () => {
        const r = await openChats(run,bot.name)
        if ((r.bot && r.bot !== bot.name)||(r.botId&&r.botId!==bot.id)) throw new Error()
        if (r.truncated||r.nextCursor) botWarning('部分 Bot 对话未完整返回')
        return from(r,'chats').filter(c=>c.id && !c.closed).map(c=>({
          id:c.id, session:sid(c.id), title:c.title, home:c.home, updated:c.lastActivityAt
        }))
      }, null)
      if(!chats)botsIncomplete=true
      const items = await partial('部分待办未能核对', async () => {
        const r = await run(['bot','item','list','--bot',bot.name,'--limit','100'])
        if (r.botId && r.botId !== bot.id) throw new Error()
        if (r.truncated || r.cursor || r.nextCursor) warnings.add('每个 Bot 最多核对 100 条开放事项')
        return from(r,'items').map(i=>({
          number:i.number, session:sid(i.chat?.id), title:i.title, state:i.status,
          updated:i.updatedAt, snooze:i.snoozedUntil
        }))
      }, [])
      return {...bot,chats:chats||[],items}
    })
    const titles = new Map()
    const runs = [...new Set(workers.filter(w=>!dispatchCache.has(w.id+'/'+w.state)).map(w=>w.run).filter(Boolean))]
    await pool(runs,3,runId=>partial('部分派工未提供任务名',async()=>{
      const r = await run(['orchestration','task-list','--run',runId])
      for (const t of from(r,'tasks')) if (t.title) titles.set(t.id,t.title)
    },null))
    const relations = await pool(workers,3,async w => {
      if (!w.id || !w.task) return null
      const key = w.id + '/' + w.state
      if (dispatchCache.has(key)) return dispatchCache.get(key)
      return partial('部分派工来源未能核实',async () => {
        const d = (await run(['orchestration','dispatch-show','--task',w.task,'--full'])).dispatch
        if (!d || d.id !== w.id || d.task_id !== w.task) throw new Error('changed')
        const record = {
          id:w.id, child:sid(d.assignee_orca_session_id), parent:sid(d.creator_orca_session_id),
          parentDispatch:d.creator_dispatch_id || null, state:w.state, wid:w.wid, title:titles.get(w.task) || '',
          updated:Date.parse(d.completed_at || d.created_at) || 0
        }
        if (d.completed_at) dispatchCache.set(key,record)
        return record
      },null)
    })
    if (dispatchCache.size>300) dispatchCache.clear()
    return {bots:entries,botsIncomplete,spacesTruncated,agents:agents || [],spaces:spaces || [],relations:relations.filter(Boolean),warnings:[...warnings]}
  }
}
