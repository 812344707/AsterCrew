// Only a verified local editor can set the return address. Never accept a path from the webview.
import { lstat, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { isLocal, listSpaces, sid } from './cli.mjs'
import { activeRows, distinctLocalWindows, entryKey, focusedRow, usableMap, windowFocus } from './window-focus.mjs'
import { validId } from './organization.mjs'
const manifest=createRequire(import.meta.url)('../orca-plugin.json')
const owner=new URL(manifest.repository).pathname.split('/')[1].toLowerCase()
// Folder and catalog installs have different publishers. Never take an open
// target from a frame or guess between two active copies.
export async function installedKey(run){
  const inv=await run(['plugin','list'])
  if(inv?.truncated||!Array.isArray(inv?.plugins))return
  const candidates=inv.plugins.filter(p=>
    p?.status==='running'&&!p.needsReconsent&&p.version===manifest.version&&p.name===manifest.name&&
    [owner,'local'].includes(p.publisher)&&p.pluginKey===p.publisher+'.'+manifest.id)
  if(candidates.length===1)return candidates[0].pluginKey
}
export const HOME_KEY='map-entry.v1'
const isPanel=c=>c?.panel?.surface==='panel'&&c.panel.contributionId==='map'
const isEditor=c=>c?.panel?.surface==='editor'&&c.panel.contributionId==='canvas'
const isNode=v=>validId(v)||v==='none'||typeof v==='string'&&/^b-(?:none|[a-f0-9]{24})-[a-f0-9]{24}$/.test(v)
const nodes=ids=>Array.isArray(ids)?ids.filter(isNode).slice(0,2000):[]
const pixel=(v,min=0,defaultValue=0)=>Number.isFinite(v)?Math.max(min,Math.min(v,1e7)):defaultValue
// Session-only view position. Do not put search terms, display names or discussion text in storage.
export function locationOf(v){
  if(!v||!['overview','desk','tree','status','spaces','owners','bots','projects','branches'].includes(v.tab))return null
  const tree=v.tab==='tree'
  return {tab:v.tab,...(['all','projects','bots'].includes(v.scope)?{scope:v.scope}:{}),
    ...(typeof v.compact==='boolean'?{compact:v.compact}:{}),span:[7,14,30].includes(v.span)?v.span:7,personal:v.personal!==false,
    full:v.full===true,timed:v.timed===true,filter:['running','new'].includes(v.filter)?v.filter:'',
    ...(v.tab==='desk'&&validId(v.anchor)?{anchor:v.anchor,anchorY:pixel(v.anchorY,-1e5)}:{}),
    open:nodes(v.open),shut:nodes(v.shut),active:v.active===true,
    level:['projects','all'].includes(v.level)?v.level:'auto',focus:isNode(v.focus)?v.focus:'all',
    x:pixel(v.x,tree?-1e7:0),y:pixel(v.y,tree?-1e7:0),zoom:Math.min(2.45,pixel(v.zoom,.035,1))}
}
async function entry(root){
  if(!root||!isAbsolute(root))return
  const dir=await realpath(root)
  const file=join(dir,'blank.aimap')
  try{
    const st=await lstat(file)
    if(st.isFile()&&st.size<=4096&&await realpath(file)===file)return file
  }catch{}
}
// The Bot switch can unmount the originating frame. Only the worker can
// finish the handoff, and only while the intended local destination is active.
function ownsChat(w,route){
  if(!isLocal(w)||w.isArchived||!w.worktreeId)return false
  const owner=w.botOwner?.botId
  if(owner&&owner!==route.botId)return false
  if(w.botHome&&w.bot&&w.bot!==route.name)return false
  if(w.botHome&&(owner===route.botId||w.bot===route.name))return true
  const id=sid(route.chat)
  return !!id&&w.agents?.filter(a=>sid(a.orcaSessionId)===id).length===1
}
async function atBot(run,route,host,mapKey){
  // The desktop can acknowledge focus before the active flag catches up.
  // Retry only the read, never the command showing the panel.
  for(const delay of [0,80,160]){
    if(delay)await new Promise(done=>setTimeout(done,delay))
    const inv=await listSpaces(run)
    if(inv.truncated||!Array.isArray(inv.worktrees))return false
    const {current,ambiguous}=await windowFocus(inv,host,mapKey,{confirm:true})
    if(ambiguous)return false
    if(current&&ownsChat(current,route)&&inv.worktrees.filter(w=>w.isActive&&ownsChat(w,route)).length===1)return true
    if(!inv.worktrees.some(w=>ownsChat(w,route)))return false
  }
  return false
}
export function attachReturn(orca,run,locate=entry,busy=()=>false){
  let registered,last=null,bringing=false,resumeUntil=0,panelJump=null
  const warn=code=>{try{orca.log?.('map.return.'+code)}catch{}}
  async function showPanel(){
    const key=await installedKey(run)
    if(!key)return false
    const result=await run(['plugin','open',key,'--panel','map'])
    return result?.pluginKey===key&&result.panelId==='map'
  }
  function prepareBot(input,ctx,route){
    if(!input||!isPanel(ctx)||route?.kind!=='chat')return
    // A frame may be reconstructed before or after the focus request resolves.
    // Never replace the large editor's file registration or persist a search.
    const ticket={position:locationOf(input?.position),until:Date.now()+15000}
    panelJump=ticket
    return async focused=>{
      const until=Math.min(Date.now()+1600,ticket.until)
      let confirmed=false
      try{
        if(!focused||Date.now()>until||!await atBot(run,route,orca.host,registered)||Date.now()>until)return
        confirmed=true
        // A single explicit panel request wins over the destination's default
        // tab. It neither opens the editor nor takes keyboard focus from chat.
        if(!await showPanel())warn('panel_unconfirmed')
      }catch{warn('panel_unavailable')}
      finally{
        if(!confirmed&&panelJump===ticket)panelJump=null
      }
    }
  }
  async function register(){
    // "worktree show active" follows the process directory. The inventory's
    // isActive flag follows the window, including when the plugin runs elsewhere.
    const inv=await listSpaces(run)
    if(inv.truncated||!Array.isArray(inv.worktrees)){warn('no_unique_workspace');return null}
    let matches=activeRows(inv)
    if(!inv.worktrees.some(w=>typeof w.isActive==='boolean')){
      const row=await focusedRow(inv,orca.host)
      matches=row?[row]:[]
    }else if(matches.length>1){
      if(!distinctLocalWindows(inv,matches)){warn('no_unique_workspace');return null}
      // A fresh frame can mount while the user is working in the other
      // window. Reuse the exact instance registered by an earlier editor.
      const saved=registered||await orca.storage.get(HOME_KEY)
      if(saved!=null)matches=matches.filter(w=>usableMap(w)&&entryKey(w)===saved)
      else{
        // First registration is editor-only. Check just the fixed
        // filename on active local roots, never search the inventory.
        const found=[]
        for(const w of matches)if(usableMap(w)&&await locate(w.path))found.push(w)
        matches=found
      }
    }
    if(matches.length!==1){warn('no_unique_workspace');return null}
    const w=matches[0]
    if(!usableMap(w)||!await locate(w.path)){warn('no_entry');return null}
    const key=entryKey(w)
    if(registered!==key){
      registered=key
      try{
        if(await orca.storage.get(HOME_KEY)!==key)await orca.storage.set(HOME_KEY,key)
      }catch{} // Still usable for this runtime.
    }
    return key
  }
  orca.panels.handle('map.entry',async (_,ctx)=>{
    if(isPanel(ctx)){
      const resume=panelJump&&Date.now()<=panelJump.until?panelJump.position:null
      panelJump=null
      return {ok:false,sidebar:true,...(resume?{resume}:{})}
    }
    if(!isEditor(ctx))return {ok:false}
    try{
      const home=await register()
      if(!home)return {ok:false}
      const resume=Date.now()<=resumeUntil&&home===last?.home?last.position:null
      resumeUntil=0
      return {ok:true,resume}
    }catch{warn('register_failed');return {ok:false}}
  })
  async function back(editorOnly=false){
    if(bringing||busy())return editorOnly?'正在切换，请稍后重试。':undefined
    bringing=true
    try{
      const home=registered||await orca.storage.get(HOME_KEY)
      if(home==null&&!editorOnly){
        // A sidebar-only installation does not need an editor, a chat, or a file.
        if(!await showPanel())return 'Orca 未确认打开地图侧栏，请点击右侧的三节点图标。'
        try{orca.panels.post('map.returned',{})}catch{}
        return
      }
      if(home!=null&&!validId(home)){warn('not_registered');return '请在工作区根目录打开 blank.aimap，登记返回位置。'}
      const inv=await listSpaces(run)
      // First use may resolve the fixed entry of the active local workspace.
      // Never scan other directories or replace a stale registration by guessing.
      const matches=home==null?inv.worktrees.filter(w=>w.isActive===true):
        inv.worktrees.filter(w=>usableMap(w)&&entryKey(w)===home)
      const firstUse='请在当前工作区根目录新建或打开 blank.aimap。'
      if(inv.truncated||matches.length!==1||!usableMap(matches[0])){
        return home==null?firstUse:'原地图工作区已变化，请重新打开 blank.aimap。'
      }
      const file=await locate(matches[0].path)
      if(!file)return home==null?firstUse:'未找到原来的地图文件，请在工作区根目录重新打开 blank.aimap。'
      // One host action selects both the verified workspace and its actual .aimap tab.
      // Opening a tab from the sidebar must not replay a prior chat jump.
      resumeUntil=editorOnly?0:Date.now()+10000
      const key=await installedKey(run)
      if(!key){resumeUntil=0;return '无法确认当前的 AsterCrew，请检查是否启用了多个版本。'}
      const answer=await run(['plugin','open',key,'--editor',file])
      if(answer?.pluginKey!==key||answer.editorId!=='canvas'){
        resumeUntil=0
        return 'Orca 未确认打开地图，请重试。'
      }
      if(!editorOnly)try{orca.panels.post('map.returned',{})}catch{}
    }catch{resumeUntil=0;warn('open_failed');return '返回地图失败，请检查本机 Orca 和地图入口。'}
    finally{bringing=false}
  }
  orca.commands?.register('returnToMap',()=>back())
  return {
    get mapKey(){return registered},
    get bringing(){return bringing},prepareBot,
    async showEditor(ctx){
      if(!isPanel(ctx))return {ok:false,code:'invalid'}
      const message=await back(true)
      return message?{ok:false,message}:{ok:true}
    },
    leave(input,ctx){
      if(!isEditor(ctx)||!registered)return
      resumeUntil=0
      last={home:registered,position:locationOf(input?.position)}
    }
  }
}
