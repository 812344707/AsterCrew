'use strict';
// Labels stay visible without hover. These two independent signals may
// belong to different chats or two turns of a single chat.
function mapStates({running,unread}){
 if(!running&&!unread)return ''
 const live=running?'<span class="state-working">工作中</span>':''
 const fresh=unread?'<span class="state-unread">已完成未读</span>':''
 return `<span class="map-states">${live}${fresh}</span>`
}
// Sequence independent bookmark changes against the latest acknowledged revision.
// Repeated clicks on one pending operation cannot accidentally reverse it.
function createPinQueue(current,save,changed){
 const pending=new Map()
 let tail=Promise.resolve()
 function set(id,op){
  if(pending.has(id))return pending.get(id)
  const job=tail.then(async()=>{
   const desk=current()
   if(!desk?.available||!['add','remove'].includes(op))return {ok:false,code:'invalid'}
   if(desk.pins.includes(id)===(op==='add'))return {ok:true}
   const rev=desk.rev
   const result=await save({op,id,rev})
   // A second panel may have changed the revision. Retry an explicit add only
   // after the host has refreshed the list, never invert an existing mark.
   if(op!=='add'||result?.code!=='stale')return result
   const fresh=current()
   if(!fresh?.available||fresh.rev<=rev)return result
   return fresh.pins.includes(id)?{ok:true}:save({op,id,rev:fresh.rev})
  }).catch(()=>({ok:false,code:'storage'})).finally(()=>{
   pending.delete(id)
   changed()
  })
  tail=job
  pending.set(id,job)
  changed()
  return job
 }
 return {set,has:id=>pending.has(id)}
}
const escapeMapText=s=>String(s??'').replace(/[&<>"']/g,a=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[a]))
// Card tags are sibling buttons. They never inherit the open/drag handler.
function renderMapTags(n,query,all,mask,groups=MapGroups){
 if(mask||!n.tags.length)return ''
 const E=escapeMapText
 const key=query.normalize('NFKC').trim().startsWith('#')?groups.tagCode(query):''
 const active=t=>key===groups.tagCode(t)
 const tags=all?n.tags:groups.visibleTags(n.tags,key,2)
 const chips=tags.map(t=>{
  const label=(active(t)?'取消标签筛选 ':'筛选标签 ')+'#'+t
  return `<button class="map-tag" type="button" data-card-tag="${E(t)}" aria-pressed="${active(t)}" title="${E(label)}" aria-label="${E(label)}"><span>#${E(t)}</span></button>`
 }).join('')
 const more=n.tags.length-tags.length
 return `<div class="card-tags${all?' all-tags':''}" role="group" aria-label="${E(n.label||n.name)}的标签">${chips}${more?`<button type="button" class="map-tag more-tags" data-more-tags="${E(n.id)}" title="查看全部标签" aria-label="查看全部 ${n.tags.length} 个标签">+${more}</button>`:''}</div>`
}
// Live board and map share a single data owner. Keep the responsive dashboard UI isolated.
function createLiveBoard({sidebar,host,request,refresh,returnMap,editOwner,maskChanged,shortcutState,watch}) {
const root=host.attachShadow({mode:'open'})
root.append(document.getElementById('dashTemplate').content.cloneNode(true))
const B=BoardData, $=s=>root.querySelector(s), $$=s=>[...root.querySelectorAll(s)]
const E=escapeMapText
const artwork={
  windows:'M9 4h11a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-2M7 7V5a1 1 0 0 1 1-1h3M4 9h10a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM3 12h12',
  teams:'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 8h5v5H8zM13 11h3v5h-5v-3',
  pencil:'M4 16 16 4q2-2 4 0t0 4L8 20l-5 1ZM14 6l4 4M5 15l4 4',
  inkselect:'M5 3l15 10-7 1-4 7Z',
  inkarrow:'M4 18 20 6M10 5l10 1-1 10',
  inkline:'M4 18 20 6',
  inkbox:'M6 4h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V7q0-3 3-3Z',
  inkdash:'M2 12h4m4 0h4m4 0h4',
  inktext:'M5 7V4h14v3M12 4v16M8 20h8',
  inklock:'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14v3',
  inkunlock:'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM7.5 10V7a4.5 4.5 0 0 1 9 0M12 14v3',
  inkreverse:'M3 8h17l-4-4M21 16H4l4 4',
  inkundo:'M4 4v7h7M4 11q3-6 9-5 8 1 7 13',
  inkredo:'M20 4v7h-7M20 11q-3-6-9-5-8 1-7 13',
  more:'M5 12h.01M12 12h.01M19 12h.01',
  tick:'M5 12l4 4L19 6',
  addBranch:'M6 8v8M9 18c7 0 9-3 9-7M9 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0M14 6h8M18 2v8',
  bookmark:'M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4Z',
  checked:'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M7.5 12l3 3 6-6',
  doubleCheck:'M2 12l4 4L16 6M10 15l3 3 9-10',
  columns:'M3 5h18v14H3zM9 5v14M15 5v14',
  grip:'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01',
  pauseTime:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM10 9v6M14 9v6',
  history:'M3 12a9 9 0 1 0 2-5.6L3 9m0-5v5h5M12 7v5l3 2',
  calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M3 10h18M8 3v4M16 3v4',
  hierarchy:'M4 4h6v6H4zM14 9h6v5h-6zM14 17h6v5h-6zM7 10v9.5h7M7 11.5h7',
  space:'M3 5h18v14H3zM3 9h18M9 9v10',
  robot:'M6 7h12q2 0 2 2v8q0 2-2 2H6q-2 0-2-2V9q0-2 2-2ZM12 3v4M10 3h4M2 12v3M22 12v3M9 12v2M15 12v2',
  find:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  compact:'M5 4l7 6 7-6M5 20l7-6 7 6',
  expand:'M5 9l7-6 7 6M5 15l7 6 7-6',
  order:'M5 4v16l-3-3m3 3 3-3M10 5h11M10 11h8M10 17h5',
  fit:'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5M9 9h6v6H9z',
  plus:'M5 12h14M12 5v14',minus:'M5 12h14',
  home:'M3 11 12 3l9 8M5 9v11h5v-6h4v6h5V9',
  center:'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 2v5m0 10v5M2 12h5m10 0h5M11 12h2',
  eye:'M2 12q10-15 20 0-10 15-20 0M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  expandFrame:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  exitFrame:'M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5',
  hide:'M2 2l20 20M9 5q7-3 13 7l-3 4M5 7l-3 5q7 11 15 6M10 10a3 3 0 0 0 4 4',
  show:'M2 12Q12-3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0Z',
  out:'M6 18 18 6M6 6h12v12',
  arrowUp:'M12 19V5m-7 7 7-7 7 7',
  right:'M9 6l6 6-6 6',left:'M15 6l-6 6 6 6',down:'M6 9l6 6 6-6',x:'M6 6l12 12M18 6 6 18',
  back:'M20 12H4m7-7-7 7 7 7',forward:'M4 12h16m-7-7 7 7-7 7',
  stars:'M10 4Q9 13 2 14q7 1 8 8 1-7 8-8-7-1-8-10Zm8-3q0 4-4 5 4 0 4 4 0-4 4-4-4-1-4-5Z',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 0 1 6 0c0 3-3 2-3 5m0 3h.01',
  folderHeart:'M3 7h18v11q0 2-2 2H5q-2 0-2-2V6q0-2 2-2h4l3 3M12 12c-2-3-7 0 0 5 7-5 2-8 0-5Z',
  refresh:'M20 5v6h-6M4 19v-6h6M5 8a8 8 0 0 1 14-1l1 4M4 13l1 4a8 8 0 0 0 14-1',
  bookmark:'M7 3h10q2 0 2 2v16l-7-4-7 4V5q0-2 2-2Z',
  saved:'M7 3h10q2 0 2 2v16l-7-4-7 4V5q0-2 2-2ZM9 10l2 2 4-4',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  messages:'M6 16l-3 3V6q0-2 2-2h10q2 0 2 2v8q0 2-2 2ZM9 19h9l3 2V9',
  activity:'M2 12h5l3-9 5 18 3-9h4',
  userCheck:'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m10-14a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm3 3 2 2 5-5',
  alert:'M10.5 4.2q1.5-2.6 3 0l8.1 14q1 2.3-1.6 2.3H4q-2.6 0-1.6-2.3ZM12 9v4m0 3.5h.01',
  check:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 12l3 3 5-6',
  branches:'M4 4h6v5H4ZM3 16h6v5H3Zm12 0h6v5h-6ZM7 9v3h11v4M6 12v4',
  branch:'M5 4v10q0 3 3 3h12m-5-5 5 5-5 5',
  bars:'M4 3v17h17M8 15h5M8 10h12M8 5h8',
  cross:'M3 6h3q2 0 4 4l4 6q1 2 4 2h3m-3-3 3 3-3 3M3 18h3q1 0 3-3M14 9l2-3h5m-3-3 3 3-3 3',
  flask:'M9 3h6M10 3v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8',
  pulse:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z',
  send:'M21 3 3 10l8 3 3 8ZM11 13 21 3',
  book:'M12 6Q8 3 2 5v14q5-2 10 1 5-3 10-1V5q-6-2-10 1Zm0 0v14',
  dotted:'M3 7V5h4m3 0h4m3 0h4v3m0 4v3m0 3v1h-4m-3 0h-4m-3 0H3v-3m0-3v-3',
  pie:'M10 3a9 9 0 1 0 11 11H10ZM14 2v8h8a9 9 0 0 0-8-8Z',
  cap:'M2 9l10-5 10 5-10 5ZM6 11v6l6 3 6-3v-6m4-2v7',
  pen:'M15 5l4 4M4 16 17 3q1-1 3 1t1 3L8 20l-5 1Z',
  code:'M8 6l-6 6 6 6m8-12 6 6-6 6M14 4l-4 16',
  books:'M3 4h4v16H3Zm5 0h4v16H8Zm6 2 4-1 4 14-4 1z',
  layers:'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  folder:'M3 8h18v10q0 2-2 2H5q-2 0-2-2V6q0-2 2-2h5l3 4',
  trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  dot:'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 11v5m0-9h.01'
}
function icon(n){
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${artwork[n]||artwork.dot}"/></svg>`
}
$$('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon))
const stamp=(a,bot=false)=>`<i class="stamp${bot?' bot':''}" style="--c:${a.color}">${icon(a.icon)}</i>`
function status(row){
 const s=row.status,labels=mapStates(row)
 const name=labels&&(s==='done'||s==='running')?'':B.states[s]?.[0]||'待核实'
 return `<span class="status ${s}">${name}${labels}</span>`
}
const ask=$('#question'),box=$('#popup'),graphBox=$('#plot'),spot=$('#spot-content')
new MutationObserver(()=>shortcutState()).observe(box,{attributes:true,attributeFilter:['open']})
let input,d,q=B.blank(),result,mask=false,failed=false,page=0,sort='focus',lastId='',busy=false,openView='',action='',saved=[],revision=-1
let prompt='',noticeTimer,diagram,frame,tableCount=8,storing=false
const options=(values,active,txt)=>[{id:'',name:txt},...values].map(x=>`<option value="${E(x.id)}" ${x.id===active?'selected':''}>${E(x.name)}</option>`).join('')
const equal=(a,b)=>Object.keys(B.blank()).every(k=>a[k]===b[k])
const speech=t=>$('#announcement').textContent=t
const count=(n,k=q.kind)=>n+(k==='terminal'?' 个':' 条')+B.unit(k)
let projectFirst=true,deskFirst=false
const addedBots=new Set()
const timerLabels={active:'已启用定时任务',paused:'定时任务已暂停',history:'曾在此工作区运行定时任务'}
function timerMark(state){
 if(!Object.hasOwn(timerLabels,state))return ''
 return `<i class="map-timer tm-${state}" role="img" aria-label="${timerLabels[state]}" title="${timerLabels[state]}">${icon({active:'clock',paused:'pauseTime',history:'history'}[state])}</i>`
}
const createTitle=n=>n.kind==='space'?'新建子分支工作区':'新建一级工作区'
function branchButton(n){
 if(mask||!n.canBranch)return ''
 const title=createTitle(n)
 return `<button type="button" class="new-branch" data-create="${n.id}" title="${title}" aria-label="${title}，${E(n.label)}">${icon('addBranch')}</button>`
}
// Optimistic rendering keeps fast keyboard and drag operations in order.
const surface=sidebar?'panel':'editor'
let stored,writingLayout=false
const edits=[]
function mergeLayout(data){
 if(data&&(!stored||stored.rev<data.rev||stored.unavailable&&!data.unavailable)){
  stored=data
  return true
 }
 return false
}
function preferences(){
 const layout={...stored}
 for(const e of edits){
  if(e.op==='move')layout[e.scope]={...layout[e.scope],[e.id]:[e.x,e.y].map(v=>Math.round(v*10)/10)}
  if(e.op==='group'||e.op==='regroup'){
   const groups=MapTeams.applyGroups(layout.groups?.[e.scope]||[],e.changes||[e])
   layout.groups={...layout.groups,[e.scope]:groups}
   if(e.points)layout[e.scope]=MapTeams.applyPoints(layout[e.scope],e.points)
  }
  if(e.op==='hideTalk')layout[e.scope]=MapTeams.applyPoints(layout[e.scope],[{id:e.id,after:null}])
  if(e.op==='reset')layout[e.scope]={}
  if(e.op==='scope')layout.scope={...layout.scope,[surface]:e.scope}
  if(e.op==='desk')layout.desk={...layout.desk,[surface]:e.mode}
 }
 return {points:scope=>layout[scope]||{},groups:scope=>layout.groups?.[scope]||[],scope:layout.scope?.[surface]||'all',
   compact:(layout.desk?.[surface]||(sidebar?'compact':'hierarchy'))==='compact'}
}
function saveLayout(edit){
 if(mask)return Promise.resolve(false)
 if(!stored||stored.unavailable){toast('布局存储暂不可用，请刷新后再试');return Promise.resolve(false)}
 const done=new Promise(resolve=>edits.push({...edit,resolve}))
 if(!writingLayout)flushLayout()
 return done
}
async function flushLayout(){
 writingLayout=true
 try{
  while(edits.length){
   let result
   const {resolve,...change}=edits[0]
   try{result=await request('layout',{...change,rev:stored.rev})}catch{}
   mergeLayout(result?.layout)
   edits.shift()
   resolve(!!result?.ok)
   if(!result?.ok){
    for(const pending of edits)pending.resolve(false)
    edits.length=0
    if(!host.hidden&&projectFirst)draw()
    if(!mask)toast(({locked:'请先解锁所属方框',stale:'布局已在另一处更新，请重新打开后再试',taken:'有成员已在其他分组中',
     grouped:'请拖动所属分组',name:'已有同名分组，请换个名字',limit:'已达到布局数量上限',missing:'成员已变化，请刷新后核对'})[result?.code]||'未能保存布局，请刷新重试')
    break
   }
  }
 }finally{writingLayout=false}
}
try{window.orca.plugin.on('map.layoutChanged',data=>{
 if(!data||stored&&data.rev<=stored.rev||writingLayout)return
 mergeLayout(data)
 if(!host.hidden&&projectFirst&&d)draw()
})}catch{}
const cardTags=(n,query,all=false)=>renderMapTags(n,query,all,mask)
const shared={icon,E,mapStates,cardTags,dialog,close,detail,branchButton,createDialog,edit:editOwner,workspace:openWorkspace,
  inspect:n=>n.kind==='bot'?showBot(n.id):n.kind==='space'?goMap(n.id):detail(n.id),speech,timerMark,timerLabels,
  toast,watch,openBot,openTalk,markDialog,preferences,saveLayout,mergeLayout,bookmark}
const projectCanvas=createProjectView({...shared,createTitle,request,el:$('#projectView')})
const deskView=createDeskView({...shared,el:$('#overviewView')})
const currentMap=()=>deskFirst?deskView:projectCanvas
function chooseView(project,desk=false){
 close()
 if(projectFirst)currentMap().leave()
 projectFirst=project
 deskFirst=project&&desk
 $('#overviewView').hidden=!deskFirst
 $('#projectView').hidden=!project||deskFirst
 $('#statusView').hidden=project
 $('#overviewTab').setAttribute('aria-pressed',String(project&&!deskFirst))
 $('#deskTab').setAttribute('aria-pressed',String(deskFirst))
 $('#statusTab').setAttribute('aria-pressed',String(!project))
 $('footer').hidden=project
 $('main.wrap').classList.toggle('map-main',project)
 host.classList.toggle('canvas-mode',project)
 $('#engine').hidden=project
 if(project){
  obs.disconnect()
 }
 host.scrollTop=0
}
$('footer').hidden=true
$('main.wrap').classList.add('map-main')
host.classList.add('canvas-mode')
$('#engine').hidden=true
$('#overviewTab').onclick=()=>{chooseView(true);draw()}
$('#deskTab').onclick=()=>{chooseView(true,true);draw();revealAddedBot()}
$('#statusTab').onclick=()=>{chooseView(false);draw()}
const home=()=>projectFirst?(close(),currentMap().home(),host.scrollTop=0):apply(B.blank())
const quick=[
 ['userCheck','等我确认','哪些对话在等我确认？'],
 ['cross','跨项目的 Bot','哪些 Bot 参与了多个项目？'],
 ['clock','3 天没进展','超过 3 天没更新'],
 ['branches','派工分支','查看派工分支'],
 ['dotted','待归属','哪些 Bot 对话还没有归属？']
]
$('#ideas').innerHTML=quick.map(([ico,label,text],i)=>`<button title="${text}" data-idea="${i}">${icon(ico)}${label}</button>`).join('')
function toast(text){
 const el=$('#toast');clearTimeout(noticeTimer)
 if(box.open){
  const notice=$('#modalNotice')
  notice.textContent=text
  if(openView==='create'&&text)notice.scrollIntoView({block:'nearest'})
  return
 }
 el.hidden=false;el.textContent=text
 noticeTimer=setTimeout(()=>el.hidden=true,3500)
}
function setPrompt(t=''){
 prompt=t;ask.value=t;$('#clear').hidden=!t;$('#invalid').hidden=true;$('#invalid').textContent=''
 ask.removeAttribute('aria-invalid')
}
function askQuestion(text){
 const res=B.parse(text,d)
 if(res.error){
  $('#invalid').hidden=false;$('#invalid').textContent=res.error+' 以下保留原结果。'
  ask.setAttribute('aria-invalid','true')
  return
 }
 apply(res.q,text)
}
function close(){
 if(openView==='create'&&busy)return
 if(box.open)box.close()
 $('#pop-body').replaceChildren();$('#pop-title').textContent=''
 lastId='';openView=''
 revealAddedBot()
}
function apply(next,t='',stay=false){
 if(projectFirst)chooseView(false)
 close()
 q=next;page=0;sort='focus';setPrompt(t);draw()
 if(!stay)host.scrollTop=0
}
function filter(k,v,stay=false){
 if(k==='state'&&v==='done'&&q.onlyOpen){toast('当前只看未结束的对话。请先点左侧返回总览。');return}
 const next={...q,[k]:v}
 if(k==='project'&&v==='none')next.cross=false
 if(k==='kind'){
  next.state='all';next.cross=false;next.onlyOpen=false;next.days=0
  next.term='';next.byBot=false;next.chart='map'
  if(v==='chat'&&next.bot==='direct'||v==='direct'&&next.bot&&next.bot!=='direct')next.bot=''
 }
 apply(next,'',stay)
}
function describe(){
 const {rows,bs}=result
 if(!rows.length){
   if(q.cross&&!d.cross.size)return '暂无可核实的跨项目 Bot。只有对话明确归属两个或更多项目时才计入。'
   return '当前范围没有匹配记录。可切换状态、清除筛选，或在团队地图里核对归属。'
 }
 if(q.cross)return `有 <b>${bs.length} 个 Bot</b> 关联多个项目，此处显示 ${count(rows.length)}。只统计归属明确的参与记录，不代表同时运行。`
 if(q.kind==='branch')return `<b>${rows.length} 条派工或子会话</b>，含 ${rows.filter(r=>r.archived).length} 条历史派工。上级只用于展示来源，不重复计数。`
 if(q.days)return `<b>${count(rows.length)}</b> 超过 ${q.days} 天没有更新。${q.onlyOpen?'已排除标记为结束的记录。':''}更新时间无法证明工作受阻。`
 if(q.project==='none')return `有 <b>${count(rows.length)}</b> 未能确认项目。点击详情可在地图中归类，不会移动原对话。`
 if(q.kind==='item'){
  const n=rows.filter(r=>!r.sourceId).length
  return `按待办逐条计数，共 <b>${rows.length} 条</b>，${n} 条未能定位原对话。关联的对话不会重复计入对话总数。`
 }
 if(q.state==='attention')return `有 <b>${count(rows.length)}</b> 等你处理。包括等待输入、受阻或有待确认事项的记录。`
 if(q.state==='unknown')return 'Orca 暂未提供足够的状态信息，不能据此判断是否已完成。'
 if(q.state==='running')return '运行中为 Orca 最近一次报告的状态，不能判断模型在持续计算。'
 if(q.byBot&&q.chart==='bars')return '按机器人分组统计当前记录。没有明确机器人的会话显示为「工作区直属」。'
 if(q.kind==='terminal')return '终端单独统计，不计入对话总数。可定位的活动终端会提供跳转入口。'
 if(d.label(q)!=='团队总览'||prompt)return `共 <b>${count(rows.length)}</b>，其中 ${rows.filter(r=>r.status==='attention').length} 条等我确认，${rows.filter(r=>r.status==='error').length} 条异常。`
 return ''
}
function drawSave(){
 const savedMatch=saved.find(s=>equal(s.q,q))
 const b=$('#save')
 $('#shelf-count').hidden=!saved.length||mask;$('#shelf-count').textContent=mask?'':saved.length
 b.classList.toggle('is-saved',!!savedMatch)
 b.innerHTML=icon(savedMatch?'saved':'bookmark')+'<span>'+(savedMatch?'已保存':'保存看板')+'</span>'
 b.title=q.term?'关键词不写入本机存储，请改用项目、标签和状态筛选':savedMatch?'查看已保存的看板':'保存看板'
 b.setAttribute('aria-label',savedMatch?'已保存':'保存看板')
 b.hidden=mask;$('.shelf').hidden=mask||projectFirst
}
function loading(on){
 const el=$('#step')
 el.disabled=on
 const t=on?'正在刷新':(''+(failed?'上次成功 ':'')+new Date(input.at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})+' · 刷新')
 el.innerHTML=icon('refresh')+`<span>${E(t)}</span>`
 el.setAttribute('aria-label',on?'刷新中':'刷新本机数据')
 projectCanvas.loading(on,t)
 deskView.loading(on)
}
function draw(){
 if(projectFirst){
  drawSave()
  currentMap().update(d,failed)
  return
 }
 result=d.select(q)
 const {rows,counts,ps,bs}=result
 const global=d.label(q)==='团队总览'
 $('#title').textContent=d.label(q)
 $('#back').hidden=global
 $('#rollup').textContent=(global?input.projects.length:ps.length)+' 个项目 · '+(global?input.bots.length:bs.length)+' 个 Bot'
 const warns=[...(failed?['刷新失败，以下为上次成功读取的数据']:[]),...(input.warnings||[])]
 $('#warning').hidden=warns.length===0
 $('#warning').textContent=warns.join(' · ')
 $('#scopes').innerHTML=Object.entries(B.scopes).map(([k,name])=>`<button data-kind="${k}" aria-pressed="${q.kind===k}" title="${name} · 全团队"><span>${name}</span><b>${d.bucket[k].length}</b></button>`).join('')
 $('#summary').innerHTML=describe();$('#summary').hidden=!$('#summary').textContent
 $$('#ideas button').forEach(b=>{
  const preset=B.parse(quick[b.dataset.idea][2],d).q
  b.classList.toggle('chosen',!!preset&&equal(preset,q))
 })
 drawSave()
 const list=['all',...B.primary]
 if(counts.other||q.state==='other'||!list.includes(q.state))list.push('other')
 $('#metrics').style.setProperty('--n',list.length)
 $('#metrics').innerHTML=list.map(k=>{
  const [name,ico]=B.states[k]
  const title=k==='all'?(q.kind==='talk'?'全部对话':'全部'+B.unit(q.kind)):name
  const isActive=q.state===k||(k==='other'&&!list.includes(q.state))
  return `<button class="metric ${k}" data-state="${k}" aria-pressed="${isActive}"><span>${title}</span><strong>${counts[k]||0}</strong><i>${icon(ico)}</i></button>`
 }).join('')
 const secondary=B.sequence.filter(s=>!B.primary.includes(s)&&(counts[s]||q.state===s))
 const sec=$('#other-states')
 sec.hidden=!secondary.length
 sec.innerHTML=secondary.length?'<span>其他状态</span>'+secondary.map(k=>`<button class="${k}" data-state="${k}" aria-pressed="${q.state===k}">${B.states[k][0]} ${counts[k]||0}</button>`).join(''):''
 drawPlot();drawFocus();drawTable()
 speech(d.label(q)+'，'+count(rows.length))
}
function update(snapshot,masked,stale=false,removed=[]){
 const changed=mask!==masked
 input=snapshot;failed=stale;mask=masked
 mergeLayout(snapshot.layout)
 const unread=!!snapshot.desk?.unread?.length
 $('.desk-dot').hidden=!unread
 $('#deskTab').title=unread?'工作区有新完成提醒':'查看标记的工作区与 Bot'
 d=B.init(snapshot,mask)
 if(changed){
  addedBots.clear()
  close();q=B.blank();page=0;setPrompt();$('#toast').hidden=true
  projectCanvas.clear()
  deskView.clear()
  if(projectFirst){
   projectFirst=false;draw();projectFirst=true
   obs.disconnect()
  }
 }
 $('.window-guide').hidden=mask
 $('#shield').innerHTML=icon(mask?'show':'hide')
 $('#shield').title=mask?'显示名称':'隐去名称'
 $('#shield').setAttribute('aria-label',$('#shield').title)
 $('#shield').setAttribute('aria-pressed',String(mask))
 const oldScroll=host.scrollTop
 const field=projectFirst&&$(deskFirst?'#ov-find':'#pc-find')
 const resetTag=field&&removed.some(tag=>B.clean(field.value)===B.clean('#'+tag))
 if(resetTag)field.value=''
 loading(false);draw();syncMarks()
 if(resetTag)field.dispatchEvent(new Event('input'))
 if(openView==='detail'){
  if(d.all.has(lastId))detail(lastId,true)
  else{close();toast('当前记录已不在清单中。')}
 }
 host.scrollTop=oldScroll
}
const empty=(title,txt,reset=true)=>`<div class="blank">${icon('layers')}<b>${E(title)}</b><p>${E(txt)}</p>${reset?'<button data-do="home">返回团队总览</button>':''}</div>`
const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(connect)}
const obs=new ResizeObserver(schedule)

function drawPlot(){
 obs.disconnect();diagram=null
 const rows=result.rows, bran=q.kind==='branch', bars=q.chart==='bars'
 const map=$('.switch [data-chart="map"]')
 map.querySelector('span').textContent=bran?'派工树':'协作图'
 map.setAttribute('aria-label',bran?'派工树':'协作图')
 map.title=bran?'查看派工路径':'查看项目和机器人的关系'
 $$('[data-chart]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.chart===q.chart))
 $('#graph-title').textContent=bars?(q.byBot?'机器人状态分布':'项目状态分布'):bran?'派工路径':q.cross?'跨项目协作':'项目协作图'
 graphBox.classList.toggle('sparse',rows.length<4)
 if(!rows.length){
   graphBox.innerHTML=empty('没有匹配的记录',q.cross?'暂未发现关联多个项目的机器人。':'换一个状态，或放宽项目、Bot 和标签筛选。')
   return
 }
 if(bars){drawBars(rows);return}
 if(bran){drawPaths(rows);return}
 diagram=B.graph(rows)
 const {ps,bs}=diagram
 function node(cell,side){
  const left=side==='project'
  const group=cell.id==='more'
  const entity=group?{color:'#818ba2',icon:'layers',name:'另 '+cell.ids.length+' 个'+(left?'项目':' Bot')}:left?d.project(cell.id):d.bot(cell.id)
  const title=entity.name+' · '+count(cell.n)+(group?'，点击展开':'')
  return `<button class="node ${left?'left':'right'} ${group?'aggregated':''}" style="--c:${entity.color}" data-${side}="${cell.id}" title="${E(title)}" aria-label="${E(title)}">${stamp(entity)}<span class="n">${E(entity.name)}</span><small>${cell.n}</small></button>`
 }
 const notLinked=rows.filter(r=>r.project==='none'&&r.kind==='chat').length
 const cross=B.unique(rows.filter(r=>r.project!=='none'&&d.cross.has(r.bot)).map(r=>r.bot))
 let note=`${icon('dot')}<span>虚线代表待归属或工作区直属记录</span>`
 if(notLinked&&q.project!=='none')note=`${icon('dotted')}<button data-do="unassigned">${notLinked} 条 Bot 对话待归属</button><span>· 可逐条核对</span>`
 else if(cross.length&&!q.cross&&!q.project&&!q.bot&&['talk','chat'].includes(q.kind))note=`${icon('cross')}<button data-do="cross">${cross.length} 个 Bot 跨项目协作</button>`
 else if(q.project==='none')note=`${icon('dot')}<span>点明细可为 Bot 对话指定项目</span>`
 graphBox.innerHTML=`<div class="columns"><span>项目 · ${result.ps.length}${ps.some(p=>p.id==='none')?' ＋ 待归属':''}</span><span>点节点筛选</span><span>机器人 · ${result.bs.length}${bs.some(b=>b.id==='direct')?' ＋ 直属':''}</span></div>
 <div class="flow">
 <svg aria-hidden="true" class="flow-bg"></svg>
 <div class="flow-side">${ps.map(p=>node(p,'project')).join('')}</div>
 <div class="flow-side right">${bs.map(b=>node(b,'bot')).join('')}</div>
 </div><div id="plot-foot">${note}</div>`
 const links=diagram.links
 const hover=el=>{
  const active=links.filter(l=>el&&(el.dataset.bot===l.b||el.dataset.project===l.p))
  for(const node of $$('.node')){
    const linked=active.some(l=>l.b===node.dataset.bot||l.p===node.dataset.project)
    node.classList.toggle('faint',!!el&&!linked);node.classList.toggle('bright',linked)
  }
  $$('.flow .path').forEach((path,i)=>{
    const linked=active.includes(links[i])
    path.classList.toggle('faint',!!el&&!linked);path.classList.toggle('bright',linked)
  })
 }
 $$('.flow .node').forEach(el=>{
  el.onpointerenter=el.onfocus=()=>hover(el)
  el.onpointerleave=el.onblur=()=>hover(null)
 })
 obs.observe($('.flow'))
 schedule()
}
function connect(){
 const svg=$('.flow-bg')
 if(!svg||!diagram||host.hidden)return
 const bounds=svg.getBoundingClientRect()
 svg.innerHTML=diagram.links.map(l=>{
  const a=$('.flow [data-project="'+l.p+'"]').getBoundingClientRect(), b=$('.flow [data-bot="'+l.b+'"]').getBoundingClientRect()
  const x=a.right-bounds.x,y=a.top+a.height/2-bounds.y,X=b.left-bounds.x,Y=b.top+b.height/2-bounds.y,delta=(X-x)*.5
  const color=d.project(l.p)?.color||'#8895ae'
  const dashed=l.p==='none'||l.b==='direct'
  return `<path class="path ${dashed?'soft-link':'verified'}" stroke="${color}" stroke-width="${dashed?Math.min(5,1+Math.sqrt(l.n)*1.1):Math.min(9,2.1+Math.sqrt(l.n)*1.7)}" ${dashed?'stroke-dasharray="5 5"':''} d="M${x},${y} C${x+delta},${y} ${X-delta},${Y} ${X},${Y}"/>`
 }).join('')
}
function drawBars(rows){
 const axis=q.byBot?'bot':'project', groups=new Map()
 for(const r of rows){
  if(!groups.has(r[axis]))groups.set(r[axis],[])
  groups.get(r[axis]).push(r)
 }
 const colors=B.sequence.filter(s=>rows.some(r=>r.status===s))
 const max=Math.max(...[...groups.values()].map(g=>g.length))
 const legend=`<div class="legend">${colors.map(s=>`<button class="${s}" data-state="${s}">${B.states[s][0]}</button>`).join('')}</div>`
 graphBox.innerHTML=legend+'<div class="bar-groups">'+[...groups].sort((a,b)=>b[1].length-a[1].length).map(([id,part])=>{
  const p=d[axis](id)
  const chunks=colors.map(s=>{
    const n=part.filter(r=>r.status===s).length
    const label=E(p.name)+' · '+B.states[s][0]+' '+count(n)
    return n?`<button class="${s}" style="width:${100*n/max}%" aria-label="${label}" title="${label}" data-segment="${id},${s}">${n/max<.065?'':n}</button>`:''
  }).join('')
  return `<div class="bar-group"><button class="bar-name" data-${axis}="${id}" title="${E(p.name)}">${stamp(p)}<span>${E(p.name)}</span></button><div class="track">${chunks}</div><b>${part.length}</b></div>`
 }).join('')+'</div><div id="plot-foot"><button data-do="axis">'+(q.byBot?'按项目分组':'按机器人分组')+'</button><span>· 点色块查看记录</span></div>'
}
function drawPaths(rows){
 const included=new Set(rows.map(x=>x.id)),all=new Set()
 for(let x of rows){
  while(x&&!all.has(x.id)){all.add(x.id);x=d.all.get(x.parent)}
 }
 const pathNode=(x,depth=0)=>{
  const context=!included.has(x.id)
  const children=(d.children.get(x.id)||[]).filter(y=>all.has(y.id))
  const bot=d.bot(x.bot)
  const branch=children.map(y=>pathNode(y,depth+1)).join('')
  return `<li><button data-detail="${x.id}" class="path-node ${context?'context':''}">
   ${stamp(bot,true)}<span><b>${E(x.title)}</b><small>${E(bot.name)}${context?' · 来源':x.archived?' · 历史派工':x.via?' · '+E(x.via):' · 未定位上级'}</small></span>${status(x)}
  </button>${branch?'<ul class="'+(depth>2?'flat-depth':'')+'">'+branch+'</ul>':''}</li>`
 }
 const roots=[...d.all.values()].filter(x=>all.has(x.id)&&!x.parent)
 graphBox.innerHTML='<div class="paths">'+roots.map(x=>`<div class="path-section"><h3>${E(d.project(x.project).name)}</h3><ul>${pathNode(x)}</ul></div>`).join('')+'</div><div id="plot-foot">'+icon('branch')+'虚线框说明来源，不重复计数。</div>'
}
function moreNodes(axis){
 const more=(axis==='project'?diagram.ps:diagram.bs).find(g=>g.id==='more')
 if(!more)return
 const rows=more.ids.map(id=>{
  const entry=d[axis](id), part=result.rows.filter(r=>r[axis]===id)
  const alert=part.filter(x=>x.status==='attention').length
  return `<button data-${axis}="${id}">${stamp(entry,axis==='bot')}<span class="item">${E(entry.name)}<small>${count(part.length)}${alert?' · '+alert+' 条待确认':''}</small></span>${icon('right')}</button>`
 })
 dialog(axis==='project'?'更多项目':'更多机器人','<div class="tree">'+rows.join('')+'</div>',true)
}

function focusList(head,items,more,offer,theme='all'){
 spot.className=theme
 spot.classList.toggle('bot-titles',q.cross&&!q.bot)
 $('#focus-title').innerHTML=E(head)+` <small>${items.length}</small>`
 $('#more').hidden=!items.length
 $('#more').innerHTML=E(offer)+icon('right')
 action=more
 const subset=items.slice(0,4)
 spot.replaceChildren()
 spot.hidden=!items.length
 if(!items.length)return
 const list=document.createElement('div')
 list.className='focus-list-block'
 for(const [i,x] of subset.entries()){
  const row=document.createElement('div'),button=document.createElement('button')
  row.className='focus-list-item-wrapper'
  button.type='button'
  button.className='focus-list-item'
  button.title=x.title+' · '+x.sub
  button.innerHTML='<i class="focus-list-item-indicator">'+(i+1)+'</i>'+
   '<span class="focus-list-item-content-wrapper"><span class="focus-list-item-content">'+
   '<span class="focus-list-item-title"></span><span class="focus-list-item-subtitle"></span></span>'+
   '<span class="focus-list-item-action"><span class="focus-list-item-action-label"></span>'+icon('right')+'</span></span>'
  for(const [field,value] of [['title',x.title],['subtitle',x.sub],['action-label',x.age]]){
   button.querySelector('.focus-list-item-'+field).textContent=value
  }
  button.onclick=x.run
  row.append(button)
  list.append(row)
 }
 spot.append(list)
}
function drawFocus(){
 const {rows,scope}=result
 const alerts=rows.filter(r=>r.status==='attention'),errors=rows.filter(r=>r.status==='error')
 const extra=$('#spot-extra')
 extra.innerHTML=''
 const alt=(tone,t,cmd,ico)=>{extra.innerHTML=`<button class="${tone}" data-do="${cmd}">${icon(ico)}<span>${E(t)}</span>${icon('right')}</button>`}
 if(!rows.length){
   focusList('查看结果',[],'','')
   extra.innerHTML=empty('暂无匹配','换一个状态或查看团队总览。',false)
   return
 }
 if(q.cross&&!q.bot){
  const grouped=result.bs.map(id=>{
    const part=rows.filter(r=>r.bot===id)
    return {title:d.bot(id).name,sub:[...d.coverage.get(id)].map(p=>d.project(p).name).join('、'),age:count(part.length),run:()=>showBot(id)}
  })
  focusList('跨项目 Bot',grouped,'table','看明细')
  alt('all','查看对话明细','table','messages')
  return
 }
 const special=q.days||q.kind==='branch'
 const state=q.state!=='all'?q.state:special?'all':alerts.length?'attention':errors.length?'error':'all'
 const items=state==='all'||state==='other'?rows.slice():rows.filter(r=>r.status===state)
 if(!special)items.sort((a,b)=>b.seen-a.seen)
 const name=q.days?'久未更新':state==='all'?(q.kind==='branch'?'派工与分支':'最近更新'):B.states[state][0]
 const choose=state!==q.state&&!special
 focusList(name,items.map(x=>({
   title:x.attention||x.title,sub:[x.running&&'工作中',x.unread&&'已完成未读',d.project(x.project).name,d.bot(x.bot).name].filter(Boolean).join(' · '),age:B.age(x.age),run:()=>detail(x.id)
 })),choose?state:'table',choose?'查看全部':'看明细',state)
 if(q.kind==='talk'&&q.state==='all'&&!q.days&&!q.project&&!q.bot&&!q.tag&&!q.term){
   const pending=d.bucket.item.filter(x=>x.status==='attention')
   const loose=pending.filter(x=>!x.sourceId)
   if(loose.length)alt('attention',pending.length+' 条待办等你确认，含 '+loose.length+' 条独立待办','pending','userCheck')
   else if(errors.length&&state!=='error')alt('error',errors.length+' 条异常对话需要排查','errors','alert')
   else alt('all','查看全部待办','items','clock')
 }else if(q.state!=='all')alt('all','查看当前范围的 '+count(scope.length),'all','messages')
 else if(errors.length&&state!=='error')alt('error',errors.length+' 条异常记录','errors','alert')
 else if(q.chart!=='bars')alt('all','比较各项目的状态','bars','bars')
 else alt('all',q.kind==='branch'?'查看派工来源':'查看协作图','map','branches')
}
function drawTable(){
 const rows=[...result.rows]
 if(sort==='new')rows.sort((a,b)=>b.seen-a.seen)
 if(sort==='old')rows.sort((a,b)=>(a.seen||Infinity)-(b.seen||Infinity))
 const n=rows.length,pages=Math.max(1,Math.ceil(n/tableCount))
 page=Math.min(Math.max(0,page),pages-1)
 $('#list-heading').textContent=q.kind==='branch'?'分支明细':B.unit(q.kind)+'明细'
 $('#number').textContent=n
 for(const [k,items,label] of [['project',d.projects,'全部项目'],['bot',d.bots,'全部 Bot'],['tag',d.tags.map(t=>({id:t,name:'#'+t})),'全部标签']]){
  const el=$('#pick-'+k)
  const value=k==='tag'?items.find(x=>B.clean(x.id)===B.clean(q.tag))?.id||q.tag:q[k]
  const choices=value&&!items.some(x=>x.id===value)?[...items,{id:value,name:'已失效'}]:items
  // A background snapshot must not close an unchanged native picker.
  if(el.options.length!==choices.length+1||choices.some((x,i)=>el.options[i+1].value!==x.id||el.options[i+1].textContent!==x.name)){
   el.innerHTML=options(choices,value,label)
  }else if(el.value!==value)el.value=value
  el.classList.toggle('active',!!q[k]);el.hidden=mask&&k==='tag'
  el.parentElement.hidden=el.hidden
 }
 const sortText=sort==='new'?' ↓':sort==='old'?' ↑':' ⇅'
 $('#table').innerHTML=n?`<div class="line caption"><span>${B.unit(q.kind)} / 标题</span><span>项目</span><span>机器人</span><span>状态</span><button data-do="sort" title="切换最近更新、最早更新或状态优先">更新于${sortText}</button><span></span></div>`+
 rows.slice(page*tableCount,(page+1)*tableCount).map(x=>{
  const p=d.project(x.project),b=d.bot(x.bot)
  return `<button class="line" data-detail="${x.id}" title="${E(x.title)}"><strong>${x.parent?icon('branch'):''}<span>${E(x.title)}</span></strong><span class="proj" style="--c:${p.color}"><span>${E(p.name)}</span></span><span class="agent">${stamp(b,true)}<span>${E(b.name)}</span></span>${status(x)}<span class="updated">${B.age(x.age)}</span>${icon('right')}</button>`
 }).join(''):empty('没有匹配的记录','可以减少筛选条件。')
 $('#pager').hidden=!n
 $('#pager').innerHTML=`<span>第 ${page*tableCount+1}–${Math.min(n,page*tableCount+tableCount)} 条，共 ${n} 条</span><div class="grow"></div><button class="icon-btn" data-do="prev" aria-label="上一页" ${!page?'disabled':''}>${icon('left')}</button><span>${page+1} / ${pages}</span><button class="icon-btn" data-do="next" aria-label="下一页" ${page+1>=pages?'disabled':''}>${icon('right')}</button>`
}

function dialog(title,html,drawer=false,which='',keep=false){
 const top=keep?box.scrollTop:0
 openView=which
 $('#pop-title').textContent=title
 $('#pop-body').innerHTML=html+'<p id="modalNotice" role="alert"></p>'
 $('#toast').hidden=true
 box.classList.toggle('drawer',drawer)
 if(!box.open)box.showModal()
 if(!keep)box.querySelector('[data-do="close"]').focus({preventScroll:true})
 box.scrollTop=top
}
const entity=(b,kind)=>`<button class="flat" data-solo-${kind}="${b.id}">${stamp(b,kind==='bot')}${E(b.name)}${icon('right')}</button>`
const tagList=tags=>tags.map(t=>`<button class="tag" data-tag="${E(t)}">#${E(t)}</button>`).join('')
function branchLine(x,depth,opened){
 return `<button data-detail="${x.id}" style="--offset:${Math.min(3,depth)*17}px" class="${depth?'subnode':''}" aria-current="${opened===x.id}">${depth?icon('branch'):''}<span class="item">${E(x.title)}<small>${E(d.bot(x.bot).name)} · ${B.age(x.age)}${x.archived?' · 历史':''}</small></span>${status(x)}</button>`
}
function detail(id,keep=false){
 const x=d.all.get(id)
 if(!x)return
 lastId=x.id
 const p=d.project(x.project),b=d.bot(x.bot)
 let top=x
 while(top.parent&&d.all.has(top.parent))top=d.all.get(top.parent)
 function family(row,depth=0){
  return branchLine(row,depth,id)+(d.children.get(row.id)||[]).map(c=>family(c,depth+1)).join('')
 }
 const tree=(top!==x||d.children.has(x.id))?family(top):''
 const tags=B.unique([...p.tags,...b.tags])
 const jump={chat:'打开原对话',terminal:'定位终端',workspace:'打开工作区'}[x.action]
 const about={attention:'等待输入、遇到阻塞，或有待你处理的事项。',running:'Orca 标记为运行中。',unknown:'当前缺少可核实的状态。',error:'Orca 记录到失败或中断，原因请在原处核对。',done:'本轮已结束，关联任务可能仍在继续。'}[x.status]
 const facts=[x.source,x.workspace,x.agent,x.archived?'历史派工':''].filter(Boolean)
 const stampTime=x.seen?new Date(x.seen).toLocaleString('zh-CN',{hour12:false}):'更新时间未知'
 const msg=x.attention&&!x.items.length?x.attention:about
 const isChat=x.kind==='chat'
 dialog(x.kind==='item'?'待办详情':x.kind==='worker'?'派工详情':x.kind==='terminal'?'终端详情':'对话详情',`<div class="details-row">${status(x)}<span class="hint">${E(stampTime)}</span></div>
 <h3 class="lead">${E(x.title)}</h3>
 ${projectFirst?currentMap().note(x.id):''}
 ${timerMark(x.timer)?`<p class="map-timer-note">${timerMark(x.timer)}${x.timer==='active'?'有已启用的定时任务指定在这条对话中运行。':x.timer==='paused'?'指定在这条对话中运行的定时任务已暂停。':'定时任务曾在这里运行。当前没有核实到指向这里的固定任务。'}</p>`:''}
 <div class="details-row">${entity(p,'project')}${entity(b,'bot')}</div>
 <p class="facts">${E(facts.join(' · '))}</p>
 ${msg?`<div class="note"><p>${E(msg)}</p></div>`:''}
 <div class="dlg-actions">
 ${isChat&&!mask?`<button data-do="assign" class="btn">${x.project==='none'?'归类到项目':'调整归属'}</button>`:''}
 ${jump&&!mask?`<button data-do="jump" class="btn primary">${jump} ${icon('out')}</button>`:''}
 </div>
 ${!x.route&&x.kind==='item'?'<p>这条待办未能定位原对话，不能直接跳转。</p>':''}
 ${x.sourceId?`<h3>关联对话</h3><div class="tree">${branchLine(d.all.get(x.sourceId),0,id)}</div>`:''}
 ${x.items.length?`<h3>关联待办 · ${x.items.length}</h3><div class="tree">${d.bucket.item.filter(it=>it.sourceId===x.id).map(it=>branchLine(it,0,id)).join('')}</div>`:''}
 ${tree?`<h3>完整派工分支</h3><p>这里保留筛选范围外的上下级，点击可查看详情。</p><div class="tree">${tree}</div>`:''}
 ${tags.length?`<h3>项目与机器人标签</h3><div class="details-row">${tagList(tags)}</div>`:''}`,true,'detail',keep)
}
function openWorkspace(id){
 if(!id||box.open||host.hidden||!projectFirst)return
 return navigate({id,workspaceOnly:true})
}
function jump(){
 if(openView!=='detail')return
 const row=d.all.get(lastId)
 if(row?.route&&row.action)return navigate({id:row.route},row.id)
}
async function navigate(target,source=''){
 if(busy||mask)return
 busy=true
 const btn=source&&$('[data-do="jump"]')
 if(btn)btn.disabled=true
 const current=()=>!host.hidden&&!mask&&(source?lastId===source&&box.open:!box.open)
 try{
  const ans=await request('open',target)
  if(!current())return
  const msg={chat:'已定位原对话',workspace:'已打开工作区',terminal:'已定位终端',requested:'已请求打开原对话，尚未确认焦点',expired:'目标已变化，请刷新后再试',not_focused:'Orca 未确认跳转，请核对窗口'}
  toast(msg[ans.code]||'无法定位这条记录，请刷新后重试')
 }catch{if(current())toast('未收到跳转确认，请先核对 Orca 窗口')}
 finally{busy=false;if(btn)btn.disabled=false}
}
function openTalk(id){
 if(mask||box.open||!projectFirst||host.hidden)return
 const row=d.all.get(id)
 if(!row||row.archived||!['chat','direct'].includes(row.kind))return
 if(!row.action){detail(id);return}
 return navigate({id,talkOnly:true})
}
function openBot(id){
 if(mask||box.open||!projectFirst||host.hidden)return
 const chats=input.rows.filter(r=>r.kind==='chat'&&r.bot===id&&r.action==='chat'&&!r.archived)
 const main=chats.filter(r=>r.home)
 const row=main.length===1?main[0]:chats.length===1?chats[0]:null
 if(row)return navigate({id:row.id})
 if(d.bot(id))showBot(id)
}
const pinQueue=createPinQueue(()=>!mask&&input?.desk,watch,syncMarks)
function revealAddedBot(){
 if(!addedBots.size||!deskFirst||box.open||host.hidden||mask)return
 const id=[...addedBots].reverse().find(key=>input.desk?.pins.includes(key))
 addedBots.clear()
 if(id)deskView.reveal(id)
}
function syncMarks(){
 let selected=0,visible=0,saving=0
 for(const b of $$('[data-mark],[data-ov-pin],[data-bot-pin]')){
  const {mark,ovPin,botPin}=b.dataset,id=mark||ovPin||botPin
  const pending=pinQueue.has(id)
  b.setAttribute('aria-busy',String(pending))
  if(!mark&&!botPin)continue
  const on=!!input.desk?.pins.includes(id)
  b.setAttribute('aria-pressed',String(on))
  if(botPin){
   b.querySelector('span').textContent=pending?'保存中…':on?'已加入工作区 · 取消标记':'加入工作区'
  }else{
   if(b.dataset.failed===(on?'add':'remove'))b.removeAttribute('data-failed')
   visible++
   if(on)selected++
   if(pending)saving++
   b.querySelector('em').textContent=pending?'保存中':b.hasAttribute('data-failed')?'重试':on?'已选':'加入'
  }
 }
 const summary=$('#mark-status')
 if(summary){
  const note=saving?`${saving} 项保存中…`:'点选自动保存'
  summary.textContent=`当前列表已选 ${selected} / ${visible} · ${note}`
 }
}
async function bookmark(id,op){
 if(mask||pinQueue.has(id))return false
 if(!input.desk?.available){toast('工作区标记暂不可用，请刷新后再试');return false}
 const change=op||(input.desk.pins.includes(id)?'remove':'add')
 const result=change==='read'?await watch({op:change,id,rev:input.desk.rev}):await pinQueue.set(id,change)
 if(result.ok&&!mask&&change!=='read'){
  addedBots.delete(id)
  if(change==='add'&&input.bots.some(b=>b.id===id)){
   addedBots.add(id)
   revealAddedBot()
  }
 }
 if(!result.ok&&!mask){
  const errors={stale:'其他窗口更新了标记，请再选一次',busy:'另一个操作正在保存，请稍后重试',limit:'已达到标记上限，请先取消不再跟进的标记',invalid:'条目已变化，请刷新后再试',storage:'未能确认保存，请刷新核对或点选重试'}
  toast(errors[result.code]||'暂时无法保存，请刷新后再试')
 }
 return result.ok
}
function markDialog(){
 if(mask||!input.desk?.available)return
 dialog('标记工作区和 Bot',`<div class="mark-head"><div class="mark-tabs" role="group" aria-label="标记类型"><button data-pick="space" aria-pressed="true">工作区</button><button data-pick="bot" aria-pressed="false">Bot</button></div><button data-do="close" class="btn primary">完成</button></div>
 <label class="pc-search mark-search">${icon('find')}<input id="mark-search" type="search" autocomplete="off" placeholder="搜索项目、名称或标签" aria-label="搜索项目、名称或标签" maxlength="90"></label>
 <div id="mark-status" role="status"></div><div id="mark-list"></div>`,false,'marks')
 let kind='space'
 const field=$('#mark-search'),list=$('#mark-list')
 list.before($('#modalNotice'))
 function fill(){
  if(mask||openView!=='marks')return
  $('#modalNotice').textContent=''
  const tree=ProjectTree.build(d,7,true,{bots:true})
  const query=B.clean(field.value)
  const matches=OverviewData.bookmarkMatch(tree,query)
  const hits=[...tree.nodes.values()].filter(n=>n.kind===kind&&(!matches||matches(n)))
  list.innerHTML=hits.map(n=>{
   const on=input.desk.pins.includes(n.id)
   const sub=n.kind==='space'?tree.path(n).slice(0,-1).map(x=>x.label).join(' / '):''
   return `<button data-mark="${n.id}" aria-pressed="${on}" title="${E(sub?n.label+' · '+sub:n.label)}">${icon(n.icon)}<span>${E(n.label)}${sub?' <small>'+E(sub)+'</small>':''}${mapStates(n)}</span><em></em>${icon('bookmark')}</button>`
  }).join('')||'<p>没有找到匹配的条目</p>'
  syncMarks()
 }
 for(const tab of $$('[data-pick]'))tab.onclick=()=>{
  if(kind===tab.dataset.pick)return
  kind=tab.dataset.pick
  for(const b of $$('[data-pick]'))b.setAttribute('aria-pressed',String(b===tab))
  field.value='';list.scrollTop=0;fill()
 }
 field.oninput=fill
 list.onclick=async e=>{
  const b=e.target.closest('[data-mark]')
  if(!b||e.detail>1||pinQueue.has(b.dataset.mark))return
  $('#modalNotice').textContent=''
  b.removeAttribute('data-failed')
  const op=b.getAttribute('aria-pressed')==='true'?'remove':'add'
  const ok=await bookmark(b.dataset.mark,op)
  if(!ok&&b.isConnected&&openView==='marks'){
   b.dataset.failed=op
   syncMarks()
  }
 }
 fill();$('[data-pick="space"]').focus({preventScroll:true})
}
function showBot(id){
 const b=d.bot(id),all=d.bucket.talk.filter(r=>r.bot===id)
 const ps=B.unique(all.map(r=>r.project)).map(d.project)
 const pin=!mask&&input.desk?.available&&id!=='direct'?`<button class="btn bot-mark" data-bot-pin="${id}">${icon('bookmark')}<span></span></button>`:''
 dialog(b.name,`${pin}<div class="details-row">${projectFirst?cardTags(b,(deskFirst?$('#ov-find'):$('#pc-find')).value,true):tagList(b.tags)}</div><h3 class="lead">${ps.filter(p=>p.id!=='none').length} 个项目 · ${all.length} 条对话</h3>
 <p>本机全部范围，${all.filter(r=>r.status==='running').length} 条运行中。${b.paused?'该 Bot 已暂停。':''}</p>
 ${ps.map(p=>`<h3>${E(p.name)}</h3><div class="tree">${all.filter(r=>r.project===p.id).map(r=>branchLine(r,0)).join('')}</div>`).join('')}
 <div class="dlg-actions">${!mask&&id!=='direct'?`<button class="btn" data-edit-owner="${id}">${icon('pen')} 标签与归属</button>`:''}<button class="btn primary" data-solo-bot="${id}">只看这个 Bot ${icon('right')}</button></div>`,true)
 if(pin)syncMarks()
}
function help(){
 dialog('本机智能看板',`<p>数据来自此电脑上的 Orca。问题由本地规则解析，不调用外部模型，也不读完整对话。面板内不发送消息。</p>
 <h3>连续查看完成的对话</h3><p>按 ⌥F2 轮流查看已完成未读的对话。Bot 可直接进入具体对话。普通对话会打开所属工作区，请手动选择对话，核对后点绿色对勾确认该工作区的提醒。按 ⌥F1 返回地图。⌥ 是 Option 键，功能键默认调整亮度时可同时按住 fn 或地球键。底栏也提供「下一条未读」和「返回地图」。</p>
 <p>蓝色「工作中」表示当前有任务在运行。绿色「已完成未读」表示有完成提醒尚未确认。两种标签可同时出现。只跟进书签覆盖范围内的新完成提醒。成功切换后仅将目标对话标为已读。</p>
 <h3>试试这些问题</h3><div class="tree">${['哪些对话在等我确认？','按机器人统计工作量','哪些 Bot 对话没有归属？','查看待办','查看派工分支','哪些对话超过三天没有更新？','查看异常'].map(s=>`<button data-question="${s}"><span class="item">${s}</span>${icon('right')}</button>`).join('')}</div>
 <h3>怎样读图</h3><p>上方分类是全团队的总数。全部对话由 Bot 对话与工作区对话组成。派工、关联待办可能指向同一条对话，各分类不能相加。待办按 Bot 和编号计数。终端单独显示。</p>
 <p>状态卡反映当前范围中不同状态的数量。待核实表示缺少充分的状态记录，最近一轮结束并不证明项目已完成。超过指定天数未更新默认排除已结束记录。派工视图含历史记录。</p>
 <p>实线连接可核实的关系。虚线代表未归属或直属工作区，不证明存在项目和 Bot 之间的关系。「跨项目」基于同一 Bot 的不同对话已关联多个项目，不代表任务同时执行。</p>
 <h3>查看和归类</h3><p>点对话可查看归属来源。点跳转按钮可以打开原对话、定位终端或打开工作区。点卡片的 #标签 可以筛选。总览卡片的右键菜单、Bot 详情和「团队地图」都能进入「标签与归属」。手动归类优先，其次为工作区记录，最后为 Bot 默认项目。</p>
 <h3>数据与隐私</h3><p>会话或工作区事件触发合并刷新。待办变更后可手动刷新。自选看板按本机数据重新计算，只保存自定名称和筛选条件。关键词查找不写入存储。不要把敏感信息写入名称或标签。截图前可隐去名称。</p>`,true)
}
function showViews(payload){
 if(!payload?.ok&&payload?.code!=='stale')return
 if(!Number.isSafeInteger(payload.rev)||payload.rev<revision||!Array.isArray(payload.views))return
 saved=payload.views;revision=payload.rev
 drawSave()
}
async function syncViews(){
 if(storing)return
 try{
  const res=await request('views')
  showViews(res)
  if(openView==='shelf')shelf()
 }catch{}
}
async function storeViews(next,action){
 if(storing||mask)return
 if(revision<0){toast('当前无法核实已保存的视图，请稍后再试。');return}
 storing=true
 try{
  const res=await request('saveViews',{views:next,rev:revision})
  showViews(res)
  if(mask)return
  if(!res?.ok){
    if(res?.code==='stale'){shelf();toast('另一个窗口已更新看板，请重新选择。')}
    else toast('看板未保存，请核对名称或稍后重试。')
    return
  }
  if(action==='save'){close();toast('已保存到「我的看板」')}
  else shelf()
 }catch{toast('未收到保存确认，请重新核对。')}
 finally{storing=false}
}
function createDialog(n,path){
 if(mask||busy||box.open||!n?.canBranch)return
 const child=n.kind==='space'
 const base=child?n.branch:n.defaultBranch
 const hint=base||(child?'未识别，请在高级选项指定':'由 Orca 选择')
 dialog(createTitle(n),`<form id="create-workspace" autocomplete="off">
  <p>${child?'所属项目 / 父工作区':'所属项目'}　${E(path)}<br>${child?'基于当前分支：':'基于默认分支：'}<bdi>${E(hint)}</bdi></p>
  <label for="ws-name">工作区名称</label><input id="ws-name" type="text" required maxlength="80" autofocus>
  ${input.desk?.available?'<label class="ws-pin"><input id="ws-pin" type="checkbox" checked>自动加入『工作区』书签跟进</label>':''}
  <details><summary>高级选项</summary>
   <label for="ws-base">基线分支</label><input id="ws-base" type="text" spellcheck="false" placeholder="${E(hint)}">
   <label for="ws-branch">自定义 Git 分支名</label><input id="ws-branch" type="text" spellcheck="false" placeholder="留空按 Orca 默认前缀生成">
  </details>
  <div class="dlg-actions"><button type="button" class="btn" id="ws-stay">仅创建留在地图</button><button type="submit" class="btn primary">创建并进入</button></div>
 </form>`,false,'create')
 const form=$('#create-workspace'),name=$('#ws-name'),stay=$('#ws-stay')
 const closeButton=box.querySelector('[data-do="close"]')
 name.focus()
 async function submit(open){
  if(busy||mask||!form.isConnected||!form.reportValidity())return
  if(!name.value.trim()||name.value.trim().startsWith('-')){toast('请填写工作区名称，开头不能是短横线。');name.focus();return}
  const pin=!!$('#ws-pin')?.checked
  const payload={targetId:n.id,name:name.value.trim(),baseBranch:$('#ws-base').value,branch:$('#ws-branch').value,pin,open}
  const button=open?form.querySelector('[type="submit"]'):stay
  const caption=button.textContent
  const controls=[...form.elements,closeButton]
  busy=true
  for(const el of controls)el.disabled=true
  button.textContent='正在创建…'
  toast('')
  let answer
  try{answer=await request('createWorkspace',payload)}
  catch{answer={code:'uncertain'}}
  finally{
   busy=false
   for(const el of controls)el.disabled=false
   button.textContent=caption
  }
  if(mask||!form.isConnected)return
  if(!answer?.ok){
   const errors={invalid:'请核对工作区名称和 Git 分支名，分支名不能含空格或特殊引用符号。',busy:'正在处理其他操作，请稍后再试。',base:'未识别当前分支，请在高级选项指定基线分支。',expired:'目标已变化或清单不完整，请关闭后刷新。'}
   if(answer?.code==='base'){
    form.querySelector('details').open=true
    $('#ws-base').focus()
   }
   if(errors[answer?.code]){toast(errors[answer.code]);return}
   for(const b of form.querySelectorAll('button'))b.disabled=true
   toast((answer?.code==='unlocated'?'已创建，暂时无法定位新工作区。':'未能确认创建结果。')+'请关闭后刷新地图并核对 Orca，避免重复创建。')
   return
  }
  close()
  const messages=['工作区已创建']
  if(pin&&!answer.pinned)messages.push('未能加入书签')
  if(open&&!answer.opened)messages.push('未确认打开')
  if(!answer.opened){
   if(deskFirst&&deskView.position().compact&&!answer.pinned)messages.push('未标记，可在总览查看')
   else if(!currentMap().reveal(answer.id))messages.push('请刷新查看')
   else if(deskFirst&&deskView.isPreview(answer.id))messages.push('本次临时显示，未加入书签')
  }
  toast(messages.join('，'))
 }
 form.onsubmit=e=>{e.preventDefault();submit(true)}
 stay.onclick=()=>submit(false)
}
function saveDialog(id=''){
 if(mask)return
 const editing=saved.find(s=>s.id===id),filter=editing?.q||q
 if(!editing&&q.term){toast('关键词不保存，请改用项目、Bot、状态或标签筛选。');return}
 const name=editing?.name||d.label(filter)+(filter.chart==='bars'?' · 状态分布':'')
 dialog(editing?'重命名看板':'保存看板',`<form id="save-form">
 <label for="name">看板名称</label><input type="text" id="name" maxlength="48" required autocomplete="off" value="${E(name.slice(0,48))}">
 <p>${E(d.label(filter))} · ${filter.chart==='map'?'关系图':'状态分布'}</p>
 <p>保存本机筛选条件，不保存对话内容。重新打开时按最新数据计算。</p>
 <div class="dlg-actions"><button type="button" class="btn" data-do="${editing?'shelf':'close'}">取消</button><button class="btn primary" type="submit">保存</button></div></form>`,false,'save')
 $('#name').focus();$('#name').select()
 $('#save-form').onsubmit=e=>{
  e.preventDefault()
  const v=$('#name').value.trim()
  if(!v||saved.some(s=>s.id!==id&&s.name===v)){toast('请填写不重复的名称。');return}
  if(!editing&&saved.length>=40){toast('已保存 40 个看板。');return}
  const next=editing?saved.map(s=>s.id===id?{...s,name:v}:s):[{id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8),name:v,q:{...filter}},...saved]
  storeViews(next,editing?'rename':'save')
 }
}
function shelf(){
 if(mask)return
 dialog('我的看板',`<p>保存在本机 Orca，打开时按最新数据重新计算。</p>
 ${revision<0?'<p>还未能读取存储，请稍后再试。</p>':saved.length?saved.map(s=>`<div class="saved"><button class="load" data-load="${s.id}">${icon(s.q.chart==='bars'?'bars':'branches')}<span><b>${E(s.name)}</b><small>${E(d.label(s.q))} · ${count(d.select(s.q).rows.length,s.q.kind)}</small></span></button>
 <button class="flat sq" data-rename="${s.id}" aria-label="重命名看板" title="重命名">${icon('pen')}</button>
 <button class="flat sq" data-remove="${s.id}" aria-label="移除看板" title="移除">${icon('trash')}</button></div>`).join(''):empty('还没有保存的看板','保存后可在这里重新打开。',false)}
 <div class="dlg-actions"><button class="btn" data-do="home">团队总览</button>${saved.some(x=>equal(x.q,q))||q.term?'':'<button class="btn primary" data-do="save">保存当前看板</button>'}</div>`,false,'shelf')
}
function removeView(id){
 const v=saved.find(s=>s.id===id)
 if(v&&!mask)dialog('移除看板',`<p>确定移除「${E(v.name)}」吗？只移除这个保存的视图，对话和项目均会保留。</p>
 <div class="dlg-actions"><button class="btn" data-do="shelf">取消</button><button class="btn danger" data-forget="${id}">确认移除</button></div>`,false,'remove')
}

function setChart(chart){
 q={...q,chart,byBot:chart==='bars'&&q.byBot};draw()
}
function goMap(id){
 close()
 if(projectFirst)currentMap().leave()
 obs.disconnect()
 host.hidden=true
 returnMap(id)
}
function windowHelp(){
 if(mask||busy)return
 const first=sidebar?'点「打开地图标签页」。首次使用请在当前工作区根目录新建或打开 <code>blank.aimap</code>。':'选中当前的 AsterCrew 标签页。'
 dialog('地图独立窗口',
  '<div class="window-steps"><ol><li>'+first+'</li>'+
  '<li>在 Mac 屏幕顶部选 <strong>窗口 → 将标签页移至新窗口</strong>。这一步只移动地图。</li>'+
  '<li>把地图窗口拖到另一块屏幕，或与聊天窗口并排放置。</li></ol>'+
  '<p>想合回去时，选中地图窗口，点「窗口 → 移至主窗口」。</p>'+
  '<div class="dlg-actions"><button type="button" class="btn" data-do="close">'+(sidebar?'取消':'知道了')+'</button>'+
  (sidebar?'<button type="button" class="btn primary" id="open-map-tab">'+icon('out')+'打开地图标签页</button>':'')+
  '</div></div>',false,'window')
 const button=$('#open-map-tab')
 if(!button)return
 button.onclick=async()=>{
  if(busy||mask||openView!=='window')return
  busy=true;button.disabled=true
  let result
  try{result=await request('showEditor')}catch{}finally{busy=false}
  if(!button.isConnected||openView!=='window'||mask)return
  if(result?.ok){close();toast('请在地图标签页选择「窗口 → 将标签页移至新窗口」')}
  else{
   button.disabled=false
   $('#modalNotice').textContent=result?.message||'未能确认打开地图。请在工作区根目录打开 blank.aimap。'
  }
 }
}
const ledger=()=>$('#ledger').scrollIntoView({block:'start'})
const actions={
 home,windowHelp,help:()=>projectFirst?currentMap().help():help(),step:()=>refresh(),save:()=>saved.some(s=>equal(s.q,q))?shelf():saveDialog(),
 shelf:()=>{shelf();syncViews()},close,jump,clear:()=>{setPrompt();ask.focus()},
 errors:()=>filter('state','error'),all:()=>filter('state','all'),
 bars:()=>setChart('bars'),map:()=>setChart('map'),axis:()=>{q={...q,byBot:!q.byBot};draw()},
 cross:()=>apply({...q,cross:true,chart:'map'}),table:ledger,more:()=>action==='table'?ledger():filter('state',action),
 mapPage:()=>goMap(),assign:()=>{if(!mask)goMap(lastId)},
 unassigned:()=>apply({...q,kind:'chat',project:'none',cross:false}),
 items:()=>apply({...B.blank(),kind:'item'}),pending:()=>apply({...B.blank(),kind:'item',state:'attention'}),
 privacy:()=>{maskChanged(!mask);update(input,!mask,failed)},
 nextUnread:async()=>{
  if(mask||busy||box.open)return
  try{
   const result=await request('nextUnread')
   if(result?.message)toast(result.message)
   else if(!result?.ok)toast('未能确认跳转，已保留未读')
  }catch{toast('未能确认跳转，请刷新核对')}
 },
 sort:()=>{sort=sort==='new'?'old':sort==='old'?'focus':'new';page=0;drawTable()},
 prev:()=>{page--;drawTable();ledger()},next:()=>{page++;drawTable();ledger()}
}
root.addEventListener('click',e=>{
 const el=e.target.closest('button')
 if(!el||el.disabled||!input)return
 const v=el.dataset
 if(v.do&&Object.hasOwn(actions,v.do))actions[v.do]()
 else if(v.idea!=null)askQuestion(quick[+v.idea][2])
 else if(v.question)askQuestion(v.question)
 else if(v.kind)filter('kind',v.kind)
 else if(v.state)filter('state',v.state===q.state?'all':v.state)
 else if(v.chart)setChart(v.chart)
 else if(v.segment){
   const [part,state]=v.segment.split(',')
   apply({...q,[q.byBot?'bot':'project']:part,state})
 }else if(v.detail)detail(v.detail)
 else if(v.project==='more'||v.bot==='more')moreNodes(v.project?'project':'bot')
 else if(v.project)filter('project',q.project===v.project?'':v.project)
 else if(v.bot){
  if(q.cross&&v.bot!=='direct')showBot(v.bot)
  else filter('bot',q.bot===v.bot?'':v.bot)
 }else if(v.soloProject)apply({...B.blank(),project:v.soloProject})
 else if(v.soloBot)apply({...B.blank(),bot:v.soloBot})
 else if(v.botPin&&!mask&&e.detail<2)bookmark(v.botPin,el.getAttribute('aria-pressed')==='true'?'remove':'add')
 else if(v.cardTag&&!mask&&projectFirst){
  if(box.open)close()
  const search=deskFirst?$('#ov-find'):$('#pc-find')
  const query='#'+v.cardTag
  search.value=B.clean(search.value)===B.clean(query)?'':query
  search.dispatchEvent(new Event('input'))
  if(!root.activeElement){
   const tag=$$((deskFirst?'#overviewView':'#projectView')+' [data-card-tag]').find(t=>t.dataset.cardTag===v.cardTag)
   tag?.focus({preventScroll:true})
  }
  speech(search.value?'已筛选标签 '+search.value:'已取消标签筛选')
 }else if(v.moreTags&&!mask&&projectFirst){
  const n=[...d.bots,...d.projects].find(item=>item.id===v.moreTags)
  if(n)dialog(n.name+' · 全部标签',cardTags(n,(deskFirst?$('#ov-find'):$('#pc-find')).value,true))
 }else if(v.editOwner&&!mask){close();editOwner(v.editOwner)}
 else if(v.tag)apply({...B.blank(),tag:v.tag})
 else if(v.load){
  const s=saved.find(x=>x.id===v.load)
  if(s&&!mask)apply({...s.q})
 }else if(v.rename)saveDialog(v.rename)
 else if(v.remove)removeView(v.remove)
 else if(v.forget&&!mask)storeViews(saved.filter(s=>s.id!==v.forget),'remove')
})
$('#ask').addEventListener('submit',e=>{e.preventDefault();askQuestion(ask.value.trim())})
ask.oninput=()=>{$('#clear').hidden=!ask.value;$('#invalid').hidden=true;ask.removeAttribute('aria-invalid')}
ask.onkeydown=e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();setPrompt();ask.blur()}}
for(const k of ['project','bot','tag'])$('#pick-'+k).onchange=e=>filter(k,e.target.value,true)
let startedOutside=false
const outside=e=>{
 const b=box.getBoundingClientRect()
 return e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom
}
box.addEventListener('pointerdown',e=>startedOutside=outside(e))
box.addEventListener('click',e=>{if(e.target===box&&startedOutside&&outside(e))close()})
box.addEventListener('cancel',e=>{e.preventDefault();close()})
root.addEventListener('keydown',e=>{
 if(e.isComposing||box.open||e.ctrlKey||e.metaKey||e.altKey||e.defaultPrevented||/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName))return
 if(e.key==='/'){e.preventDefault();if(projectFirst)currentMap().focus();else{ask.focus();ask.select()}}
 if(e.key==='Escape'){if(projectFirst)currentMap().back();else home()}
})
function placeholder(){
 ask.placeholder=innerWidth<580?'试问「哪些对话等我确认」':'查询本机数据，比如「哪些对话在等我确认？」'
}
placeholder()
window.addEventListener('resize',placeholder)
try{window.orca.plugin.on('map.viewsChanged',msg=>{if(msg?.rev!==revision&&!host.hidden)syncViews()})}catch{}
return {
 update,loading,toast,
 hasDialog:()=>box.open,
 position:rowId=>projectFirst?currentMap().position(d?.all.get(rowId)?.bot):{tab:'status'},
 show(snapshot,masked,stale,resume){
  host.hidden=false
  if(resume&&!masked){
   chooseView(resume.tab!=='status',resume.tab==='desk')
   if(projectFirst)currentMap().restore(resume)
  }
  update(snapshot,masked,stale)
  syncViews()
 }
}
}


if(typeof module!=='undefined')module.exports={mapStates,createPinQueue,renderMapTags}
