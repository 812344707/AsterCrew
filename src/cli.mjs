import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'

// The worker accepts identifiers from a fresh local inventory, never commands from the UI.
function executable() {
  const supplied = process.env.ORCA_CLI_COMMAND
  if (supplied && isAbsolute(supplied)) return supplied
  const suffix = '/Applications/Orca.app/Contents/Resources/bin/orca'
  for (const p of [suffix, homedir() + suffix]) if (existsSync(p)) return p
  throw new Error('cli_unavailable')
}

export async function cli(args) {
  const cmd = executable()
  // The local inventory must not inherit paired-host selectors or model credentials.
  const keep=['HOME','PATH','USER','LOGNAME','LANG','LC_ALL','TMPDIR','ORCA_USER_DATA_PATH','ORCA_CLI_BIN_DIR','ORCA_APP_VERSION']
  const env = Object.fromEntries(keep.filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
  return new Promise((resolve, reject) => {
    execFile(cmd, [...args, '--environment', 'local', '--json'], {
      cwd: homedir(), env, timeout: args[0]==='worktree' && args[1]==='create' ? 45000 : 12000, maxBuffer: 32 * 1024 * 1024, windowsHide: true, shell: false
    }, (error, text) => {
      // Do not propagate argv, stdout, titles, native error messages or stderr.
      if (error) return reject(new Error('cli_failed'))
      try {
        const envelope = JSON.parse(text)
        if (!envelope.ok || !envelope.result) throw new Error()
        resolve(envelope.result)
      } catch { reject(new Error('cli_invalid')) }
    })
  })
}

export const sid = value => typeof value === 'string' ? value.replace(/^chat:/, '').replace(/^orca_session_id:/, '') : ''
export const isLocal = x => (x?.hostId == null || x.hostId === 'local') &&
  (!x?.address?.environment || x.address.environment === 'local')
const safeArg = s => typeof s === 'string' && s.length > 0 && s.length < 1024 && !/^[\s-]|[\x00-\x1f]/.test(s)
export const allowedBot = b => !!b.id && safeArg(b.name)
export const openChats = (run, name) => run(['bot','chats','--bot',name])
export const listBots = run => run(['bot','list'])
export const listSpaces = run => run(['worktree','ps','--limit','10000'])

// Never guess between same-name workspaces or across machines.
export function resolveWorkspace(target, hostRows) {
  const local = hostRows.filter(isLocal)
  const aliases = [target.wid, 'worktree:' + target.wid]
  const exact = local.filter(w => aliases.includes(w.id))
  if (exact.length) {
    if (exact.length !== 1 || (target.path && exact[0].path !== target.path) ||
      (target.workspaceKind && exact[0].kind!==target.workspaceKind)) return null
    return exact[0].id
  }
  const pathHits = local.filter(w => target.path && w.path === target.path && w.kind === target.workspaceKind)
  return pathHits.length === 1 ? pathHits[0].id : null
}

export async function navigate(route, host, run, allowed=()=>true) {
  if (!route) return {ok:false, code:'expired'}
  if (route.kind === 'chat') {
    const inventory = await listBots(run)
    if (inventory.truncated) return {ok:false,code:'expired'}
    const bots = inventory.bots.filter(b => b.name === route.name)
    if (bots.length !== 1 || !isLocal(bots[0]) || bots[0].id !== route.botId || !allowedBot(bots[0])) return {ok:false,code:'expired'}
    const result = await openChats(run, route.name)
    if (result.truncated || (result.bot && result.bot !== route.name) || (result.botId && result.botId !== route.botId)) return {ok:false,code:'expired'}
    const matches = result.chats.filter(c => !c.closed && c.id === route.chat)
    if (matches.length !== 1 || !safeArg(route.chat) || !(await allowed())) return {ok:false,code:'expired'}
    const r = await run(['bot','chats','open',route.chat,'--bot',route.name,'--focus'])
    // The public command echoes the Bot and chat ID. A successful CLI exit
    // alone is not evidence that this particular conversation received focus.
    if (r?.focused !== true || r.bot !== route.name || !sid(r.chatId) || sid(r.chatId) !== sid(route.chat)) {
      return {ok:false,code:'not_focused'}
    }
    return {ok:true,code:'chat'}
  }
  if (!route.wid) return {ok:false,code:'expired'}
  const inventory = await listSpaces(run)
  const matches = inventory.worktrees.filter(w => isLocal(w) && w.worktreeId === route.wid)
  if (matches.length !== 1 || inventory.truncated || matches[0].path!==route.path ||
    (route.instance && route.instance!==matches[0].worktreeInstanceId)) return {ok:false,code:'expired'}
  const fresh = matches[0]
  if (route.terminal && /^term_[\w.-]+$/.test(route.terminal)) {
    const agents = (fresh.agents || []).filter(a => a.address === route.terminal && a.hasLivePty &&
      (!route.session || route.session === sid(a.orcaSessionId)))
    if (agents.length === 1) {
      try {
        const r = await run(['terminal','switch','--terminal',route.terminal])
        if ((r?.focus?.navigated ?? r?.navigated) === true) return {ok:true,code:'terminal'}
      } catch { /* The terminal may have exited. Offer the workspace. */ }
    }
  }
  const listed = await host.call('workspace.list', {})
  if (listed.truncated) return {ok:false,code:'expired'}
  const workspaceId = resolveWorkspace(route, listed.workspaces)
  if (!workspaceId) return {ok:false,code:'expired'}
  const result = await host.call('workspace.open',{workspaceId})
  return result.opened ? {ok:true,code:'workspace'} : {ok:false,code:'not_focused'}
}
