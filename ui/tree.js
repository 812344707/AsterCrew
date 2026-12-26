'use strict'
// Styles inserted with the board's shadow DOM can arrive after the snapshot.
// Browser-default button widths must never enter the measured map geometry.
function watchMapStyles(root,onReady){
  const pending=new Set([...root.querySelectorAll('link[rel="stylesheet"]')].filter(link=>!link.sheet))
  function settled(event){
    const link=event.currentTarget
    link.removeEventListener('load',settled)
    link.removeEventListener('error',settled)
    if(pending.delete(link)&&!pending.size)onReady()
  }
  for(const link of pending){
    link.addEventListener('load',settled)
    link.addEventListener('error',settled)
  }
  return ()=>!pending.size
}

function createProjectView({el,icon,E,mapStates,cardTags,dialog,createTitle,createDialog,request,edit,workspace,inspect,speech,timerMark,timerLabels,openBot,openTalk,preferences,saveLayout,mergeLayout,bookmark,toast,close}){
  const $=q=>el.querySelector(q)
  const action=(cmd,art,label,extra='')=>`<button class="pc-action" data-pc="${cmd}" title="${label}" aria-label="${label}" ${extra}>${icon(art)}</button>`
  const kinds={pending:'待归属',project:'项目',space:'工作区',bot:'Bot',talk:'对话'}
  let model,tree,plan,frame=0,dirty=true,span=7,personal=true,active=false,level='auto',stale=false
  let zoom=1,offsetX=0,offsetY=0,lastW=0,lastH=0,lastInset=0,full=false,autoFit=true,preview
  const open=new Set(),shut=new Set(),order=new Map(),palette=new Map()
  const pointers=new Map()
  const scopes={all:'所有',projects:'项目',bots:'Bot'}
  let scope='',timed=false,drag=null,queued,peek=null
  let dragged=false
  const stageId='pc-stage'
  el.innerHTML=`
    <div class="pc-toolbar">
      <div class="pc-scope" role="group" aria-label="总览显示模式">${Object.entries(scopes).map(([key,title])=>`<button data-display="${key}" aria-pressed="false">${title}</button>`).join('')}</div>
      <label class="pc-search">${icon('find')}<input type="search" id="pc-find" placeholder="搜索项目、工作区、分支或 Bot" aria-label="搜索并保留上级路径" autocomplete="off" spellcheck="false" maxlength="1024"></label>
      <div class="grow"></div>
      <button class="pc-action" data-pc="timed" title="只看定时任务，含已暂停" aria-label="只看定时任务" aria-pressed="false">${icon('clock')}</button>
      <button id="pc-active"  class="pc-active" data-pc="active" aria-pressed="false"><i>${icon('check')}</i>只看活跃</button>
      <label class="pc-choice"><select id="pc-mode" aria-label="频次统计范围"><option value="me">个人输入</option><option value="all">全部输入</option></select>${icon('down')}</label>
      <label class="pc-choice pc-period">${icon('calendar')}<select id="pc-span" aria-label="统计时段"><option value="7">近一周</option><option value="14">近两周</option><option value="30">近一月</option></select>${icon('down')}</label>
      <button id="pc-refresh" class="pc-action" data-do="step" title="刷新本机数据" aria-label="刷新本机数据">${icon('refresh')}</button>
    </div>
    <div class="pc-surface" id="pc-surface">
      <div class="pc-warning" id="pc-warning" role="status" hidden></div>
      <div class="pc-layer" id="${stageId}" tabindex="0" role="region" aria-label="总览，右键或 Shift+F10 打开菜单，拖卡片重叠成组，拖出分组移除，点铅笔修改组名，单击组名折叠或展开，拖组名整组移动，拖空白平移，滚轮缩放，点加减号展开收起，按住 Shift 点选多个成员">
        <div class="pc-world">
          <div id="pc-teams"></div>
          <svg class="pc-wires" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"></svg>
          <div id="pc-boxes"></div>
        </div>
        <div class="pc-empty" hidden></div>
      </div>
      <div class="pc-layers pc-float">
        <button class="pc-menu-toggle" data-menu="canvas" aria-haspopup="menu" aria-controls="pc-menu" aria-expanded="false" title="画布操作，也可右键空白处">${icon('layers')}画布操作${icon('down')}</button>
      </div>
      <div class="pc-top-actions pc-float">
        <button class="pc-next" data-do="nextUnread" aria-keyshortcuts="Alt+F2" title="⌥F2 定位有完成提醒的工作区或 Bot 对话" aria-label="下一条已完成未读对话">${icon('checked')}<span>下一条未读</span></button>
        ${action('full','expandFrame','进入专注画布')}
      </div>
      <button class="pc-legend pc-float" data-pc="info" title="查看线宽和归属说明">
        <span class="pc-legend-label">对话频次</span><span>低</span><i class="pc-weight"></i><span>高</span>
        <span class="pc-break"></span><i class="pc-quiet"></i><span>暂无输入</span>
        <span class="pc-key-unknown" hidden><i></i>待核实</span>
      </button>
      <span class="pc-instructions">重叠成组 · 拖出移除 · 点组名折叠或展开</span>
      <div class="pc-nav pc-float">
        ${action('out','minus','缩小')+action('in','plus','放大')}<span class="pc-break"></span>
        ${action('center','center','定位中心')+action('fit','fit','适应画布')}
      </div>
    </div>`
  const search=$('#pc-find'),stage=$('#pc-stage'),world=$('.pc-world')
  const wires=$('.pc-wires'),boxes=$('#pc-boxes'),empty=$('.pc-empty')
  const surface=$('#pc-surface'),frames=$('#pc-teams')
  const styled=watchMapStyles(el.getRootNode(),()=>{if(tree)render(true)})
  const oneButton=key=>$('[data-pc="'+key+'"]')
  const clamp=(x,min,max)=>Math.min(Math.max(x,min),max)
  const limitZoom=z=>clamp(z,.035,2.45)
  const path=n=>tree.path(n).map(x=>x.label).join('  /  ')
  const area=()=>({w:stage.clientWidth,h:stage.clientHeight})
  const drawing=createDrawingTools({el,world,stage,surface,icon,E,dialog,close,toast,request,
    plan:()=>plan,view:()=>({x:offsetX,y:offsetY,zoom}),
    hold:()=>{cancelDrag();autoFit=false;teams.clear()},
    cardName:id=>tree?.nodes.get(id)?.label,basePoints:key=>preferences().points(key),mergeLayout,
    settled:()=>{
      if(!queued)return
      requestAnimationFrame(()=>{
        if(!queued||drawing.busy||drag||el.hidden||!tree)return
        const data=queued;queued=null
        if(model.mask===data[0].mask&&model.s.at<=data[0].s.at)update(...data)
      })
    },
    placeCards:(points,key)=>{
      if(!points.length||!plan)return
      const changed=new Set()
      for(const p of points){
        const b=plan.visible.get(p.id),node=boxes.querySelector('[data-card="'+p.id+'"]')
        if(!b||!node||!p[key])continue
        ;[b.x,b.y]=p[key]
        b.moved=true
        node.style.left=(b.x-b.w/2)+'px'
        node.style.top=(b.y-b.h/2)+'px'
        changed.add(p.id)
      }
      ProjectTree.reflow(plan)
      for(const [i,wire] of plan.wires.entries())if(changed.has(wire.from)||changed.has(wire.to)){
        wires.children[i]?.setAttribute('d',wire.d)
      }
    },
    locateMark:s=>{
      const g=DrawingData.geometry(s,plan)
      if(!g)return
      const r=DrawingData.bounds({minX:g.mid.x,minY:g.mid.y,width:0,height:0,visible:plan.visible,boxes:plan.boxes},[s])
      const {w,h}=area()
      zoom=limitZoom(Math.min(1,(w-32)/r.width,(h-40)/r.height))
      offsetX=w/2-(r.minX+r.width/2)*zoom
      offsetY=h/2-(r.minY+r.height/2)*zoom
      updateTransform()
    },
    refresh:layout=>{
      if(!tree||el.hidden)return
      if(layout&&!drag&&!drawing.busy)render()
      else if(autoFit&&plan&&!drag&&!drawing.busy)adjust(autoFit==='all')
      menu.sync()
    }})
  // Leave space for the floating controls and the undo button.
  function dropViewport(){
    const {w,h}=area()
    return {x:(10-offsetX)/zoom,y:(54-offsetY)/zoom,w:(w-20)/zoom,h:(h-112)/zoom}
  }
  function showReleased(id){
    const b=plan?.visible.get(id)
    if(!b||b.team||!model||model.mask||el.hidden)return
    const view=dropViewport()
    const shift=(v,len,start,space)=>{
      const pad=Math.min(len,space)/2
      return clamp(v,start+pad,start+space-pad)-v
    }
    const dx=shift(b.x,b.w,view.x,view.w),dy=shift(b.y,b.h,view.y,view.h)
    if(Math.abs(dx)+Math.abs(dy)>.5){
      offsetX+=dx*zoom;offsetY+=dy*zoom
      updateTransform()
    }
  }
  const groups=()=>model&&!model.mask?preferences().groups(scope):[]
  const teams=createTeams({el,icon,E,dialog,close,toast,
    context:()=>({tree,model,plan,drawing,scope,label:scopes[scope],groups:groups(),
      get positions(){return preferences().points(scope)},get viewport(){return dropViewport()}}),
    save:saveTeam,transfer:saveTransfer,locate:locateTeam})
  let returning
  function position(){
    return {tab:'tree',scope,timed,span,personal,active,focus:'all',level,full,open:[...open],shut:[...shut],zoom,x:offsetX,y:offsetY}
  }
  function restore(v){
    peek=null
    span=v.span||7;personal=v.personal!==false;active=!!v.active;level=v.level||'auto'
    scope=v.scope||'';timed=!!v.timed
    open.clear();shut.clear()
    for(const id of v.open||[])open.add(id)
    for(const id of v.shut||[])shut.add(id)
    setFull(v.full)
    returning=v.tab==='tree'&&(!v.focus||v.focus==='all')?v:null
  }
  function changes(){
    const list=preview?preview.groups:groups()
    const positions=MapTeams.applyPoints(drawing.positions(),preview?.points)
    for(const g of list)for(const id of g.members)delete positions[id]
    const hiddenBots=MapTeams.attach(model,tree,list,scope,positions)
    return {level,scope,timed,open,shut,order,palette,active,preview,groups:list,hiddenBots,peek:preview?null:peek,
      positions,linked:drawing.anchors(),query:search.value,width:stage.clientWidth,height:stage.clientHeight}
  }
  function loading(on){
    const button=$('#pc-refresh')
    button.disabled=on
    button.title=on?'正在更新':'刷新本机数据'
    button.setAttribute('aria-label',button.title)
  }
  function updateTransform(){
    world.style.transform=`translate3d(${offsetX}px,${offsetY}px,0) scale(${zoom})`
    surface.style.backgroundPosition=`${offsetX}px ${offsetY+stage.offsetTop}px`
    surface.style.backgroundSize=`${clamp(zoom*19,12,31)}px ${clamp(zoom*19,12,31)}px`
    oneButton('out').disabled=zoom<=.035
    oneButton('in').disabled=zoom>=2.45
    surface.classList.toggle('mini',zoom<.47)
    drawing.repaint()
  }
  function transform(){
    if(frame)return
    frame=requestAnimationFrame(()=>{frame=0;updateTransform()})
  }
  function adjust(force=false){
    if(!plan)return
    const {w,h}=area()
    if(!w||!h)return
    const padX=w<550?15:30,padY=14
    const fitOf=r=>Math.min((w-2*padX)/r.width,(h-2*padY)/r.height)
    const minZoom=force ? .035 : plan.vertical ? .9 : plan.filter ? .83 : level==='auto' ? .56 : .68
    const content=drawing.bounds(plan)
    // A distant free line on the desktop must not push every card out of a sidebar.
    // Explicit Fit includes it. On first paint prefer readable cards when both cannot fit.
    let extent=force||plan.empty||fitOf(content)>=minZoom?content:plan
    if(!force&&plan.vertical&&extent===plan){
      // On a long list, frame labels above the first card still need headroom.
      const group=drawing.bounds(plan,true)
      if(group.width*minZoom<=w-2*padX&&plan.minY-group.minY<=120)extent=group
    }
    const fit=fitOf(extent)
    zoom=clamp(fit,minZoom,w>1400?1.12:1.04)
    if(zoom>=1&&zoom<1.07)zoom=1
    const mx=extent.minX+extent.width/2,my=extent.minY+extent.height/2
    offsetX=w/2-(extent.width*zoom>w*1.12?0:mx)*zoom
    offsetY=h/2-(extent.height*zoom>h*1.2?0:my)*zoom
    if(extent.width*zoom>w-12){
      if(w<675||extent.minX>=0)offsetX=padX-extent.minX*zoom
      else if(extent.minX+extent.width<=0)offsetX=w-padX-(extent.minX+extent.width)*zoom
    }
    if(plan.vertical&&extent.height*zoom>h-2*padY)offsetY=padY-extent.minY*zoom
    if(plan.filter&&!force){
      const hit=plan.boxes.find(b=>b.match)
      if(hit){
        const cx=offsetX+zoom*hit.x,cy=offsetY+zoom*hit.y
        const rx=Math.min(w/2,zoom*hit.w/2+padX),ry=Math.min(h/2,zoom*hit.h/2+padY)
        offsetX+=clamp(cx,rx,w-rx)-cx
        offsetY+=clamp(cy,ry,h-ry)-cy
      }
    }
    autoFit=force?'all':true
    updateTransform()
  }
  function scale(z,x=stage.clientWidth/2,y=stage.clientHeight/2){
    const previous=zoom
    zoom=limitZoom(z)
    offsetX=x-(x-offsetX)*zoom/previous
    offsetY=y-(y-offsetY)*zoom/previous
    autoFit=false;transform()
  }
  function center(){
    if(!plan)return
    offsetX=stage.clientWidth/2-plan.hub.x*zoom
    offsetY=stage.clientHeight/2-plan.hub.y*zoom
    autoFit=false;transform()
  }
  function pan(dx,dy){offsetX+=dx;offsetY+=dy;autoFit=false;transform()}
  function caption(n){
    if(n.kind==='talk')return '对话 · '+n.context
    if(n.tags.length)return ''
    if(n.kind==='bot')return n.paused?'Bot · 已暂停':'Bot · '+n.entries.length+' 条对话'
    if(n.kind==='pending')return '未指定项目'
    return ''
  }
  function statusButtons(b){
    if(!b.peek&&!b.summary)return ''
    const labels={running:'工作中',unread:'未读'}
    const button=kind=>{
      const count=b.summary[kind]
      if(!count)return ''
      const title='只展开「'+E(b.n.label)+'」下级'+labels[kind]+'的 '+count+' 个工作区'
      return `<button data-descendants="${kind}" title="${title}" aria-label="${title}">${labels[kind]} ${count}</button>`
    }
    const content=b.peek?
      `<button data-descendants="back" title="返回展开前的布局（Esc）" aria-keyshortcuts="Escape">收起${labels[b.peek]}分支 ×</button>`:
      `<span>下级</span>${button('running')}${button('unread')}`
    return `<div class="pc-descendants">${content}</div>`
  }
  function nodeMarkup(b){
    const {n}=b,root=b===plan.hub
    const left=b.side===-1,what=kinds[n.kind]
    const subtitle=caption(n),branch=ProjectTree.branchLabel(n)
    const wrap=s=>/[a-zA-Z0-9_]{19,}/.test(s)?' class="pc-token"':''
    const ref=branch?`<small class="pc-branch">${icon('branch')}<span dir="auto"${wrap(branch)}>${E(branch)}</span></small>`:''
    const op=model.mask?'浏览卡片':n.kind==='bot'?'打开 Bot':n.workspaceId?'打开工作区':
      n.kind==='talk'?({chat:'打开对话',workspace:'打开所在工作区',terminal:'定位终端'})[n.row.action]||'查看详情':
      b.canOpen?'用加减号展开或收起':'右键查看更多操作'
    const stroke=b.tint
    const muted=n.known&&!n.total
    const working=n.running,unread=n.unread
    const saved=!model.mask&&model.s.desk?.pins?.includes(n.id)
    const state=(working?'，工作中':'')+(unread?'，已完成未读':'')
    const attrs=`data-card="${n.id}" ${b.team?'data-in-team="'+b.team+'"':''} style="--pc-tint:${stroke};left:${b.x-b.w/2}px;top:${b.y-b.h/2}px;--pc-w:${b.w}px;--pc-h:${b.h}px"`
    const loc=path(n)+(branch?' · Git 分支 '+branch:'')
    const toggle=b.canOpen&&!root
    const frequency=b.frequency?`<svg class="pc-meter" viewBox="0 0 30 12" aria-hidden="true">${lineMarkup({...b.frequency,tint:b.tint,d:'M 6 6 H 24'})}</svg>`:''
    const content=
      `<i class="pc-symbol">${icon(n.icon)}${working?'<i class="ov-running" aria-hidden="true"></i>':''}</i>
        <span class="pc-text"><strong dir="auto"${wrap(n.label)}>${E(n.label)}</strong>${ref}${subtitle?`<small>${E(subtitle)}</small>`:''}</span>
        ${n.timer?timerMark(n.timer):''}
        ${frequency}${n.workspaceId?`<i class="pc-end">${icon('out')}</i>`:''}`
    return `<div class="pc-node pc-${n.kind}${root?' pc-hub':''}${left?' pc-left':''}${working?' map-working':''}${unread?' map-unread':''}${saved?' pc-saved':''}${muted?' pc-muted':''}${b.match?' pc-match':''}" ${attrs}>
      <button class="pc-main" data-visit="${n.id}" aria-label="${E(n.label)}${branch?'，Git 分支 '+E(branch):''}，${op}${state}${timerLabels[n.timer]?'，'+timerLabels[n.timer]:''}" aria-keyshortcuts="Shift+F10" title="右键操作 · ${b.team?'拖出框即可移出分组':'拖动排列'} · ${E(loc)}${subtitle?' · '+E(subtitle):''}&#10;${what} · ${op}${state}">${content}${mapStates(n)}</button>
      ${cardTags(n,search.value)}
      ${statusButtons(b)}
      ${toggle?`<button class="pc-toggle" data-fold="${n.id}" aria-expanded="${b.expanded}" title="${b.expanded?'收起下级':'展开下级'}" aria-label="${b.expanded?'收起':'展开'}${E(n.label)}">${icon(b.expanded?'minus':'plus')}</button>`:''}
      <button class="pc-more" data-menu="${n.id}" aria-haspopup="menu" aria-controls="pc-menu" aria-expanded="false"
        title="${saved?'已标记 · ':''}更多操作（右键）" aria-label="${E(n.label)}，${saved?'已标记，':''}更多操作">
        ${saved?icon('bookmark'):''}${icon('more')}
      </button>
    </div>`
  }
  function lineMarkup(l){
    const color=l.type==='active'?l.tint:l.type==='silent'?l.tint:'#919bad'
    const extend=l.type==='active'?'':l.type==='silent'?'stroke-dasharray="5 5"':'stroke-dasharray="1 5"'
    return `<path${l.to?` data-cord="${l.to}"`:''} class="pc-${l.type}" d="${l.d}" fill="none" stroke="${color}" stroke-width="${l.stroke.toFixed(3)}" stroke-linecap="round" ${extend}/>`
  }
  function toolbar(){
    for(const tab of el.querySelectorAll('[data-display]'))tab.setAttribute('aria-pressed',String(tab.dataset.display===scope))
    search.placeholder=scope==='all'?'搜索项目、工作区、对话、Bot 或分组':scope==='bots'?'搜索 Bot、对话或分组':'搜索项目、分支、对话或分组'
    oneButton('timed').disabled=!model.s.schedules?.ok
    oneButton('timed').setAttribute('aria-pressed',String(timed))
    $('.pc-next').disabled=model.mask
    $('.pc-next').classList.toggle('has-unread',!!model.s.desk?.unread?.length)
    const only=$('#pc-active')
    only.setAttribute('aria-pressed',String(active))
    only.disabled=!tree.ok
    $('.pc-key-unknown').hidden=!tree.root.partial
  }
  function layoutCards(options){
    const compose=opts=>MapTeams.integrate(ProjectTree.layout(tree,opts),tree,opts,ProjectTree)
    plan=compose(options)
    surface.classList.toggle('pc-dense',plan.dense)
    toolbar()
    // Measure all visible names in one layout pass using the host's actual fonts.
    // CSS dimensions stay in map coordinates, independent of the current zoom.
    boxes.style.setProperty('--pc-name-width',plan.nameWidth+'px')
    boxes.classList.add('pc-measure')
    boxes.innerHTML=plan.boxes.map(nodeMarkup).join('')
    const sizes=new Map()
    for(const card of boxes.children){
      const id=card.dataset.card,b=plan.visible.get(id)
      const style=getComputedStyle(card)
      const w=Math.ceil(parseFloat(style.width)),h=Math.ceil(parseFloat(style.height))
      if(w>b.w||h>b.h)sizes.set(id,{w,h})
    }
    boxes.classList.remove('pc-measure')
    if(sizes.size)plan=compose({...options,sizes})
    const headers=plan.teams.length?teams.render(true):null
    if(headers?.size)plan=compose({...options,sizes,headers})
    else if(!sizes.size)return
    for(const card of boxes.children){
      const b=plan.visible.get(card.dataset.card)
      card.classList.toggle('pc-left',b.side===-1)
      Object.assign(card.style,{left:(b.x-b.w/2)+'px',top:(b.y-b.h/2)+'px',width:b.w+'px',height:b.h+'px'})
    }
  }
  function render(fit=false,anchor=''){
    if(drag?.moved)return
    if(!tree||!styled()||!stage.clientWidth||!stage.clientHeight){dirty=true;return}
    dirty=false
    const focused=el.getRootNode().activeElement
    const retain=boxes.contains(focused)?[focused.dataset.visit||focused.dataset.fold||focused.dataset.menu,focused.dataset.menu?'menu':focused.dataset.fold?'fold':'visit']:null
    const grip=focused?.dataset.teamGrip
    const rename=focused?.dataset.teamRename
    const tagOwner=focused?.dataset.cardTag&&focused.closest('[data-card]')?.dataset.card
    const statusOwner=focused?.dataset.descendants&&focused.closest('[data-card]')?.dataset.card
    const here=anchor&&plan?.visible.get(anchor)
    const {w,h}=area()
    lastW=w;lastH=h;lastInset=stage.offsetTop
    layoutCards(changes())
    if(peek&&!plan.visible.get(peek.id)?.peek)peek=null
    teams.render()
    menu.sync()
    const rect=[plan.minX-14,plan.minY-14,plan.width+28,plan.height+28]
    wires.setAttribute('viewBox',rect.join(' '))
    Object.assign(wires.style,{left:rect[0]+'px',top:rect[1]+'px',width:rect[2]+'px',height:rect[3]+'px'})
    wires.innerHTML=plan.wires.map(lineMarkup).join('')
    empty.hidden=!plan.empty
    if(plan.empty){
      const text=plan.filter?'未找到匹配的卡片':timed?'没有匹配的定时任务':active?'当前范围没有活跃卡片':scope==='bots'?'暂无 Bot':'这里还没有下级工作区'
      empty.innerHTML=E(text)+'<button data-pc="home">返回全图</button>'
    }
    const next=anchor&&plan.visible.get(anchor)
    if(returning){
      offsetX=returning.x;offsetY=returning.y;zoom=limitZoom(returning.zoom)
      autoFit=false;updateTransform()
    }else if(here&&next&&!fit){
      offsetX+=(here.x-next.x)*zoom
      offsetY+=(here.y-next.y)*zoom
      autoFit=false
      updateTransform()
    }else if(fit||autoFit)adjust(fit==='all'||!fit&&autoFit==='all')
    else updateTransform()
    returning=null
    if(grip)frames.querySelector('[data-team-grip="'+grip+'"]')?.focus({preventScroll:true})
    else if(rename)frames.querySelector('[data-team-rename="'+rename+'"]')?.focus({preventScroll:true})
    else if(statusOwner){
      const card=boxes.querySelector(`[data-card="${statusOwner}"]`)
      const kind=focused.dataset.descendants
      const target=card?.querySelector(`[data-descendants="${kind}"]`)||card?.querySelector('[data-descendants]')||card?.querySelector('.pc-main')
      target?.focus({preventScroll:true})
    }else if(tagOwner){
      const target=plan.visible.has(tagOwner)&&boxes.querySelector(`[data-card="${tagOwner}"]`)
      if(target)[...target.querySelectorAll('[data-card-tag]')].find(t=>t.dataset.cardTag===focused.dataset.cardTag)?.focus({preventScroll:true})
    }else if(retain&&retain[0])boxes.querySelector(`[data-${retain[1]}="${retain[0]}"]`)?.focus({preventScroll:true})
  }
  function fitGroup(before,value,pos,drop,next,points){
    const id=value.id
    const rect=stage.getBoundingClientRect()
    const here=pos&&pos.x>=rect.left&&pos.x<=rect.right&&pos.y>=rect.top&&pos.y<=rect.bottom
    const center=before?null:drop?.card||{x:((here?pos.x-rect.left:rect.width/2)-offsetX)/zoom,y:((here?pos.y-rect.top:rect.height/2)-offsetY)/zoom}
    const viewport=drop&&{x:(12-offsetX)/zoom,y:(12-offsetY)/zoom,w:(rect.width-24)/zoom,h:(rect.height-24)/zoom}
    const saved=[search.value,active,timed]
    try{
      // Measure the complete group, including anything currently filtered out.
      search.value='';active=timed=false
      preview={id,center,viewport,origin:drop?.frame,groups:next,points,obstacles:drawing.obstacles()}
      layoutCards(changes())
      const frame=plan.teams.find(g=>g.id===id)
      if(frame)value={...value,x:frame.x,y:frame.y}
    }finally{
      preview=null
      ;[search.value,active,timed]=saved
    }
    return value
  }
  async function saveTransfer(edit,drop){
    if(!model||model.mask||el.hidden||!drawing.ready()||scope!==edit.scope)return false
    const {changes,points}=edit
    const list=groups(),stored=preferences().points(scope)
    if(changes.some(c=>JSON.stringify(list.find(g=>g.id===c.id)||null)!==JSON.stringify(c.before))||
      points.some(p=>JSON.stringify(stored[p.id]||null)!==JSON.stringify(p.before))){
      toast('布局已在另一处更新，请重新拖动')
      return false
    }
    const dest=changes[1]
    if(drop&&dest){
      const next=MapTeams.applyGroups(list,changes)
      dest.value=fitGroup(dest.before,dest.value,null,drop,next,points)
    }
    if(drop){
      // A workspace picked from a folded branch must still be visible at
      // release. Leave other folds and any search terms untouched.
      for(const p of points){
        const n=tree.nodes.get(p.id)
        if(!n||!['project','space'].includes(n.kind))continue
        for(const parent of tree.path(n).slice(0,-1)){
          shut.delete(parent.id);open.add(parent.id)
        }
      }
    }
    const done=saveLayout(edit)
    if(!drop)render()
    return await done&&model&&!model.mask&&!el.hidden&&scope===edit.scope&&edit
  }
  function keepTitleInView(id){
    const g=plan.teams.find(t=>t.id===id)
    if(!g)return
    const view=dropViewport()
    // Do not zoom out on a large group. Keep its heading and as many of
    // the first rows as possible on screen, including after collision avoidance.
    const dx=clamp(g.x,view.x,view.x+Math.max(0,view.w-g.w))-g.x
    const dy=clamp(g.y,view.y,view.y+Math.max(0,view.h-g.h))-g.y
    if(dx||dy){offsetX+=dx*zoom;offsetY+=dy*zoom;updateTransform()}
    frames.querySelector('[data-team-grip="'+id+'"]')?.focus({preventScroll:true})
  }
  async function saveTeam(before,value,pos,{drop,undo=false,toggle=false,rename=false}={}){
    if(!model||model.mask||el.hidden||!drawing.ready())return false
    const key=scope,id=(before||value).id
    const list=groups()
    const prior=list.find(g=>g.id===id)
    if(JSON.stringify(prior||null)!==JSON.stringify(before)){
      toast('分组已在另一处修改，请重新打开后再试')
      return false
    }
    if(toggle){
      const frame=plan.teams.find(g=>g.id===id)
      if(!frame)return false
      autoFit=false
      value={...value,x:Math.round(frame.x*10)/10,y:Math.round(frame.y*10)/10}
    }else if(value&&!undo&&!rename)value=fitGroup(before,value,pos,drop,MapTeams.applyGroups(list,[{id,before,value}]))
    const done=saveLayout({op:'group',scope:key,id,before,value})
    // finishDrag repaints after committing the drop or applying a queued refresh.
    if(!drop&&!rename)render()
    if(toggle)keepTitleInView(id)
    const ok=await done
    if(!model||model.mask||el.hidden||scope!==key)return false
    if(ok&&rename){
      // Keep the existing coordinates and zoom. Follow an exact-name search
      // after persistence succeeds, without clearing unrelated filters.
      if(MapTeams.norm(search.value)===MapTeams.norm(before.name))search.value=value.name
      autoFit=false
      render()
      keepTitleInView(id)
    }
    if(ok&&toggle)speech((value.collapsed?'已折叠':'已展开')+'分组 '+value.name)
    if(ok&&!value&&!undo)adjust(true)
    return ok&&(value||true)
  }
  function locateTeam(id){
    if(!model||model.mask)return
    peek=null
    search.value='';active=timed=false
    render()
    const g=plan.teams.find(t=>t.id===id)
    if(!g){toast('没有可显示的成员，请在管理分组中核对');return}
    const {w,h}=area()
    // Keep a large group's title and its first rows readable. Explicit Fit
    // still shows every member even if doing so requires a very small scale.
    const fit=Math.min((w-32)/g.w,Math.max(.78,(h-32)/g.h),1.04)
    if(zoom<.78||zoom>fit)zoom=limitZoom(fit)
    const left=g.x*zoom+offsetX,top=g.y*zoom+offsetY
    if(left<14||top<14||left+g.w*zoom>w-14||top+g.h*zoom>h-14){
      offsetX=w/2-(g.x+g.w/2)*zoom
      offsetY=Math.max(16,(h-g.h*zoom)/2)-g.y*zoom
    }
    autoFit=false
    updateTransform()
    frames.querySelector('[data-team-grip="'+id+'"]')?.focus({preventScroll:true})
  }
  function setFull(value){
    full=value
    el.getRootNode().host.classList.toggle('pc-full',full)
    const btn=oneButton('full')
    btn.setAttribute('aria-pressed',String(full))
    btn.title=full?'退出专注画布':'进入专注画布'
    btn.setAttribute('aria-label',btn.title)
    btn.innerHTML=icon(full?'exitFrame':'expandFrame')
  }
  function update(d,failed=false){
    // A status refresh must not replace the captured card halfway through a drag.
    if((drag||drawing.busy)&&d.mask===model?.mask){queued=[d,failed];return}
    queued=null
    if(drag)cancelDrag()
    model=d;stale=failed
    if(!scope)scope=preferences().scope
    drawing.load(scope,model.mask,true)
    if(!d.s.schedules?.ok)timed=false
    tree=ProjectTree.build(model,span,personal,{bots:true})
    if(!order.size&&d.s.projectOrder?.ids?.length)order.set('all',new Map(d.s.projectOrder.ids.map((id,i)=>[id,i])))
    if(!tree.ok)active=false
    const warning=$('#pc-warning')
    const notes=[]
    if(failed)notes.push('刷新失败，显示上次成功读取的内容')
    if(!tree.ok)notes.push('未取得本机频次，点线只表示层级')
    if(model.s.desk?.available===false)notes.push('书签暂不可用')
    if(model.s.layout?.unavailable)notes.push('布局存储暂不可用')
    if(tree.ok&&tree.root.partial)notes.push('部分分支缺少时间记录')
    if(d.s.warnings.length)notes.push('本机清单有未核实项')
    warning.textContent=notes.join(' · ');warning.hidden=!notes.length
    $('#pc-mode').value=personal?'me':'all'
    $('#pc-span').value=String(span)
    render(dirty||!plan)
  }
  function clear(){
    queued=null;menu.close();drawing.leave()
    cancelDrag()
    search.value=''
    model=null;tree=null;plan=null;dirty=true
    level='auto';active=false;preview=null;peek=null;teams.clear()
    open.clear();shut.clear()
    boxes.replaceChildren();wires.replaceChildren();frames.replaceChildren()
    empty.hidden=true
  }
  function reveal(id){
    const node=tree.nodes.get(id)
    if(!node)return false
    drawing.finish()
    peek=null
    const chain=tree.path(node)
    search.value='';active=false;timed=false
    for(const a of chain.slice(0,-1)){shut.delete(a.id);open.add(a.id)}
    render()
    const hit=plan?.visible.get(id)
    if(!hit)return false
    zoom=clamp(zoom,.85,Math.max(.85,(stage.clientWidth-40)/hit.w))
    offsetX=stage.clientWidth/2-hit.x*zoom
    offsetY=stage.clientHeight/2-hit.y*zoom
    autoFit=false;updateTransform()
    boxes.querySelector(`[data-visit="${id}"]`)?.focus({preventScroll:true})
    return true
  }
  function reset(how='auto'){
    peek=null
    teams.clear()
    open.clear();shut.clear();search.value=''
    level=how;render(true)
  }
  function home(){
    active=false;timed=false
    reset()
  }
  function back(){
    if(peek){showBranches(peek.id,'back');return}
    if(search.value.trim()){search.value='';render(true);return}
    if(teams.picking){teams.clear();return}
    if(full){setFull(false);return}
    home()
  }
  function fold(id){
    const b=plan.visible.get(id)
    if(!b)return
    if(b.peek){showBranches(id,'back');return}
    peek=null
    if(b.expanded){shut.add(id);open.delete(id)}
    else {open.add(id);shut.delete(id)}
    render(false,id)
    frameBranch(id)
    speech((plan.visible.get(id)?.expanded?'已展开':'已收起')+b.n.label)
  }
  function showBranches(id,kind){
    if(!plan?.visible.has(id))return
    teams.clear()
    const previous=peek
    if(kind==='back'){
      peek=null
      if(previous){
        ;({offsetX,offsetY,zoom,autoFit}=previous.view)
        render()
        boxes.querySelector(`[data-card="${id}"] [data-descendants="${previous.kind}"]`)?.focus({preventScroll:true})
      }
      speech('已恢复原来的分支显示')
      return
    }
    peek={id,kind,view:previous?.view||{offsetX,offsetY,zoom,autoFit}}
    render(false,id)
    frameBranch(id)
    speech('已展开'+tree.nodes.get(id).label+'下级'+(kind==='running'?'工作中':'未读')+'的分支')
  }
  function frameBranch(id){
    const n=plan.visible.get(id)
    if(n?.expanded&&n.below.length&&plan.vertical){
      const first=n.below[0],bottom=offsetY+(first.y+first.h/2)*zoom
      const left=offsetX+plan.minX*zoom,right=left+plan.width*zoom
      const dx=plan.width*zoom<=stage.clientWidth-30?clamp(0,15-left,stage.clientWidth-15-right):0
      pan(dx,Math.min(0,stage.clientHeight-50-bottom))
    }else if(n?.expanded&&n.below.length){
      const x=n.x*zoom+offsetX,side=n.side
      const end=x+side*zoom*(n.w/2+85+Math.max(...n.below.map(c=>c.w)))
      const dx=side<0?Math.max(0,28-end):Math.min(0,stage.clientWidth-28-end)
      const y=n.y*zoom+offsetY
      const h=stage.clientHeight
      pan(dx,clamp(y,Math.min(h*.4,115),Math.max(h*.6,h-115))-y)
    }
  }
  function visit(id){
    const n=tree.nodes.get(id)
    if(!n)return
    if(n.kind==='bot'){if(!model.mask)openBot(n.id);return}
    if(n.workspaceId&&!model.mask){workspace(n.workspaceId);return}
    if(n.kind==='talk'&&!model.mask){openTalk(n.id);return}
    // A project click leaves the viewport alone. Its +/- toggles disclosure.
  }
  function note(id){
    const n=tree?.nodes.get(id)
    if(!n)return ''
    const names=tree.path(n).slice(0,-1).map(x=>x.label)
    return names.length?`<p class="pc-note">${E(names.join('  /  '))}</p>`:''
  }
  function help(){
    dialog('怎样使用总览',`<h3>右键打开菜单</h3>
      <p>右键点卡片，或点卡片上的「⋯」，可查看详情、标记、编辑标签或新建分支。不同卡片会显示各自可用的操作。右键点空白处，或点左上角「画布操作」，可以切换显示模式、展开分支、定位或整理画布。</p>
      <p>按 Tab 选中卡片后按 Shift + F10 打开菜单，方向键选择，回车执行，Esc 收起。</p>
      <p>收起项目后，蓝色和绿色数字分别表示下级工作中和未读的工作区数。点数字只展开相应分支，再点收起或按 Esc 返回，不会清除未读。</p>
      <h3>把几项放进同一个框</h3>
      <p>把项目、工作区、Bot 或对话卡片拖到另一张卡片上，看到「松手成组」就松开。拖进已有框可直接加入，按住 Option 可避免加入其他分组。</p>
      <p>单击分区标题折叠，再点一次展开。折叠后显示组名、成员数和工作状态，蓝色波形表示工作中，绿色对勾表示已完成未读。拖动标题仍能移动整个分区，也可把新成员拖到折叠的标题上。</p>
      <p>单独拖动框内的卡片，拖出框松手即可移出，拖回原框则保持原组。只剩一张可见卡片且没有隐藏成员时，分组自动解散。要移动整个分组，请拖组名。松手前按 Esc 取消，松手后可以点「撤销」。</p>
      <p>点「分组」或右键空白处选「新建分组」，勾选项目、工作区、Bot 或对话。也可按住 Shift 或 ⌘ 点选多张卡片，再点「加入分组」。拖出的对话保留在画布上，右键可选「从画布收起」。</p>
      <p>拖拽成组后可直接点「命名」。已有分组点标题旁的铅笔或右键选「修改组名」，输入新名字后按回车保存，按 Esc 取消。点加号增减成员，边框自动适应可见内容。</p>
      <p>各显示模式独立保存，一个成员在同一模式下只进一个分组或锁定框。右键组名可解散，项目、工作区、Bot 和原对话都会保留。</p>
      <h3>在画布上画图</h3>
      <p>点「画图」选箭头、直线、方框或文字框。也可以右键卡片选「从这里画箭头」，再点另一张卡片。连线端点会跟随卡片。按住 Option 可自由落点。按住 Shift 可约束方向或画正方形。</p>
      <p>右键空白处选「在这里添加文字框」，也可以在画图时按 T，再点选位置。回车保存，Shift + 回车换行。拖动移动，双击改字或选字号。</p>
      <p>把标题、卡片和图形完整圈进方框，右键边框选「锁定框内内容」。拖边框、标题或组内卡片可整体移动。单击卡片仍可正常打开。右键「解锁内容」后可分别调整。锁定后新增的对象需要解锁再重锁才会加入。删除方框会保留框内内容。</p>
      <p>未锁定时，方框可跟随完整圈住的卡片，右键方框也可固定位置。双击标注写文字，选中后能换色、改虚实、拖动端点或角点。⌘Z 撤销，⇧⌘Z 重做。点「完成」返回浏览。</p>
      <p>右键空白处选「管理标注」可以定位或删除。三个显示模式分别在本机保存。标注只表示你画的关系，不改变实际归属。隐去名称时标注一起隐藏。</p>
      <h3>拖动卡片，自由排列</h3>
      <p>拖动卡片移动位置，按住 Shift 加方向键可微调，拖动途中按 Esc 取消。「所有」「项目」「Bot」分别保存位置。右键空白处可恢复本模式自动排列，确认后生效。移动只影响展示。每个 Bot 一张卡片，名称较长时自动换行。点 Bot 卡片进入主对话，右键选择「查看详情」可查看其他对话。</p>
      <h3>系统连线越粗，输入越频繁</h3>
      <p>工作区和 Bot 汇总各自对话在所选时段已送达的用户侧输入，默认只统计 Orca 标记的个人输入。「全部输入」还包括其他用户侧输入。助手回复、工具调用、失败请求和终端不参与统计。</p>
      <p>顶层项目和 Bot 卡片右侧的短线也表示输入频次。同一时段下，全图共用线宽比例。浅虚线表示这段时间未记录到输入，点线表示没有足够数据。系统连线的颜色区分分支，手画的标注不参与统计。以本机自然日计，含今天。</p>
      <h3>浏览和跳转</h3>
      <p>蓝色和圆点表示运行中，绿色和对勾表示已完成未读。双色表示两种状态并存。按 ⌥F2 可打开 Bot 对话或定位到所属工作区。普通工作区会保留未读提醒。按 ⌥F1 回到画布。也可按 ⇧⌘M 或点底栏「返回地图」。在「总览」中可以用书签把整条工作区分支加入「工作区」集中跟进。</p>
      <p>名称较长时会换行。工作区名称与 Git 分支名不同时，下方另列分支名。可以搜索这两个名称。单击工作区卡片直接打开对应工作区。单击项目保持当前画布不变。用加减号展开或收起下级。右键提供更多操作。右键项目或 Bot 选择「标签与归属」进行编辑。点 #标签 可以精确筛选，再点一次取消。点 +数字 可查看其他标签。右键工作区或 Bot 选择「加入工作区」，就能在精简列表里跟进。</p>
      <p>右键本机 Git 项目或工作区，选择新建一级或子分支工作区。按回车创建并进入，也可仅创建留在画布。</p>
      <p>拖动空白平移，滚动鼠标滚轮或触控板捏合缩放。触控板双指滑动平移。按 / 搜索，按 F 适应画布。右上角可以切换专注画布。</p>
      <h3>本机数据范围</h3>
      <p>只统计本机当前清单里的工作区和 Bot 会话记录。频次由 Orca 会话库只读汇总，不查询消息正文，不保存统计副本。${tree.root.undated?'当前有缺少时间的历史输入，已排除。':''}</p>`,true)
  }
  function canArrange(){
    if(model.mask)return false
    const saved=new Set(groups().flatMap(g=>g.members))
    return Object.keys(preferences().points(scope)).some(id=>id!=='all'&&!saved.has(id)&&!drawing.owner(id,'cards'))
  }
  function arrange(){
    if(!canArrange())return
    dialog('恢复自动排列',`<p>要清除「${scopes[scope]}」里未分组、未锁定卡片的手动位置吗？独立对话卡片会从画布收起。分组、锁定内容、其他模式的排布和所有书签都会保留。</p>
      <div class="dlg-actions"><button class="btn" data-do="close">取消</button><button class="btn primary" id="pc-confirm">恢复自动排列</button></div>`)
    el.getRootNode().querySelector('#pc-confirm').onclick=()=>{
      close()
      saveLayout({op:'reset',scope})
      render(true)
    }
  }
  const actions={
    arrange,timed:()=>{peek=null;timed=!timed;render(true)},
    home,info:help,overview:()=>reset(),projects:()=>reset('projects'),
    expand:()=>reset('all'),fit:()=>adjust(true),center,
    in:()=>scale(zoom*1.2),out:()=>scale(zoom/1.2),
    active:()=>{peek=null;active=!active;render(true)},full:()=>setFull(!full),
    next:()=>$('.pc-next').click(),refresh:()=>$('#pc-refresh').click()
  }
  function changeScope(next){
    if(scope===next||!Object.hasOwn(scopes,next))return
    scope=next
    drawing.load(scope,model.mask,true)
    saveLayout({op:'scope',scope})
    home()
  }
  function describeMenu(id){
    if(!model||!plan||el.hidden)return
    const mask=model.mask,desk=model.s.desk
    if(id.startsWith('team:')){
      const g=teams.get(id.slice(5))
      if(!g||mask||!plan.teams?.some(t=>t.id===g.id))return
      return {title:g.name,art:'teams',groups:[[{id:'groupToggle',icon:g.collapsed?'right':'down',label:g.collapsed?'展开分组':'折叠分组'},
        {id:'groupRename',icon:'pen',label:'修改组名…'},
        {id:'groupEdit',icon:'teams',label:'编辑分组…'}],
        [{id:'groupDrop',icon:'trash',label:'解散分组…'}]],target:g}
    }
    if(id.startsWith('ink:')){
      const s=drawing.owner(id.slice(4))||drawing.lookup(id.slice(4))
      if(!drawing.ready()||!s||!DrawingData.geometry(s,plan))return
      return {title:s.label||({box:'方框',line:'直线',arrow:'箭头',text:'文字框'})[s.kind],art:'ink'+s.kind,groups:MapMenu.shape(s),target:s}
    }
    if(id){
      const b=plan.visible.get(id)
      if(!b)return
      const group=drawing.owner(id,'cards')
      const groups=MapMenu.card(b,{hub:b===plan.hub,mask,desk,createTitle,drawing:drawing.ready(),groups:drawing.ready(),locked:!!group})
      if(!mask&&group)groups.push([{id:'unlock',icon:'inkunlock',label:'解锁所属方框'}])
      return {title:b.n.label,art:b.n.icon,groups,lockedBy:group?.id,team:b.team}
    }
    const groups=MapMenu.canvas({scope,scopes,mask,full,active,timed,drawing:drawing.ready(),editing:drawing.active,drawCount:drawing.count,
      filtered:!!search.value||timed||active,groupCount:plan.teams?preferences().groups(scope).length:0,
      layers:!open.size&&!shut.size&&!plan.filter?level:'',
      arrange:canArrange(),
      frequency:tree.ok,schedules:model.s.schedules?.ok,loading:$('#pc-refresh').disabled})
    return {title:'画布操作',art:'layers',groups}
  }
  function selectMenu(cmd,id,pos){
    if(cmd.startsWith('group')){teams.command(cmd,id,pos);return}
    if(cmd==='addText'){drawing.textAt(pos);return}
    if(cmd==='unlock'){
      const group=drawing.owner(id,'cards')
      if(group)drawing.showShape(group.id,'lock')
      return
    }
    if(id.startsWith('ink:')){drawing.showShape(id.slice(4),cmd);return}
    if(cmd==='marks'){drawing.manage();return}
    if(cmd==='draw'){if(drawing.active)drawing.finish();else drawing.begin();return}
    if(cmd==='link'){drawing.begin('arrow',id);return}
    if(drawing.active)drawing.finish()
    if(!id){
      if(cmd.startsWith('scope-'))changeScope(cmd.slice(6))
      else if(Object.hasOwn(actions,cmd))actions[cmd]()
      return
    }
    const b=plan.visible.get(id)
    if(!b)return
    const n=b.n
    if(cmd==='collapse'||cmd==='expandOne')fold(id)
    else if(!model.mask){
      if(cmd==='visit')visit(id)
      else if(cmd==='hideTalk'&&n.kind==='talk'&&!b.team&&!drawing.owner(id,'cards')){
        teams.clear()
        saveLayout({op:'hideTalk',scope,id}).then(ok=>{if(ok)toast('已从画布收起，原对话已保留')})
        render()
      }
      else if(cmd==='inspect')inspect(n)
      else if(cmd==='edit')edit(n.source)
      else if(cmd==='create'&&n.canBranch)createDialog(n,path(n))
      else if(cmd==='read')bookmark(id,'read')
      else if(cmd==='add'||cmd==='remove')bookmark(id,cmd).then(ok=>{
        if(ok&&model&&!model.mask)toast(cmd==='remove'?'已从工作区移除，原条目保留':'已加入工作区')
      })
    }
  }
  const menu=MapMenu.mount({el,surface,stage,icon,E,describe:describeMenu,run:selectMenu,
    canShow:()=>!!tree&&!drag&&!drawing.busy&&!pointers.size&&!el.hidden})
  el.addEventListener('click',ev=>{
    const b=ev.target.closest('button')
    if(!b||!model||b.disabled)return
    const v=b.dataset
    if(v.descendants)showBranches(b.closest('[data-card]').dataset.card,v.descendants)
    else if(v.display)changeScope(v.display)
    else if(v.pc&&Object.hasOwn(actions,v.pc))actions[v.pc]()
    else if(v.visit){
      if(!model.mask&&!drawing.active&&(ev.shiftKey||ev.metaKey||teams.picking))teams.pick(v.visit)
      else visit(v.visit)
    }
    else if(v.fold)fold(v.fold)
  })
  $('#pc-mode').onchange=e=>{personal=e.target.value==='me';update(model,stale)}
  $('#pc-span').onchange=e=>{span=+e.target.value;update(model,stale)}
  search.oninput=()=>{peek=null;shut.clear();open.clear();render(true)}
  search.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){e.preventDefault();peek=null;search.value='';render(true);search.blur()}
    if(e.key==='Enter'){e.preventDefault();(boxes.querySelector('.pc-match .pc-main')||frames.querySelector('.team-collapsed .team-grip'))?.focus({preventScroll:true})}
  }
  function point(ev){
    const r=stage.getBoundingClientRect()
    return {x:ev.clientX-r.left,y:ev.clientY-r.top}
  }
  function moveCard(item,x,y){
    const b=item.box
    x=clamp(x,-1e6,1e6);y=clamp(y,-1e6,1e6)
    const changed=new Set()
    if(item.team){
      MapTeams.place(item.team,x,y)
      item.node.style.left=x+'px';item.node.style.top=y+'px'
    }else{
      b.x=x;b.y=y;b.moved=true
    }
    for(const card of item.team?.members||[b]){
      const node=item.team?item.cards.get(card.n.id):item.node
      node.style.left=(card.x-card.w/2)+'px'
      node.style.top=(card.y-card.h/2)+'px'
      changed.add(card.n.id)
    }
    ProjectTree.reflow(plan)
    drawing.paint()
    for(const [i,wire] of plan.wires.entries()){
      if(changed.has(wire.from)||changed.has(wire.to))wires.children[i].setAttribute('d',wire.d)
    }
  }
  function moveTarget(button,keyboard=false){
    const b=plan.visible.get(button.dataset.visit)
    const id=button.dataset.teamGrip||(keyboard&&b?.team)
    if(!id&&b){
      const origin=b.team&&plan.teams.find(g=>g.id===b.team)
      return {box:b,origin,node:button.closest('.pc-node'),baseX:b.x,baseY:b.y,wasMoved:b.moved}
    }
    if(!id)return
    const team=plan.teams?.find(g=>g.id===id)
    if(!team)return
    const node=frames.querySelector('[data-team="'+id+'"]')
    const cards=new Map([...boxes.querySelectorAll('[data-in-team="'+id+'"]')].map(c=>[c.dataset.card,c]))
    if(!node||cards.size!==team.members.length)return
    return {team,node,cards,baseX:team.x,baseY:team.y}
  }
  function commitCard(item){
    autoFit=false
    if(item.origin){
      if(item.hit)teams.extract(item.box,item.origin,item.hit)
      return
    }
    if(item.hit){
      teams.combine(item.box.n.id,item.hit)
      return
    }
    if(item.team){
      const before=item.team.group
      const {x,y}=MapTeams.drop(plan,item.team)
      const round=v=>Math.round(v*10)/10
      saveLayout({op:'group',scope,id:before.id,before,value:{...before,x:round(x),y:round(y)}})
      speech('已移动分组 '+before.name)
      return
    }
    const b=item.box
    saveLayout({op:'move',scope,id:b.n.id,x:b.x,y:b.y})
    speech('已移动'+b.n.label)
  }
  function previewDrop(item,pos,altKey){
    if(!item.box)return
    const inside=pos.x>=0&&pos.y>=0&&pos.x<=stage.clientWidth&&pos.y<=stage.clientHeight
    const enabled=inside&&!model.mask&&!model.s.layout?.unavailable&&drawing.ready()&&!drawing.active
    const worldPoint={x:(pos.x-offsetX)/zoom,y:(pos.y-offsetY)/zoom}
    item.hit=enabled?MapTeams.dropIntent(plan,item.box,item.origin,worldPoint,id=>drawing.owner(id,'cards'),altKey):null
    item.node.classList.toggle('team-joining',!!item.hit&&!item.hit.exit)
    teams.highlight(item.hit,{x:pos.x,top:(item.box.y-item.box.h/2)*zoom+offsetY,bottom:(item.box.y+item.box.h/2)*zoom+offsetY},item.origin)
  }
  function dragTo(item,ev){
    const pos=point(ev),dx=pos.x-item.start.x,dy=pos.y-item.start.y
    if(!item.moved){
      if(Math.hypot(dx,dy)<5)return
      dragged=item.moved=true
      teams.dismiss()
      item.node.classList.add('pc-moving')
      stage.classList.add('pc-drag')
    }
    item.last=pos
    moveCard(item,item.baseX+dx/zoom,item.baseY+dy/zoom)
    previewDrop(item,pos,ev.altKey)
  }
  function finishDrag(apply,event){
    const item=drag
    if(!item)return
    // A fast last movement may be coalesced into the release event.
    if(apply&&event)dragTo(item,event)
    drag=null
    if(item.moved){
      teams.unmark()
      item.node.classList.remove('pc-moving','team-joining')
      if(apply&&!model.mask){
        commitCard(item)
        if(!queued)render()
      }else{
        moveCard(item,item.baseX,item.baseY)
        if(item.box)item.box.moved=item.wasMoved
      }
      stage.classList.remove('pc-drag')
    }
    if(queued){
      const data=queued;queued=null
      if(item.moved)update(...data)
      else requestAnimationFrame(()=>{if(model===data[0]||model&&model.s.at<=data[0].s.at&&model.mask===data[0].mask)update(...data)})
    }
    if(apply&&item.hit?.exit)showReleased(item.box.n.id)
  }
  function cancelDrag(){finishDrag(false)}
  stage.addEventListener('pointerdown',ev=>{
    if(ev.button!==0||ev.ctrlKey||!tree)return
    dragged=false
    const main=ev.target.closest('.pc-main,[data-team-grip]')
    if(drag){
      const old=drag
      cancelDrag()
      pointers.set(old.pointer,old.start)
      dragged=true
    }
    if(!pointers.size&&main&&!model.mask&&!drawing.active){
      const target=moveTarget(main)
      if(!target)return
      drag={...target,pointer:ev.pointerId,start:point(ev)}
      main.setPointerCapture(ev.pointerId)
      return
    }
    if(!pointers.size&&ev.target.closest('button'))return
    stage.setPointerCapture(ev.pointerId)
    pointers.set(ev.pointerId,point(ev))
    stage.classList.add('pc-drag')
    stage.focus({preventScroll:true})
  })
  stage.addEventListener('pointermove',ev=>{
    if(drag?.pointer===ev.pointerId){
      if(!ev.buttons){cancelDrag();return}
      dragTo(drag,ev)
      return
    }
    if(!pointers.has(ev.pointerId))return
    const before=pointers.get(ev.pointerId),now=point(ev)
    const other=Array.from(pointers.entries()).find(([id])=>id!==ev.pointerId)?.[1]
    pointers.set(ev.pointerId,now)
    if(other){
      const oldLen=Math.hypot(before.x-other.x,before.y-other.y)
      const len=Math.hypot(now.x-other.x,now.y-other.y)
      if(oldLen>2)scale(zoom*len/oldLen,other.x,other.y)
    }else pan(now.x-before.x,now.y-before.y)
  })
  for(const name of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(name,ev=>{
    if(drag?.pointer===ev.pointerId)finishDrag(name==='pointerup',ev)
    pointers.delete(ev.pointerId)
    if(!pointers.size)stage.classList.remove('pc-drag')
  })
  stage.addEventListener('click',ev=>{
    if(dragged&&ev.detail>0){ev.preventDefault();ev.stopPropagation()}
    dragged=false
  },true)
  for(const key of ['keydown','keyup'])window.addEventListener(key,e=>{
    if(drag?.moved&&e.key==='Alt')previewDrop(drag,drag.last,e.altKey)
  })
  window.addEventListener('blur',cancelDrag)
  stage.addEventListener('wheel',ev=>{
    if(!tree)return
    ev.preventDefault()
    if(drag)return
    const p=point(ev)
    if(ev.ctrlKey||ev.metaKey||ev.deltaMode!==0||(!ev.deltaX&&Math.abs(ev.deltaY)>=60&&!ev.shiftKey)){
      const amt=ev.deltaY*(ev.deltaMode?22:1)
      scale(zoom*Math.exp(-clamp(amt*(ev.ctrlKey ? .009 : .0024),-.45,.45)),p.x,p.y)
    }else pan(-(ev.shiftKey&&!ev.deltaX?ev.deltaY:ev.deltaX),ev.shiftKey?0:-ev.deltaY)
  },{passive:false})
  stage.addEventListener('dblclick',ev=>{if(!ev.target.closest('button'))adjust(true)})
  boxes.addEventListener('focusin',e=>{
    if(e.target.matches(':focus-visible')){
      const a=e.target.closest('[data-card]').getBoundingClientRect(),b=stage.getBoundingClientRect()
      const x=(a.left+a.right)/2-b.left,y=(a.top+a.bottom)/2-b.top
      if(a.left<b.left+18||a.right>b.right-18||a.top<b.top+13||a.bottom>b.bottom-13){
        // Commit the move now. Several Tab presses can arrive before the next paint.
        offsetX+=b.width/2-x
        offsetY+=b.height/2-y
        autoFit=false
        updateTransform()
      }
    }
  })
  el.addEventListener('keydown',e=>{
    if(e.isComposing||e.metaKey||e.ctrlKey||e.altKey||e.defaultPrevented||/INPUT|SELECT/.test(e.target.tagName))return
    const moves={ArrowRight:[-50,0],ArrowLeft:[50,0],ArrowUp:[0,50],ArrowDown:[0,-50]}
    const action={'+':'in','=':'in','-':'out','0':'fit',f:'fit',F:'fit'}[e.key]
    if(drawing.busy){e.preventDefault();return}
    if(drag){
      if(e.key==='Escape'){e.preventDefault();cancelDrag()}
      return
    }
    if(e.shiftKey&&moves[e.key]&&!model.mask&&!drawing.active&&(e.target.dataset.visit||e.target.dataset.teamGrip)){
      const target=moveTarget(e.target,true)
      if(!target)return
      if(target.box&&drawing.owner(target.box.n.id,'cards')){e.preventDefault();toast('内容已锁定，请拖动整个方框或先解锁');return}
      e.preventDefault()
      const [dx,dy]=moves[e.key]
      moveCard(target,target.baseX-dx*.2,target.baseY-dy*.2)
      commitCard(target)
      if(target.team){
        const id=target.team.id
        render()
        frames.querySelector('[data-team-grip="'+id+'"]')?.focus({preventScroll:true})
      }
    }else if(action){e.preventDefault();actions[action]()}
    else if(moves[e.key]){e.preventDefault();pan(...moves[e.key])}
  })
  new ResizeObserver(()=>requestAnimationFrame(()=>{
    const {w,h}=area()
    if(!w||!h||!tree||drag)return
    if(dirty||!plan){render(true);return}
    if(w!==lastW){
      if((w<675)!==(lastW<675)){render(true);return}
      if(!autoFit)pan((w-lastW)/2,(h-lastH)/2)
      render()
      return
    }
    if(w===lastW&&h===lastH)return
    if(autoFit)adjust(autoFit==='all')
    else if(lastInset===stage.offsetTop)pan((w-lastW)/2,(h-lastH)/2)
    else updateTransform()
    lastW=w;lastH=h;lastInset=stage.offsetTop
  })).observe(stage)
  return {update,reveal,loading,home,clear,help,note,back,position,restore,leave:()=>{queued=null;menu.close();teams.clear();drawing.leave();cancelDrag();if(full)setFull(false)},focus:()=>{if(full)setFull(false);search.focus();search.select()}}
}
if(typeof module!=='undefined')module.exports={watchMapStyles}
