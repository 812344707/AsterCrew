(() => {
  'use strict'
  const $=id=>document.getElementById(id)
  const {build,names,kinds}=MapGroups
  const bridge=window.orca?.plugin
  const demo=location.protocol==='file:' && typeof bridge?.request!=='function'
  const labels={owners:'从属关系',projects:'项目',bots:'Bot',branches:'对话分支',spaces:'工作区'}
  const statuses={all:'全部',...names}
  const core=['all','attention','running','error']
  const actions={chat:'打开原对话',terminal:'定位终端',workspace:'打开工作区'}
  const colors=['var(--blue)','var(--green)','#9762c6','#c37d39','#3d8bb5','#be608a']
  const svgNS='http://www.w3.org/2000/svg'
  const paths={
    tag:'M3 3h9l9 9a2 2 0 0 1 0 3l-6 6a2 2 0 0 1-3 0L3 12ZM9 7.5A1.5 1.5 0 1 1 6 7.5a1.5 1.5 0 1 1 3 0Z',
    hide:'M2 2l20 20M9 5q7-3 13 7l-3 4M5 7l-3 5q7 11 15 6M10 10a3 3 0 0 0 4 4',
    show:'M2 12Q12-3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0Z',
    refresh:'M21 4v6h-6M3 20v-6h6M21 10A9 9 0 0 0 4 8M3 14a9 9 0 0 0 17 2',
    help:'M22 12a10 10 0 1 1-20 0a10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 5 2l-2 2v1M12 17v.1',
    team:'M7 4h10v6H7zM12 10v4M5 17v-3h14v3M2 17h6v4H2zM16 17h6v4h-6z',
    list:'M8 5h13M8 12h13M8 19h13M3 5h.3M3 12h.3M3 19h.3',
    fit:'M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6',
    bot:'M12 3v4M6 7h12q2 0 2 2v9q0 2-2 2H6q-2 0-2-2V9q0-2 2-2ZM9 12v2M15 12v2M2 12v3M22 12v3',
    project:'M2.5 6q0-2 2-2H10l2 3h7.5q2 0 2 2v9q0 2-2 2h-15q-2 0-2-2ZM3 10h18',
    thread:'M6 8V16M9 17C17 17 18 13 18 8M9 5a3 3 0 1 1-6 0a3 3 0 0 1 6 0ZM9 19a3 3 0 1 1-6 0a3 3 0 0 1 6 0ZM21 5a3 3 0 1 1-6 0a3 3 0 0 1 6 0Z',
    arrow:'M6 18 18 6M6 6h12v12',back:'M20 12H4M10 6l-6 6 6 6',close:'M5 5l14 14M19 5 5 19',
    minus:'M5 12h14',plus:'M5 12h14M12 5v14',forward:'m9 5 7 7-7 7',info:'M22 12a10 10 0 1 1-20 0a10 10 0 0 1 20 0ZM12 7v.2M12 11v6'
  }
  function svg(tag,attrs) {
    const node=document.createElementNS(svgNS,tag)
    for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v)
    return node
  }
  function icon(name,size=17){
    const el=svg('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})
    el.append(svg('path',{d:paths[name]}))
    return el
  }
  function el(tag,cls='',text=''){
    const x=document.createElement(tag)
    if(cls)x.className=cls
    if(text!=='')x.textContent=String(text)
    return x
  }
  const span=(s,cls='')=>el('span',cls,s)
  function btn(cls,title,f,face){
    const b=el('button',cls)
    b.type='button'
    b.title=title
    b.setAttribute('aria-label',title)
    b.addEventListener('click',f)
    if(face)b.append(face)
    return b
  }
  function badge(r){
    const original=span(names[r.status]||names.unknown,'badge '+r.status)
    if(!r.running&&!r.unread)return original
    const strip=span('','map-states')
    if(r.status!=='running'&&r.status!=='done')strip.append(original)
    if(r.running)strip.append(span('工作中','state-working'))
    if(r.unread)strip.append(span('已完成未读','state-unread'))
    return strip
  }
  const clock=t=>new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
  const when=t=>!t?'未知':new Date(t).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})+' '+clock(t)
  const included=r=>!r.archived
  let input,base,projection,world,loading=false,busy=false,toastTimer,debounce,dirty=false,failed=false,returnTarget
  const view={mode:'owners',status:'all',query:'',tag:'',editing:'',mask:false,focus:'',detail:'',page:0,layout:null,expanded:new Set(),collapsed:new Set(),unfolded:new Set()}
  const transform={x:0,y:0,z:1}
  const narrow=()=>view.layout==='list'||(!view.layout && $('canvas').parentElement.clientWidth<(view.mode==='owners'?680:760))
  const title=(b,v)=>{b.title=v;b.setAttribute('aria-label',v)}
  const toggle=(b,on)=>b.setAttribute('aria-pressed',String(on))
  const connected=!demo&&typeof bridge?.request==='function'
  let editor=connected&&typeof window.orca?.document?.session==='function'
  let sidebar=connected&&!editor
  let entry,registering,registered=false,resume=null
  function registerMap(){
    if(!editor||registered)return
    if(!registering)registering=bridge.request('map.entry',{},{timeoutMs:15000}).then(address=>{
      // Some host builds also expose a document bridge in a sidebar.
      if(address?.sidebar){editor=false;sidebar=true}
      registered=!!address?.ok
      return address
    }).catch(()=>null).finally(()=>{registering=null})
    return registering
  }
  function applyCreated(snapshot){
    if(!input||input.at<=snapshot.at){input=snapshot;failed=false}
    if(atBoard())board.update(input,view.mask,failed)
  }
  const request=async (name,input={})=>{
    if(name==='nextUnread'){
      if(demo||view.mask||busy||!atBoard())return {ok:false,message:'当前无法跳转'}
      busy=true
      try{
        if(editor)await registerMap()
        if(view.mask||!atBoard()||board.hasDialog())return {ok:false,message:'已暂停跳转'}
        return await bridge.request('map.nextUnread',{position:board.position()},{timeoutMs:30000})
      }finally{busy=false}
    }
    if(name==='createWorkspace'){
      if(demo||view.mask||busy||!atBoard())return {ok:false,code:'busy'}
      busy=true
      try{
        if(input.open&&editor)await registerMap()
        if(view.mask||!atBoard())return {ok:false,code:'expired'}
        const result=await bridge.request('map.createWorkspace',
          {...input,position:board.position()},{timeoutMs:120000})
        if(result?.snapshot)applyCreated(result.snapshot)
        return result
      }finally{busy=false}
    }
    if(name==='open'&&(editor||sidebar)){
      const send=()=>{
        const position=atBoard()?board.position(input.id):{tab:view.mode}
        return bridge.request('map.open',sidebar||registered?{...input,position}:input,{timeoutMs:30000})
      }
      return sidebar||registered?send():registerMap().then(send)
    }
    return bridge.request('map.'+name,input,{timeoutMs:30000})
  }
  let board=null
  const atBoard=()=>board&&!$('dashHost').hidden
  let startBoard=editor||sidebar
  let pageLeft=false
  function shortcutState(capture=false){
    if(!bridge||demo||pageLeft)return
    const state={masked:view.mask,focused:!document.hidden&&document.hasFocus(),
      blocked:!document.hidden&&!!($('orgEditor').open||atBoard()&&board.hasDialog())}
    if(capture&&registered&&!view.mask&&!state.blocked)state.position=atBoard()?board.position():{tab:view.mode}
    bridge.request('map.shortcutState',state).catch(()=>{})
  }
  function releaseShortcuts(){
    if(!bridge||demo)return
    pageLeft=true
    bridge.request('map.shortcutState',{closed:true}).catch(()=>{})
  }
  function changeMask(value){
    view.mask=value
    shortcutState()
    view.tag=''
    view.query=$('query').value=''
    dismiss()
    org.clear()
    if(value){
      $('tagList').replaceChildren()
      $('paper').replaceChildren()
      $('outline').replaceChildren()
    }
  }
  function editOwner(id){
    if(!input||view.mask||!atBoard())return
    projection=build(input,view)
    if(!projection.entities.has(id)){board.toast('当前条目已变化，请刷新后再试');return}
    org.edit(id)
  }
  function showMap(id){
    document.body.classList.remove('onBoard')
    if(id){
      resetGroup()
      view.mode='owners'
      view.status='all'
      view.tag=''
      view.query=$('query').value=''
      view.layout=null
    }
    paint()
    if(id)showDetails(id)
  }
  function enterBoard(){
    if(!input||demo||!bridge)return
    if(view.editing){toast('请先保存或关闭标签设置');return}
    dismiss()
    try{
      if(!board)board=createLiveBoard({sidebar,host:$('dashHost'),request,refresh:()=>reload(true),returnMap:showMap,editOwner,maskChanged:changeMask,shortcutState,watch})
      document.body.classList.add('onBoard')
      board.show(input,view.mask,failed,resume)
      resume=null
    }catch{
      $('dashHost').hidden=true
      document.body.classList.remove('onBoard')
      paint()
      toast('智能看板加载失败，已保留地图视图')
    }
  }
  $('openDash').onclick=enterBoard
  async function watch(payload){
    if(busy||view.mask||demo)return {ok:false,code:'busy'}
    busy=true
    try{
      const result=await request('watch',payload)
      if(result?.ok&&result.snapshot){
        if(!input||input.at<=result.snapshot.at)input=result.snapshot
        else if(input.desk?.rev<result.snapshot.desk.rev)input={...input,desk:result.snapshot.desk}
        if(atBoard())board.update(input,view.mask,failed)
        return {ok:true}
      }
      if(result?.code==='stale')await reload(true)
      return {ok:false,code:result?.code}
    }catch{return {ok:false,code:'storage'}}
    finally{busy=false}
  }
  const tints=new Map()
  const org=createOwners({el,span,btn,icon,rowCard,paint,dismiss,toast,view,projected:()=>projection,saveMeta,
    ready:()=>input?.orgAvailable!==false,demo,
    organized:(message,removed)=>{
      if(atBoard()){board.update(input,view.mask,failed,removed);board.toast(message)}
      else{paint(true);toast(message)}
    }})
  new MutationObserver(()=>shortcutState()).observe($('orgEditor'),{attributes:true,attributeFilter:['open']})
  async function saveMeta(update){
    if(busy)return {ok:false,code:'busy'}
    busy=true
    try{
      if(demo){
        const e=(update.kind==='bot'?input.bots:input.projects).find(x=>x.id===update.id)
        if(!e||MapGroups.descendants(e.id,projection.entities).has(update.parent))return {ok:false,code:'cycle'}
        Object.assign(e,{tags:update.tags,project:update.project,parent:update.parent,rev:update.rev+1})
        return {ok:true}
      }
      const result=await request('organize',update)
      if(result.ok)input=result.snapshot
      return result
    }catch{return {ok:false,code:'storage'}}
    finally{busy=false}
  }
  function tint(g){
    const key=g.id
    if(!tints.has(key)) tints.set(key,colors[tints.size%colors.length])
    return tints.get(key)
  }
  function toast(message){
    clearTimeout(toastTimer)
    $('toast').textContent=message
    $('toast').hidden=false
    toastTimer=setTimeout(()=>{$('toast').hidden=true},3300)
  }
  function dismiss(restore=false){
    view.detail=''
    view.editing=''
    if($('orgEditor').open){
      $('orgEditor').close()
      $('orgEditor').replaceChildren()
      $('orgEditor').setAttribute('aria-label','标签与归属')
    }
    $('details').replaceChildren()
    $('details').hidden=true
    document.querySelectorAll('.selected').forEach(n=>n.classList.remove('selected'))
    if(restore && returnTarget?.isConnected) returnTarget.focus({preventScroll:true})
    returnTarget=null
  }
  function resetGroup(){
    view.focus=''
    view.page=0
    view.expanded.clear()
    view.collapsed.clear()
    view.unfolded.clear()
    $('outline').scrollTop=0
    dismiss()
  }
  function filter(key){
    view.status=key
    resetGroup()
    paint()
  }
  function clearFilters(){
    view.query=$('query').value=''
    view.tag=''
    org.resetSelection()
    filter('all')
  }
  function focusGroup(g){
    resetGroup()
    view.focus=g?.id||''
    paint()
  }
  function isClosed(g){
    return view.collapsed.has(g.id) || (narrow()&&!view.focus&&view.status==='all'&&!view.query&&projection.groups.length>6&&
      !g.attention&&!g.running&&!g.rows.some(r=>r.status==='error')&&!view.unfolded.has(g.id))
  }
  function collapse(g){
    const s=view.collapsed
    if(isClosed(g)){s.delete(g.id);view.unfolded.add(g.id)}
    else s.add(g.id)
    paint()
  }
  function expand(g){
    if(!narrow()&&g.roots.length>8){focusGroup(g);return}
    view.expanded.add(g.id)
    paint()
  }
  async function openRow(row){
    if(busy)return
    if(view.mask){toast('名称已隐藏，跳转已暂停');return}
    if(!row.action){showDetails(row.id);return}
    if(demo){toast('这是虚构示例，未打开真实'+({chat:'对话',terminal:'终端',workspace:'工作区'})[row.action]);return}
    busy=true
    try {
      const result=await request('open',row.action==='workspace'?{id:row.id,workspaceOnly:true}:{id:row.id})
      const messages={chat:'已定位原对话',requested:'已请求 Orca 打开原对话，尚未确认焦点',terminal:'已定位终端',
        workspace:'已打开工作区',expired:'当前目标无法唯一定位，请刷新后重试',
        not_focused:'Orca 未确认跳转，请检查窗口',invalid:'无法定位该节点，请刷新后重试'}
      toast(messages[result.code]||'打开失败，请刷新后重试')
    } catch{toast('没有收到跳转结果，请检查 Orca')}
    finally{busy=false}
  }
  async function assign(r,project){
    if(busy)return
    busy=true
    try {
      if(demo){
        const prior=base.rows.find(x=>x.id===r.id)
        const target=input.rows.find(x=>x.id===r.id)
        target.project=project||prior.project
        target.manual=!!project
        target.source=project?'手动归类':'示例初始归类'
      } else {
        const result=await request('assign',{id:r.id,project})
        if(!result.ok){toast('归类未保存，请刷新后重试');return}
        input=result.snapshot
      }
      resetGroup()
      paint()
      toast(demo?'已更新示例，重新打开后会复原':'已更新地图归类，原对话保持原位')
    }catch{toast('未确认归类结果，请刷新核对')}
    finally{busy=false}
  }
  function showDetails(id,keep=false){
    if(view.editing)dismiss()
    const box=$('details')
    const r=projection?.all.get(id)
    if(id!=='help'&&!r){dismiss();return}
    // Resizing the map or polling Orca can repaint the same open detail panel.
    const draft=keep&&view.detail===id?box.querySelector('select[data-draft]')?.value:undefined
    if(!keep&&!view.detail)returnTarget=document.activeElement
    view.detail=id
    document.querySelectorAll('[data-row]').forEach(n=>n.classList.toggle('selected',n.dataset.row===id))
    const previous=keep?box.scrollTop:0
    box.replaceChildren()
    box.hidden=false
    const line=el('div','between')
    const close=btn('square','关闭详情',()=>dismiss(true),icon('close'))
    line.append(span(r?(r.archived?'历史派工':kinds[r.kind]):'快速上手'),close)
    box.append(line)
    if(!r){
      const sections=[
        ['从属关系','先选项目，再点 Bot 查看对应的对话和任务。同一个 Bot 可以通过不同的对话出现在多个项目下。工作区直属表示这条记录没有明确的 Bot 归属。'],
        ['设置标签和上级','点项目或 Bot 旁的标签图标，可添加标签、设置上级和默认项目。点顶部标签筛选。默认项目仅补充未归类的对话和事项。'],
        ['从需要你处理的任务开始','点击「等我确认」，查看被阻塞、等待输入或有待你处理事项的节点。对话回复结束后，相关待办可能仍然开放。'],
        ['按归属查找','项目按工作区或手动归类分组，Bot 按所属助手分组。没有 Bot 归属的会话集中在「直接工作区」。'],
        ['区分两类分支','对话分支只连有来源记录的派工和子会话，包含历史派工。工作区树按父子工作区连线，点工作区名称直接打开，点信息图标看其中的会话和终端。'],
        ['进入原位置','工作区及可定位到工作区的对话支持单击直达。Bot 对话按标识定位，部分终端可直接聚焦。隐去名称时暂停跳转。'],
        ['查看与搜索','点加减号收放，拖动画布平移，触控板双指平移，按住 ⌘ 或 Ctrl 滚动缩放。按 0 适应画布，按 / 搜索，按 Esc 返回。'],
        ['状态与隐私','运行中表示 Orca 记录的状态，已结束表示本轮执行结束。未取得状态会显示待核实。眼睛按钮隐藏名称和标题，适合演示。'],
        ['数据范围',demo?'这是虚构数据预览。归类只在本页面生效，所有跳转均为模拟。':'读取本机清单与派工关系，按事件刷新，可手动更新。手动归类仅保存在本插件中，不移动工作区，不修改原对话。']
      ]
      box.append(el('h2','','AsterCrew · AI 星图'))
      for(const [h,p] of sections)box.append(el('h3','',h),el('p','',p))
    }else{
      box.append(el('h2','',r.title),badge(r))
      if(r.attention&&!r.itemInfo?.length) box.append(el('div','prompt',r.attention))
      const dl=el('dl')
      for(const [label,value] of [
        ['所属 Bot',projection.bots.get(r.bot)],['项目',projection.projects.get(r.project)||'待归类'],
        ['工作区',r.workspace],['执行端',r.agent],['归属依据',r.source],['关联待办',r.itemInfo?.length?'':r.items?.map(n=>'#'+n).join('、')],
        ['最近更新',when(r.seen)]
      ]) if(value)dl.append(el('dt','',label),el('dd','',value))
      box.append(dl)
      if(!view.mask){
        for(const key of [r.project,r.bot]){
          const owner=projection.entities.get(key)
          if(!owner)continue
          const links=el('div','detailTags')
          links.append(org.editButton(owner),span(owner.name,'clip'))
          if(owner.tags.length)links.append(org.tagLine(owner))
          box.append(links)
        }
      }
      if(r.itemInfo?.length){
        box.append(el('h3','','关联待办 · '+r.itemInfo.length))
        for(const item of r.itemInfo){
          const entry=el('div','item')
          entry.append(span('#'+item.number+' '+(item.status==='snoozed'?'已暂缓':names[item.status]||'待核实'),'badge '+item.status),span(item.title))
          box.append(entry)
        }
      }
      const parent=projection.all.get(r.parent)
      const children=projection.children.get(id)||[]
      if(parent || children.length)box.append(el('h3','','关联分支'))
      function jumpTo(linked,relation,member=false){
        const state=member?badge(linked):null
        const label=relation+' · '+linked.title
        const button=btn('link',state?state.textContent+' · '+label:label,()=>showDetails(linked.id),span(label))
        if(state)button.prepend(state)
        box.append(button)
      }
      if(parent)jumpTo(parent,r.kind==='space'?'上级工作区':r.via==='子会话'?'上级会话':'派工来源')
      for(const c of children)jumpTo(c,c.via==='派工'?'下级任务':c.via)
      if(r.kind==='space'){
        box.append(el('h3','','工作区内的节点 · '+r.members.length))
        if(!r.members.length)box.append(el('p','','未匹配到开放会话或终端。'))
        for(const id of r.members){
          const member=projection.all.get(id)
          if(member)jumpTo(member,kinds[member.kind],true)
        }
      }
      if(r.kind==='chat'&&projection.projects.size&&!view.mask){
        box.append(el('h3','','在地图中归类'))
        const tools=el('div','tools')
        const select=el('select')
        select.setAttribute('aria-label','选择归属项目')
        select.add(new Option(demo?'恢复示例归类':'自动判断',''))
        for(const [id,name] of projection.projects) select.add(new Option(name,id))
        select.value=r.manual?r.project:''
        if(draft!==undefined&&(draft===''||projection.projects.has(draft))){
          select.value=draft
          select.dataset.draft='true'
        }
        select.addEventListener('change',()=>{select.dataset.draft='true'})
        const save=btn('secondary','应用项目归类',()=>assign(r,select.value),'应用')
        tools.append(select,save)
        box.append(tools,el('p','short','仅调整地图显示，不移动原对话。'))
      }
      if(r.action&&!view.mask){
        const label=actions[r.action]
        const go=btn('primary',label,()=>openRow(r),label)
        go.append(icon('arrow',15))
        box.append(go)
        if(r.action==='workspace')box.append(el('p','short','只能定位到工作区，需在其中选择会话。'))
        if(demo)box.append(el('p','short','虚构示例，点击只做演示。'))
      }else box.append(el('div','prompt',r.kind==='item'?'原对话未定位，可在该 Bot 的待办中核对。':'缺少可验证的本机跳转目标。'))
    }
    box.scrollTop=previous
    if(!keep) close.focus({preventScroll:true})
  }
  const directWorkspace=r=>!view.mask&&r?.action==='workspace'&&['space','direct'].includes(r.kind)
  function rowCard(r,list=false){
    const block=el('div',(list?'line':'node')+(view.detail===r.id?' selected':''))
    block.dataset.row=r.id
    const direct=directWorkspace(r)
    const state=badge(r)
    const label=btn('label',r.title+' · '+state.textContent+(direct?' · 打开工作区':' · 查看详情'),()=>direct?openRow(r):showDetails(r.id))
    const sub=el('span','sub')
    const parts=[projection.thread && !projection.spaceMode && r.via?r.via:'',projection.subtitle(r)].filter(Boolean)
    sub.append(state,span(parts.join(' · '),'clip'))
    label.append(el('b','',r.title),sub)
    block.append(label)
    const arrow=!direct&&r.action&&!view.mask
    const action=arrow?actions[r.action]:'查看详情'
    block.append(btn('square',action+' · '+r.title,()=>arrow?openRow(r):showDetails(r.id),icon(arrow?'arrow':'info',15)))
    return block
  }
  function groupCard(g,list=false,summary=false){
    const block=el('div',list?'line':summary?'summary':g.head?'group thread':'group')
    block.style.setProperty('--tint',tint(g))
    if(g.kind==='bot')block.classList.add('botGroup')
    if(g.head)block.dataset.row=g.head.id
    const owner=projection.entities.get(g.id)
    const tile=owner&&!view.mask?btn('tile','编辑'+owner.name+'的标签与归属',()=>org.edit(g.id)):span('','tile')
    tile.append(icon(g.kind==='bot'&&g.id==='other'?'project':g.kind,18))
    const head=!!g.head && !summary
    const direct=directWorkspace(g.head)
    const label=!list&&!direct&&!head?el('div','label'):btn('label',g.name+' · '+(direct?'打开工作区':head?'查看来源详情':'查看分组'),()=>{
      if(direct)openRow(g.head)
      else if(head)showDetails(g.head.id)
      else if(list && g.id===view.focus)focusGroup(null)
      else focusGroup(g)
    })
    const sub=span('','sub')
    if(head){
      sub.append(badge(g.head),span(projection.spaceMode?projection.subtitle(g.head):projection.bots.get(g.head.bot)||g.head.workspace||kinds[g.head.kind],'clip'))
    }else if(g.rows.length){
      sub.append(span(g.rows.length+' 项'))
      if(g.attention)sub.append(span(g.attention+' 待确认','badge attention'))
      else if(g.errors)sub.append(span(g.errors+' 异常','badge error'))
      else if(g.running)sub.append(span(g.running+' 运行','badge running'))
      else if(g.head)sub.append(span(g.meta,'clip'))
      else if(g.rows[0])sub.append(badge(g.rows[0]))
      if(summary||list){
        if(g.attention&&g.errors)sub.append(span(g.errors+' 异常','badge error'))
        if((g.attention||g.errors)&&g.running)sub.append(span(g.running+' 运行','badge running'))
      }
    }else sub.append(span(g.meta||'暂无对话','clip'))
    label.append(el('b','',g.name),sub)
    block.append(tile,label)
    if(owner?.tags.length && !summary){
      const body=el('div','groupBody')
      const inline=org.tagLine(owner,list?2:1)
      inline.classList.add('groupTags')
      body.append(label,inline)
      block.append(body)
    }
    if(summary){
      block.append(btn('square','查看 '+g.name,()=>focusGroup(g),icon('forward',15)))
      const r=g.rows[0]
      if(owner?.tags.length){
        const line=org.tagLine(owner)
        line.classList.add('tagLead')
        block.append(line)
      }else if(r){
        const line=g.head&&r.id===g.head.id?(projection.spaceMode?projection.subtitle(r):g.meta):r.title
        block.append(btn('lead',r.title+' · 查看详情',()=>showDetails(r.id),span(line,'clip')))
      }
      else block.append(el('div','lead','暂无可显示的节点'))
    }else {
      if(direct)block.append(btn('square','查看详情 · '+g.name,()=>showDetails(g.head.id),icon('info',15)))
      else if(g.head?.action&&!view.mask)block.append(btn('square',actions[g.head.action]+' · '+g.name,()=>openRow(g.head),icon('arrow',15)))
      if(!g.roots.length)return block
      const closed=isClosed(g)
      const toggleGroup=btn('square',(closed?'展开':'收起')+g.name,()=>collapse(g),icon(closed?'plus':'minus',14))
      toggleGroup.setAttribute('aria-expanded',String(!closed))
      block.append(toggleGroup)
    }
    return block
  }
  function outline(groups){
    const list=$('outline')
    const oldY=list.scrollTop
    const fragment=document.createDocumentFragment()
    function branch(parent,row,depth=0){
      parent.append(rowCard(row,true))
      const below=projection.childRows(row)
      if(below.length && depth<64){
        const ind=el('div',depth<3?'indent':'depth')
        for(const next of below)branch(ind,next,depth+1)
        parent.append(ind)
      }
    }
    for(const g of groups){
      const section=el('section','section')
      section.append(groupCard(g,true))
      if(g.roots.length&&!isClosed(g)){
        const ind=el('div','indent')
        const cap=view.expanded.has(g.id)||view.focus?g.roots.length:3
        for(const row of g.roots.slice(0,cap))branch(ind,row)
        if(g.roots.length>cap){
          const text='再显示 '+(g.roots.length-cap)+' 项'
          ind.append(btn('expand',text,()=>expand(g),text))
        }
        section.append(ind)
      }
      fragment.append(section)
    }
    list.replaceChildren(fragment)
    list.scrollTop=oldY
  }
  function transformPaper(){
    const {x,y,z}=transform
    $('paper').style.transform='translate('+x+'px,'+y+'px) scale('+z+')'
    $('percent').textContent=Math.round(z*100)+'%'
  }
  function zoom(next,px=$('canvas').clientWidth/2,py=$('canvas').clientHeight/2){
    const t=transform
    const z=Math.min(2,Math.max(.06,next))
    t.x=px-(px-t.x)*z/t.z
    t.y=py-(py-t.y)*z/t.z
    t.z=z
    transformPaper()
  }
  function fit(strict=false){
    if(!world||narrow())return
    const w=$('canvas').clientWidth,h=$('canvas').clientHeight
    const topGap=view.focus?60:24,bottomGap=60
    const usable=Math.max(60,h-topGap-bottomGap)
    const target=Math.min((w-48)/world.width,usable/world.height,1.1)
    const z=Math.max(strict ? .06 : Math.min(.72,Math.max(.60,(w-48)/world.width)),target)
    transform.z=z
    transform.x=w/2-(world.left+world.width/2)*z
    if(world.width*z>w-16) transform.x=24-world.left*z
    transform.y=topGap+Math.max(0,(usable-world.height*z)/2)-world.top*z
    transformPaper()
  }
  function graph(groups,keep){
    const paper=$('paper')
    // Read unscaled heights after all Bot names and tags have wrapped.
    const cards=new Map(),heights=new Map()
    if(view.mode==='bots'){
      const summary=!view.focus&&groups.length>6
      for(const g of groups)cards.set(g.id,groupCard(g,false,summary))
      paper.replaceChildren(...cards.values())
      for(const [id,card] of cards)heights.set(id,Math.ceil(parseFloat(getComputedStyle(card).height)))
    }
    const next=MapLayout.plan(groups,view,projection.childRows,$('canvas').clientWidth,heights)
    const same=world && world.width===next.width && world.height===next.height && world.left===next.left
    world=next
    const fragment=document.createDocumentFragment()
    const wires=svg('svg',{class:'wires',width:1,height:1,'aria-hidden':'true',fill:'none'})
    if(projection.thread){
      const marker=svg('marker',{id:'edge',viewBox:'0 0 8 8',markerWidth:7,markerHeight:7,refX:7,refY:4,orient:'auto'})
      marker.append(svg('path',{d:'M0 0 8 4 0 8Z',fill:'context-stroke'}))
      wires.append(marker)
    }
    for(const wire of world.wires){
      const path=svg('path',{d:wire.d,stroke:tints.get(wire.tint)||'var(--line)','stroke-width':wire.tint?1.55:1.6,opacity:wire.tint ? (projection.thread ? .83 : .48) : .9})
      if(projection.thread&&wire.tint)path.setAttribute('marker-end','url(#edge)')
      wires.append(path)
    }
    fragment.append(wires)
    for(const n of world.nodes){
      let block
      const d=n.data
      if(n.type==='row')block=rowCard(d.r)
      else if(['group','summary','thread'].includes(n.type))block=cards.get(d.g.id)||groupCard(d.g,false,n.type==='summary')
      else {
        const text='展开其余 '+d.remain+' 项'
        block=btn('more',text,()=>expand(d.more),icon('plus',14))
        block.append(text)
      }
      block.style.left=(n.x-n.w/2)+'px'
      block.style.top=(n.y-n.h/2)+'px'
      fragment.append(block)
    }
    paper.replaceChildren(fragment)
    if(!keep||!same)fit()
  }
  function renderFilters(){
    const states=$('states'),offset=states.scrollLeft
    states.replaceChildren()
    for(const key of core){
      const count=projection.counts[key]||0
      const b=btn('',statuses[key]+' '+count,()=>filter(key))
      b.dataset.state=key
      if(key!=='all') b.append(span('','dot '+key))
      b.append(statuses[key],el('b','',count))
      toggle(b,view.status===key)
      states.append(b)
    }
    const select=el('select')
    select.setAttribute('aria-label','更多状态')
    select.add(new Option('更多','all'))
    for(const [key,label] of Object.entries(names))
      if(!core.includes(key)&&(key!=='empty'||projection.spaceMode))select.add(new Option(label+' '+(projection.counts[key]||0),key))
    select.addEventListener('change',()=>filter(select.value))
    if(!core.includes(view.status)){
      select.value=view.status
      select.className='filtered'
    }
    states.append(select)
    states.scrollLeft=offset
  }
  function message(head,body,action,onClick){
    const empty=$('empty')
    empty.hidden=false
    empty.replaceChildren(icon('team',34),el('strong','',head),el('p','',body))
    if(action)empty.append(btn('secondary',action,onClick,action))
  }
  function paint(keep=false){
    if(!input)return
    if(atBoard())return
    projection=build(input,view)
    for(const node of document.querySelectorAll('nav button'))toggle(node,node.dataset.mode===view.mode)
    const list=narrow()
    $('layout').replaceChildren(icon(list?'team':'list'))
    title($('layout'),view.mode==='owners'?(list?'切换为分栏关系图':'切换为紧凑视图'):(list?'切换为关系图':'切换为树形列表'))
    $('privacy').replaceChildren(icon(view.mask?'show':'hide'))
    title($('privacy'),view.mask?'显示名称':'隐去名称')
    toggle($('privacy'),view.mask)
    renderFilters()
    org.toolbar()
    const owners=view.mode==='owners'
    $('owners').hidden=!owners
    if(!owners)org.clear()
    const all=owners?projection.ownerGroups:projection.groups
    for(const g of all)tint(g)
    const single=!owners&&all.find(g=>g.id===view.focus)
    if(!single)view.focus=''
    let groups=single?[single]:all
    $('crumb').hidden=!single
    $('crumb').replaceChildren()
    if(single){
      const back=btn('','返回全部分组',()=>focusGroup(null),icon('back',14))
      back.append('全部'+labels[view.mode])
      $('crumb').append(back,span(' / '),span(single.name,'clip'))
      const perPage=Math.max(4,Math.min(10,Math.floor(($('canvas').parentElement.clientHeight-95)/70)))
      if(!list && single.roots.length>perPage && !isClosed(single)){
        const pages=Math.ceil(single.roots.length/perPage)
        view.page=Math.min(view.page,pages-1)
        const lo=view.page*perPage, hi=Math.min(single.roots.length,lo+perPage)
        groups=[{...single,roots:single.roots.slice(lo,hi)}]
        const prev=btn('square','上一组节点',()=>{view.page--;dismiss();paint()},'‹')
        const next=btn('square','下一组节点',()=>{view.page++;dismiss();paint()},'›')
        prev.disabled=view.page===0
        next.disabled=view.page===pages-1
        $('crumb').append(prev,span((lo+1)+'–'+hi+' / '+single.roots.length,'range'),next)
      }
    }
    $('outline').classList.toggle('focused',!!single)
    $('canvas').hidden=owners||list
    $('controls').hidden=owners||list||!groups.length
    $('outline').hidden=owners||!list
    $('empty').hidden=true
    if(owners||!groups.length||list){$('paper').replaceChildren();world=null}
    if(owners||!groups.length||!list)$('outline').replaceChildren()
    if(!groups.length){
      org.clear()
      if(view.query||view.tag||view.status!=='all')message('没有匹配的节点','可以清空搜索、标签与状态筛选，查看此视角下的全部记录。','清空筛选',clearFilters)
      else if(projection.spaceMode)message('暂无工作区','此视图只统计 Bot 专属目录以外的本机工作区。','查看 Bot',()=>changeMode('bots'))
      else if(projection.thread)message('暂无可核实的分支','这里只显示有明确来源的子会话和派工记录。','查看项目',()=>changeMode('projects'))
      else message('暂无可显示的节点','检查本机 Orca 连接和数据权限后再试。','重新读取',()=>reload(true))
    }else if(owners)org.render(list)
    else if(list)outline(groups)
    else graph(groups,keep)
    if(view.detail&&!view.editing)showDetails(view.detail,true)
    const active=input.rows.filter(included)
    const count=k=>active.filter(r=>r.kind===k).length
    const info=[input.bots.length+' 个 Bot',count('chat')+' 条 Bot 对话',count('direct')+' 条工作区对话',count('terminal')+' 个终端']
    const n=single?single.rows.length:projection.kept.length
    const filtered=single||view.status!=='all'||view.query||view.tag||projection.thread
    const summary=projection.spaceMode?'当前 '+n+' 个工作区  ·  点击名称查看其中的会话和终端':(filtered?'当前 '+n+' 项  ·  ':'')+info.join('  ·  ')
    $('totals').textContent=window.innerWidth<550?(projection.spaceMode?'当前 '+n+' 个工作区':(filtered?'当前 '+n+' 项  ·  ':'')+input.bots.length+' 个 Bot  ·  '+active.length+' 个节点'):summary
    $('totals').title=summary
    $('sync').textContent=(demo?'示例 ':failed?'上次成功 ':'更新 ')+clock(input.at)
    const notes=[...(input.warnings||[])]
    if(failed)notes.unshift('本次读取失败，保留上次快照')
    $('notice').classList.toggle('hint',!notes.length)
    if(view.mode==='branches')notes.push('仅显示有记录的子会话和派工，含历史任务。筛选时保留上级节点。')
    if(projection.spaceMode)notes.push(view.mask?'名称已隐藏，跳转已暂停。':'单击名称打开工作区，加减号展开或收起。连线表示父子工作区。')
    $('notice').hidden=!notes.length
    $('notice').textContent=notes.join(' · ')
  }
  function changeMode(mode){
    if(view.mode===mode && !view.focus)return
    resetGroup()
    if(mode==='owners'||view.mode==='owners')view.layout=null
    view.mode=mode
    if(view.status==='empty')view.status='all'
    paint()
  }
  let statusDirty=false
  function queue(urgent=false){
    dirty=true
    if(urgent===true&&!statusDirty){
      statusDirty=true
      clearTimeout(debounce);debounce=null
    }
    if(demo||loading||document.hidden||debounce)return
    const wait=Math.max(statusDirty?240:550,(statusDirty?800:4500)-(Date.now()-(input?.at||0)))
    debounce=setTimeout(()=>{
      debounce=null
      if(!document.hidden&&dirty)reload(false)
    },wait)
  }
  async function reload(force=false){
    if(loading)return
    loading=true
    dirty=false
    const activity=statusDirty
    statusDirty=false
    if(atBoard())board.loading(true)
    $('refresh').classList.add('busy')
    $('refresh').disabled=true
    if(!input)message('正在整理项目层级','核对本机工作区、对话和每日频次…')
    try{
      if(demo){
        if(!base){base=exampleMap();input=structuredClone(base)}
        if(force)toast('当前使用虚构数据，未连接真实工作区')
      }else{
        const data=await request('snapshot',{force,activity})
        if(!Array.isArray(data?.rows)||!Array.isArray(data?.bots)||!Array.isArray(data?.projects))throw new Error()
        if(!input||input.at<data.at||input.at===data.at&&(input.desk?.rev||0)<=(data.desk?.rev||0))input=data
        if(startBoard&&entry){
          const address=await entry
          resume=address?.resume
          if(resume&&Object.hasOwn(labels,resume.tab)){
            startBoard=false;view.mode=resume.tab;resume=null
          }
        }
      }
      failed=false
    }catch{failed=true}
    finally{
      loading=false
      $('refresh').classList.remove('busy')
      $('refresh').disabled=false
    }
    if(!input)message('未能读取 Orca 数据','请从已授权的 Orca 插件打开，并核对本机命令行连接。未载入任何示例记录。','重新读取',()=>reload(true))
    else{
      $('openDash').hidden=demo||!bridge
      if(startBoard){
        startBoard=false
        if(!resume&&sidebar&&input.desk?.pins?.length)resume={tab:'desk'}
        enterBoard()
      }
      else if(atBoard())board.update(input,view.mask,failed)
      else paint(!force)
    }
    if(dirty)queue()
  }
  const canvas=$('canvas')
  let drag
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0 || e.target.closest('button'))return
    dismiss()
    canvas.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX-transform.x,y:e.clientY-transform.y}
    canvas.classList.add('moving')
  })
  canvas.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return
    transform.x=e.clientX-drag.x
    transform.y=e.clientY-drag.y
    transformPaper()
  })
  canvas.addEventListener('lostpointercapture',()=>{
    drag=null
    canvas.classList.remove('moving')
  })
  canvas.addEventListener('wheel',e=>{
    if(!world)return
    e.preventDefault()
    const rect=canvas.getBoundingClientRect()
    const k=e.deltaMode===1?14:1
    if(e.ctrlKey||e.metaKey)zoom(transform.z*Math.exp(-e.deltaY*k*.006),e.clientX-rect.left,e.clientY-rect.top)
    else{
      transform.x-=k*(e.shiftKey&&!e.deltaX?e.deltaY:e.deltaX)
      if(!e.shiftKey)transform.y-=k*e.deltaY
      transformPaper()
    }
  },{passive:false})
  document.addEventListener('keydown',e=>{
    if(atBoard()||$('orgEditor').open||e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return
    if(e.key==='Escape'){
      if(view.detail)dismiss(true)
      else if(view.focus)focusGroup(null)
      else if(view.query||view.tag||view.status!=='all')clearFilters()
      return
    }
    if(e.target.closest('input,select,textarea'))return
    if(e.key==='/'){e.preventDefault();$('query').focus();return}
    if(narrow()||!world)return
    if(e.key==='0')fit(true)
    else if(['+','='].includes(e.key))zoom(transform.z*1.15)
    else if(e.key==='-')zoom(transform.z/1.15)
  })
  $('refresh').append(icon('refresh'))
  $('help').append(icon('help'))
  $('fit').append(icon('fit'))
  $('query').addEventListener('input',e=>{
    view.query=e.target.value
    resetGroup()
    paint()
  })
  $('minus').onclick=()=>zoom(transform.z/1.15)
  $('plus').onclick=()=>zoom(transform.z*1.15)
  $('percent').onclick=()=>zoom(1)
  $('fit').onclick=()=>fit(true)
  $('layout').onclick=()=>{
    view.layout=narrow()?'graph':'list'
    dismiss()
    paint()
  }
  $('privacy').onclick=()=>{
    changeMask(!view.mask)
    paint()
  }
  $('refresh').onclick=()=>reload(true)
  $('help').onclick=()=>view.detail==='help'?dismiss(true):showDetails('help')
  document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>changeMode(b.dataset.mode))
  $('tag').textContent=demo?'示例数据':'本机'
  $('tag').className=demo?'demo':''
  if(demo)title($('refresh'),'检查预览模式')
  let size=''
  new ResizeObserver(([entry])=>{
    const rect=entry.contentRect
    const key=Math.round(rect.width)+'x'+Math.round(rect.height)
    if(size===key)return
    size=key
    // Changing the toolbar can itself resize the map. Paint outside this observer pass.
    if(input&&!atBoard())requestAnimationFrame(()=>{if(size===key)paint()})
  }).observe(canvas.parentElement)
  if(!demo&&bridge){
    for(const name of ['workspace.created','workspace.changed','workspace.removed','agent.status.changed']){
      try{window.orca.on(name,()=>queue(true))}catch{}
    }
    try{bridge.on('map.changed',()=>queue(true))}catch{}
    try{bridge.on('map.beforeNext',()=>{
      if(!document.hidden&&document.hasFocus())shortcutState(true)
    })}catch{}
    try{bridge.on('map.returned',()=>queue(true))}catch{}
    if(sidebar)entry=bridge.request('map.entry',{},{timeoutMs:5000}).catch(()=>null)
    if(editor){
      entry=registerMap()
      window.addEventListener('pointerdown',registerMap,{capture:true,once:true})
    }
    window.orca.document?.session().catch(()=>{})
    window.addEventListener('pagehide',releaseShortcuts)
    window.addEventListener('pageshow',()=>{pageLeft=false;shortcutState()})
    window.addEventListener('blur',()=>shortcutState())
    document.addEventListener('visibilitychange',()=>{
      // A minimized window is still open. Keep its privacy protection until
      // the user unmasks it or the frame is actually closed.
      if(!document.hidden){registerMap();queue()}
      shortcutState()
    })
    window.addEventListener('focus',()=>{registerMap();shortcutState();if(!input||input.desk?.pins?.length||Date.now()-input.at>15000)queue()})
    if(document.hasFocus())shortcutState()
  }
  // Reopening the map can reuse the worker's four-second snapshot while it is still fresh.
  // Recheck it after showing the saved position. Explicit refreshes still bypass the cache.
  const enteredAt=Date.now()
  reload().then(()=>{if(editor&&input?.at<enteredAt)queue()})
})()
