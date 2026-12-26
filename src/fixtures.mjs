// All examples in the test suite are synthetic. The suite never queries the user's Orca.
import { createRequire } from 'node:module'
const manifest=createRequire(import.meta.url)('../orca-plugin.json')
export const listing=(publisher='812344707')=>({plugins:[{
  pluginKey:publisher+'.astercrew',publisher,name:manifest.name,version:manifest.version,
  status:'running',needsReconsent:false
}]})
export const bot=(id='A',count=1)=>({
  id,name:'助手 '+id,agent:'Codex',paused:false,
  chats:Array.from({length:count},(_,i)=>({session:id+i,id:'chat:orca_session_id:'+id+i,title:'会话 '+id+i,updated:200+i,home:!i})),items:[]
})
export const agent=(session,wid='w',state='done',kind='chat')=>({
  session,pane:'pane-'+session,agent:'Codex',title:'任务 '+session,updated:100,state,wid,kind
})
export const workspace=(wid='w',repo='P')=>({
  wid,name:'工作区 '+wid,repo,repoId:'repo-'+repo,path:'/test/only/'+wid,workspaceKind:'worktree',instance:'instance-'+wid,agents:[]
})
export const sample=(extra={})=>({bots:[bot()],agents:[],spaces:[workspace()],relations:[],warnings:[],...extra})
export function router({closed=false,moved=false,sameName=false,failing='',noFocus=false}={}){
  const calls=[]
  const ignored='MUST_NOT_LEAK'
  const run=async args=>{
    calls.push(args)
    const key=args.slice(0,2).join(' ')
    if(key===failing)throw new Error(ignored)
    switch(key){
      case 'automations list':return {automations:[]}
      case 'bot list':return {bots:[{id:'A',name:'助手 A',agent:'Codex'},...(sameName?[{id:'B',name:'助手 A'}]:[])]}
      case 'bot chats':return args[2]==='open'?{bot:'助手 A',chatId:'chat:orca_session_id:A0',title:null,focused:!noFocus}:
        {bot:'助手 A',chats:[{...bot().chats[0],closed,lastActivityAt:102,lastAssistantMessage:ignored},{id:'chat:Z',closed:true}]}
      case 'bot item':return {botId:'A',items:[{chat:{id:'chat:A0'},title:'复核',number:4,status:'needs_you',body:ignored}]}
      case 'agent list':return {agents:[
        {kind:'chat',title:'示例工作',orcaSessionId:'A0',state:'done',hostId:'local',worktreeId:'home',paneKey:'home1',lastAssistantMessage:ignored},
        {kind:'chat',title:'次要任务',orcaSessionId:'D',state:'working',hostId:'local',worktreeId:'w',paneKey:'p',prompt:ignored},
        {kind:'chat',title:ignored,orcaSessionId:'A0',hostId:'other-host'}]}
      case 'worktree ps':return {worktrees:[
        {worktreeId:'home',bot:'助手 A',botHome:true,hostId:'local',agents:[]},
        {worktreeId:'w',repo:'P',repoId:'repo-P',workspaceKind:'git',displayName:'示例工作区',hostId:'local',path:'/test/only/w',
          worktreeInstanceId:moved?'replacement':'instance-w',agents:[{orcaSessionId:'D',paneKey:'p',hasLivePty:true,address:'term_D',state:'working',prompt:ignored}]},
        {worktreeId:'foreign',repo:ignored,hostId:'local',address:{environment:'remote'}}]}
      case 'orchestration worker-list':return {workers:[{dispatchId:'d1',taskId:'t1',runId:'r1',workerState:'completed',resource:{worktreeId:'w'}}]}
      case 'orchestration task-list':return {tasks:[{id:'t1',title:'演示派工',body:ignored}]}
      case 'orchestration dispatch-show':return {dispatch:{id:'d1',task_id:'t1',creator_orca_session_id:'A0',completed_at:'2026-05-02T08:00:00Z',detail:ignored}}
      case 'terminal switch':return {navigated:!noFocus}
      default:throw new Error('Unexpected test call')
    }
  }
  return {calls,run}
}
export const route={kind:'chat',botId:'A',name:'助手 A',chat:'chat:orca_session_id:A0'}
export const target={kind:'workspace',wid:'w',path:'/test/only/w',instance:'instance-w',workspaceKind:'worktree'}
export const hostRow={id:'worktree:w',kind:'worktree',name:'示例工作区',path:target.path,branch:'test',hostId:null}
