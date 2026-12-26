'use strict'
function createDeskView({el,icon,E,mapStates,cardTags,dialog,branchButton,createDialog,edit,workspace,inspect,speech,toast,timerMark,timerLabels,watch,bookmark,openBot,markDialog,preferences,saveLayout}){
  const $=s=>el.querySelector(s)
  const types={project:'项目',pending:'待归属',space:'工作区'}
  const levels=['项目','一级分支','二级分支','三级分支','四级分支','五级分支','六级分支','七级分支','八级分支','九级分支','十级分支']
  const arrow=(cmd,ico,label)=>`<button class="pc-action" data-ov="${cmd}" aria-label="${label}" title="${label}">${icon(ico)}</button>`
  el.innerHTML=`
    <div class="pc-toolbar ov-tools">
      <label class="pc-search">${icon('find')}<input id="ov-find" type="search" aria-label="搜索项目、工作区或 Bot" placeholder="搜索项目或工作区分支" maxlength="90" autocomplete="off" spellcheck="false"></label>
      <div class="ov-group ov-density" role="group" aria-label="工作区显示模式">
        <button data-ov="compact" aria-pressed="false" title="仅列出直接标记的工作区和 Bot">精简</button>
        <button data-ov="hierarchy" aria-pressed="true" title="同时显示上级路径和下级工作区">层级</button>
      </div>
      <button class="ov-filter ov-add" data-ov="mark" title="标记工作区和 Bot">${icon('plus')}标记</button>
      <div class="ov-group ov-modes" role="group" aria-label="工作区筛选" hidden>
        <button data-ov="deskAll" title="显示当前模式里的全部条目" aria-pressed="true">全部</button>
        <button data-ov="working" title="只看工作中的条目" aria-pressed="false">工作中<span class="ov-count">0</span></button>
        <button data-ov="unread" title="只看已完成未读的条目" aria-pressed="false">未读<span class="ov-count">0</span></button>
      </div>
      <button class="ov-filter ov-read" data-ov="readAll" title="工作区全部标为已读" aria-label="工作区全部标为已读" hidden>${icon('doubleCheck')}<span>全部已读</span></button>
      <div class="grow"></div>
      <label class="pc-choice"><select id="ov-mode" aria-label="层级频次统计范围"><option value="me">个人输入</option><option value="all">全部输入</option></select>${icon('down')}</label>
      <label class="pc-choice pc-period">${icon('calendar')}<select id="ov-span" aria-label="层级统计时段"><option value="7">近一周</option><option value="14">近两周</option><option value="30">近一月</option></select>${icon('down')}</label>
      <button class="pc-action" id="ov-refresh" data-do="step" aria-label="刷新本机数据" title="刷新本机数据">${icon('refresh')}</button>
    </div>
    <div id="ov-warning" role="status" hidden></div>
    <div class="ov-inherited" hidden>
      <span role="status"></span>
      <button data-ov="branches" title="切换到层级并查看所有跟进的未读条目">查看分支</button>
    </div>
    <div class="ov-header"><div id="ov-heads"></div></div>
    <div class="ov-viewport">
      <div id="ov-scroll" tabindex="0" role="region" aria-label="项目总览，从左向右逐级展开">
        <div id="ov-chart">
          <div id="ov-bands"></div>
          <svg class="ov-lines" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"></svg>
          <div id="ov-cards"></div>
        </div>
        <div id="ov-flat"></div>
      </div>
      <div class="ov-empty" hidden></div>
    </div>
    <div class="ov-foot">
      <button data-ov="help" class="ov-legend" title="工作区说明">
        <b>对话频次</b><span>低</span><i class="pc-weight"></i><span>高</span>
        <span class="pc-break"></span><span class="ov-quiet"><i class="pc-quiet"></i>暂无输入</span>
        <span class="pc-key-unknown" hidden><i></i>待核实</span>
        <span class="pc-break"></span>
        <span>${timerMark('active')}定时任务</span>
        <span class="ov-paused">${timerMark('paused')}已暂停</span>
        <span class="ov-history">${timerMark('history')}历史运行</span>
      </button>
      <div class="grow"></div><button class="ov-hint" data-ov="help" title="运行和未读状态说明"></button>
      <span class="ov-return">
        <span title="在 Orca 工作区按 Option + F1 返回地图，也可按 ⇧⌘M"><kbd>⌥F1</kbd> 返回地图</span>
        <button data-do="nextUnread" aria-keyshortcuts="Alt+F2" title="定位有完成提醒的工作区或 Bot 对话"><kbd>⌥F2</kbd> 下一条未读</button>
      </span>
      <div class="ov-pages" hidden>${arrow('left','left','查看左侧分支')}${arrow('right','right','查看右侧分支')}</div>
    </div>`
  const search=$('#ov-find'),scroll=$('#ov-scroll'),chart=$('#ov-chart'),heads=$('#ov-heads')
  const cards=$('#ov-cards'),lines=$('.ov-lines'),empty=$('.ov-empty'),bands=$('#ov-bands')
  const flat=$('#ov-flat')
  const expanded=new Set(),folded=new Set()
  const button=key=>$('[data-ov="'+key+'"]')
  const clamp=(n,a,b)=>Math.min(Math.max(a,n),b)
  let model,tree,plan,stale=false,compact,ids=[],span=7,personal=true,live=null
  let scrollFrame=0,lastSize='',oldX=0,oldY=0
  let preview='',filter='',pinned=new Set(),unread=new Set(),changing=false
  let duplicates=new Map(),inherited=0
  const styled=watchMapStyles(el.getRootNode(),()=>{if(tree)render()})
  // A newly mounted panel may change width again after its first paint.
  // Keep the row steady across those layout passes, only until the user moves.
  let botAnchor
  const releaseAnchor=()=>{botAnchor=null}
  for(const evt of ['wheel','pointerdown','keydown','touchstart'])
    el.addEventListener(evt,releaseAnchor,{capture:true,passive:true})
  function position(botId){
    const card=botId&&flat.querySelector(`[data-ov-id="${botId}"]`)
    const anchor=card&&scroll.clientHeight?
      {anchor:botId,anchorY:card.getBoundingClientRect().top-scroll.getBoundingClientRect().top}:{}
    if(anchor.anchor)botAnchor=anchor
    return {tab:'desk',compact,span,personal,filter,open:[...expanded],shut:[...folded],...anchor,
      x:scroll.clientWidth?scroll.scrollLeft:oldX,y:scroll.clientHeight?scroll.scrollTop:oldY}
  }
  function placeScroll(x,y){
    scroll.scrollLeft=x
    // Width, line wrapping and live status can change during a Bot switch.
    // Keep the selected row where it was without focusing or activating it.
    if(botAnchor){
      const {anchor,anchorY}=botAnchor
      const card=flat.querySelector(`[data-ov-id="${anchor}"]`)
      if(card){
        const top=card.getBoundingClientRect().top-scroll.getBoundingClientRect().top+scroll.scrollTop
        y=top-clamp(anchorY,0,Math.max(0,scroll.clientHeight-card.offsetHeight))
      }else releaseAnchor()
    }
    scroll.scrollTop=y
    align()
  }
  function restore(v={}){
    search.value=v.query||''
    compact=v.compact;span=v.span||7;personal=v.personal!==false
    filter=v.filter||''
    oldX=v.x||0;oldY=v.y||0;lastSize=''
    botAnchor=v.anchor?v:null
    clearFolds()
    for(const id of v.open||[])expanded.add(id)
    for(const id of v.shut||[])folded.add(id)
    plan=null;live=null
  }
  function loading(on){
    const b=$('#ov-refresh')
    b.disabled=on
    b.title=on?'正在更新':'刷新本机数据'
    b.setAttribute('aria-label',b.title)
  }
  function scope(n){return tree.path(n).map(x=>x.label).join('  /  ')}
  function note(id){
    if(compact)return ''
    const n=tree?.nodes.get(id)
    const path=n?tree.path(n).slice(0,-1).map(x=>x.label):[]
    return path.length?`<p class="pc-note">${E(path.join('  /  '))}</p>`:''
  }
  const isWatched=n=>!!n&&tree.path(n).some(a=>pinned.has(a.id))
  function row(b){
    const n=b.n,root=!b.parent,project=n.kind==='project',space=n.kind==='space'
    const label=E(n.label),action=n.workspaceId?'打开工作区':b.canFold?(b.limited?'展开分支':'收起分支'):'查看信息'
    const timer=n.timer,mark=timerMark(timer)
    const saved=pinned.has(n.id),done=unread.has(n.id),working=space&&n.running&&isWatched(n)
    const state=(working?'，工作中':'')+(done?'，已完成未读':'')
    const pinLabel=saved?'从工作区移除':'加入工作区'
    const pin=!model.mask&&model.s.desk?.available?
      `<button class="ov-flag" data-ov-pin="${n.id}" aria-label="${pinLabel}，${label}" aria-pressed="${saved}" title="${pinLabel}${saved?'，保留原项目和工作区':'，跟进这条工作区主线和全部下级分支'}">${icon('bookmark')}</button>`:''
    const signal=done?`<button class="ov-done" data-ov-read="${n.id}" aria-label="${label}，将这个工作区的完成提醒全部标为已读" title="已完成未读，点此将这个工作区全部标为已读" ${model.mask?'disabled':''}>${icon('checked')}</button>`:''
    const extra=n.tags.length?' · '+E(n.tags.map(t=>'#'+t).join(' ')):''
    const title=E(scope(n))+extra+'&#10;'+types[n.kind]+' · '+action+state+(mark?' · '+timerLabels[timer]:'')
    const config=n.workspaceId?
      `<button class="ov-edit ov-inspect" data-ov-inspect="${n.id}" title="查看详情" aria-label="查看${label}的详情">${icon('dot')}</button>`:
      !model.mask&&project?
      `<button class="ov-edit" data-ov-edit="${n.source}" title="标签与上级" aria-label="编辑${label}的标签和上级">${icon('pen')}</button>`:''
    const toggle=b.canFold?`<button class="ov-fork${b.limited?' more':''}${b.children.length>1?' forked':''}" data-ov-fork="${n.id}" aria-label="${b.limited?'展开':'收起'}${label}的分支" title="${b.limited?'展开全部下级':'收起下级'}" aria-expanded="${!b.limited}">${icon(b.limited?'plus':'minus')}</button>`:''
    return `<div class="ov-node ov-${n.kind}${root?' ov-root':''}${b.matched?' ov-found':''}${saved?' ov-saved':''}${working?' map-working':''}${done?' ov-complete map-unread':''}" style="--c:${b.tint};left:${b.x}px;top:${b.y}px" data-ov-id="${n.id}" data-level="${b.level}">
      <button class="ov-main" data-ov-visit="${n.id}" aria-label="${label}，${action}${state}${mark?'，'+timerLabels[timer]:''}" title="${title}">
        <i class="ov-icon">${icon(n.icon)}${working?'<i class="ov-running" role="img" aria-label="运行中" title="运行中"></i>':''}</i><strong>${label}</strong>${mark}
        ${done?'':n.workspaceId?icon('out'):''}
      </button>${cardTags(n,search.value)}${config}${branchButton(n)}${pin}${signal}${toggle}${mapStates({running:working,unread:done})}
    </div>`
  }
  function tile(n){
    const bot=n.kind==='bot',name=E(n.label)
    const sub=compact&&duplicates.get(n.id)
    const identity=sub?name+' · '+E(sub):name
    const state=(n.running?'，工作中':'')+(n.unread?'，已完成未读':'')
    const signal=n.unread?`<button class="flat-read" data-ov-read="${n.id}" title="确认这个条目的所有未读完成提醒" aria-label="全部标为已读，${identity}" ${model.mask?'disabled':''}>${icon('checked')}</button>`:''
    const label=bot?'Bot':'工作区'
    return `<div class="ov-node flat-card ov-${n.kind}${n.running?' map-working':''}${n.unread?' map-unread':''}" style="--c:${n.color}" data-ov-id="${n.id}">
      <button class="flat-visit" data-ov-visit="${n.id}" aria-label="${label}，${identity}${state}" title="${identity} · ${label}${state}" ${model.mask?'disabled':''}>
        <i class="ov-icon">${icon(n.icon)}${n.running?'<i class="ov-running" aria-hidden="true"></i>':''}</i>
        <span class="flat-copy"><span class="flat-title"><strong>${name}</strong>${bot?'<small>Bot</small>':''}${timerMark(n.timer)}</span>
          ${sub?'<small class="flat-project" dir="auto">'+E(sub)+'</small>':''}${mapStates(n)}</span>
      </button>
      ${cardTags(n,search.value)}${signal}${model.mask?'':`<div class="flat-actions">${branchButton(n)}
        <button data-ov-inspect="${n.id}" title="查看详情" aria-label="查看详情，${identity}">${icon('dot')}</button></div>
        <button class="flat-pin" data-ov-pin="${n.id}" aria-pressed="true" title="取消标记" aria-label="取消标记，${identity}">${icon('bookmark')}</button>`}
    </div>`
  }
  function wire(e){
    return `<path class="ov-${e.type}" data-ov-wire="${e.b.n.id}" d="${OverviewData.curve(e.a,e.b)}" stroke="${e.type==='unknown'?'#919bad':e.tint}" stroke-width="${e.stroke.toFixed(3)}" fill="none" stroke-linecap="round"/>`
  }
  function controls(){
    $('.ov-return [data-do="nextUnread"]').disabled=model.mask
    $('.ov-hint').innerHTML=model.mask?'名称已隐藏，跳转已暂停':
      `<i class="ov-running"></i>工作中 <i class="ov-ok">${icon('checked')}</i>已完成未读`
    el.classList.add('ov-desk')
    el.classList.toggle('is-compact',compact)
    $('.ov-modes').hidden=false
    button('compact').setAttribute('aria-pressed',String(compact))
    button('hierarchy').setAttribute('aria-pressed',String(!compact))
    button('mark').disabled=model.mask||!model.s.desk?.available
    const hasUnread=compact?[...unread].some(id=>pinned.has(id)):!!unread.size
    $('.ov-read').hidden=model.mask
    $('.ov-read').disabled=!hasUnread
    $('.ov-read').title=compact?'将直接标记的工作区和 Bot 全部标为已读':'将全部跟进范围标为已读'
    $('.ov-read').setAttribute('aria-label',$('.ov-read').title)
    for(const [cmd,on] of [['deskAll',!filter],['unread',filter==='new'],['working',filter==='running']])
      button(cmd).setAttribute('aria-pressed',String(on))
    scroll.setAttribute('aria-label',compact?'精简，仅直接标记的工作区与 Bot':'层级，已标记的工作区分支与 Bot')
    search.placeholder='搜索项目、工作区或 Bot'
    const bar=$('.ov-inherited')
    bar.hidden=!compact||!inherited
    bar.querySelector('span').textContent=bar.hidden?'':'另有 '+inherited+' 个分支未读'
    const warnings=[]
    if(stale)warnings.push('刷新失败，显示上次成功读取的内容')
    if(!compact&&!tree.ok)warnings.push('未取得本机频次')
    else if(!compact&&tree.root.partial)warnings.push('部分对话缺少频次记录')
    if(!model.s.schedules?.ok)warnings.push('定时任务暂时无法核实')
    else if(model.s.schedules.partial)warnings.push('部分定时记录未核实')
    if(model.s.desk?.available===false)warnings.push('工作区标记暂不可用，请刷新重试')
    if([...pinned].some(id=>!tree.nodes.has(id)))warnings.push('部分已标记的分支不在本次清单中')
    if(model.s.warnings?.length)warnings.push('本机清单有未核实项')
    $('#ov-warning').hidden=!warnings.length
    $('#ov-warning').textContent=warnings.join(' · ')
    $('.pc-key-unknown').hidden=!tree.root.partial
    $('.ov-paused').hidden=!tree.root.entries.some(n=>n.row.timer==='paused')
    $('.ov-history').hidden=!tree.root.entries.some(n=>n.row.timer==='history')
    $('#ov-span').value=String(span)
    $('#ov-mode').value=personal?'me':'all'
  }
  function align(){
    scrollFrame=0
    if(!scroll.clientHeight)return
    if(compact){oldX=0;oldY=scroll.scrollTop;return}
    if(!plan)return
    const {scrollLeft:x,scrollTop:y,clientHeight:h,clientWidth:w}=scroll
    oldX=x;oldY=y
    heads.style.transform=`translateX(${-x}px)`
    const end=scroll.scrollWidth-w
    $('.ov-pages').hidden=end<2
    button('left').disabled=x<=1
    button('right').disabled=x>=end-1
    const shifted=new Set()
    for(const b of plan.boxes){
      if(b.high===b.low)continue
      const pos=OverviewData.position(b,y,h,plan.step)
      if(pos===b.y)continue
      b.y=pos;b.dom.style.top=pos+'px'
      shifted.add(b)
    }
    if(shifted.size)for(const e of plan.edges)if(shifted.has(e.a)||shifted.has(e.b))
      e.dom.setAttribute('d',OverviewData.curve(e.a,e.b))
  }
  function deskScope(){
    const scope=OverviewData.selection(tree,pinned)
    if(!filter){
      if(preview)for(const id of OverviewData.selection(tree,[preview],false))scope.add(id)
      return scope
    }
    const active=[...scope].filter(id=>{
      if(filter==='new')return unread.has(id)
      const n=tree.nodes.get(id)
      return n?.kind==='space'&&n.running&&isWatched(n)
    })
    return OverviewData.selection(tree,active,false)
  }
  function blank(){
    if(model.s.desk?.available===false)return icon('alert')+'<b>无法读取工作区标记</b><button data-do="step">重新读取</button>'
    if(search.value.trim()||filter){
      const text=search.value.trim()?'没有匹配的标记':filter==='new'?
        (compact&&inherited?'直接标记的条目暂无未读':'没有已完成未读的条目'):'当前没有运行中的条目'
      return icon('find')+'<b>'+text+'</b><button data-ov="home">清除筛选</button>'
    }
    return icon('bookmark')+'<b>标记常用的工作区和 Bot</b><p>'+
      (compact?'精简模式仅显示直接标记的条目。':'标记项目可跟进整个分支。')+'</p>'+
      (model.mask?'':'<button data-ov="mark">添加标记</button>')+
      (compact&&pinned.size?'<button data-ov="hierarchy">查看已跟进的层级</button>':'')
  }
  function render({reset=false,anchor='',seek=false}={}){
    if(!tree||el.hidden||!styled()||!scroll.clientWidth||!scroll.clientHeight)return
    if(reset||seek||anchor)releaseAnchor()
    // A refresh can beat the scroll event and the next animation frame.
    // Read the live offsets before replacing rows, except on the initial restore.
    if(lastSize&&!reset){oldX=scroll.scrollLeft;oldY=scroll.scrollTop}
    const old=plan?.byId.get(anchor)
    const previous=old&&old.low-scroll.scrollTop
    const selected=document.hasFocus()&&el.getRootNode().activeElement
    const ref=selected&&scroll.contains(selected)?selected.closest('[data-ov-id]')?.dataset.ovId:''
    function restoreFocus(container){
      if(!ref)return
      if(selected.dataset.cardTag){
        const tags=container.querySelectorAll(`[data-ov-id="${ref}"] [data-card-tag]`)
        Array.from(tags).find(t=>t.dataset.cardTag===selected.dataset.cardTag)?.focus({preventScroll:true})
        return
      }
      const field=selected.dataset.create?'create':selected.dataset.ovFork?'ov-fork':selected.dataset.ovPin?'ov-pin':'ov-visit'
      container.querySelector(`[data-${field}="${ref}"]`)?.focus({preventScroll:true})
    }
    const width=scroll.clientWidth,height=scroll.clientHeight
    lastSize=width+'x'+height
    const totals=OverviewData.statusCounts(tree,pinned,compact,search.value,ProjectTree)
    for(const [key,count,label] of [['working',totals.running,'工作中'],['unread',totals.unread,'已完成未读']]){
      const tab=button(key)
      tab.querySelector('.ov-count').textContent=count
      tab.classList.toggle('populated',count>0)
      tab.title=`只看${label}，共 ${count} 项`
      tab.setAttribute('aria-label',tab.title)
    }
    const items=OverviewData.marked(tree,pinned,search.value,filter==='new'?'unread':filter)
      .filter(n=>compact||n.kind==='bot')
    flat.hidden=!items.length
    flat.innerHTML=items.map(tile).join('')
    if(compact){
      plan=null
      chart.hidden=true;$('.ov-header').hidden=true;$('.ov-pages').hidden=true
      for(const group of [cards,lines,bands,heads])group.replaceChildren()
      empty.hidden=!!items.length
      if(!items.length)empty.innerHTML=blank()
      placeScroll(0,reset?0:oldY)
      restoreFocus(flat)
      return
    }
    plan=OverviewData.layout(tree,ProjectTree,{width,height,ids,query:search.value,full:true,expanded,folded,scope:deskScope(),
      showStatus:n=>n.tags.length||n.unread||n.kind==='space'&&n.running&&isWatched(n)})
    chart.hidden=$('.ov-header').hidden=!plan.boxes.length
    const {boxes,totalWidth:w,totalHeight:h,padding,cardWidth:card,cardHeight,step}=plan
    el.style.setProperty('--ov-width',card+'px')
    el.style.setProperty('--ov-height',cardHeight+'px')
    el.classList.toggle('ov-tight',card<180)
    chart.style.width=heads.style.width=w+'px'
    chart.style.height=h+'px'
    heads.innerHTML=plan.columns.map((col,i)=>`<div style="left:${col[0].x}px">${icon(!i?'folder':'branch')}<b>${levels[i]||'下级分支'}</b></div>`).join('')
    bands.innerHTML=plan.bands.map(b=>`<i style="top:${b.start*step+plan.padY}px;height:${(b.end-b.start)*step}px;--c:${b.tint}"></i>`).join('')
    lines.setAttribute('width',w);lines.setAttribute('height',h)
    lines.innerHTML=plan.edges.map(wire).join('')
    cards.innerHTML=boxes.map(row).join('')
    plan.edges.forEach((e,i)=>e.dom=lines.children[i])
    boxes.forEach((b,i)=>b.dom=cards.children[i])
    live=null;chart.classList.remove('ov-lit')
    empty.hidden=!!(boxes.length||items.length)
    if(!boxes.length&&!items.length)empty.innerHTML=blank()
    const target=plan.byId.get(anchor)
    let y=reset?0:oldY,x=reset?0:oldX
    if(target&&old)y=target.low-clamp(previous,step/2,height-step/2)
    if(seek){
      const hit=filter&&!plan.filter?
        boxes.find(b=>filter==='new'?unread.has(b.n.id):b.n.kind==='space'&&b.n.running&&isWatched(b.n)):
        boxes.find(b=>b.matched)
      if(hit){x=Math.max(0,hit.x+card+padding-width);y=hit.low-height/2}
    }
    placeScroll(x,y)
    restoreFocus(scroll)
  }
  function highlight(id){
    if(!plan||live===id)return
    live=id
    const node=plan.byId.get(id)
    chart.classList.toggle('ov-lit',!!node)
    if(!node)return
    const group=new Set()
    for(let p=node;p;p=p.parent)group.add(p)
    function collect(b){for(const c of b.children){group.add(c);collect(c)}}
    collect(node)
    for(const b of plan.boxes){
      b.dom.classList.toggle('ov-path',group.has(b))
      b.edge?.dom.classList.toggle('ov-path',group.has(b))
    }
  }
  function clearFolds(){expanded.clear();folded.clear()}
  function update(data,failed=false){
    model=data;stale=failed
    pinned=new Set(data.s.desk?.pins||[])
    if(pinned.has(preview))preview=''
    unread=new Set(data.s.desk?.unread||[])
    if(compact===undefined)compact=preferences().compact
    tree=ProjectTree.build(model,span,personal,{bots:true})
    duplicates=OverviewData.duplicateLabels(tree,pinned)
    inherited=OverviewData.inheritedUnread(tree,pinned)
    const saved=model.s.projectOrder?.ids||[]
    ids=OverviewData.ordered(tree,[...saved,...ids]).filter(n=>n.kind==='project').map(n=>n.id)
    controls();render()
  }
  async function change(op,id){
    if(model.mask||!model.s.desk?.available)return
    if(op==='add'||op==='remove'){
      if(await bookmark(id,op)&&model&&!model.mask)toast(op==='add'?'已加入工作区':'已从工作区移除，原条目保留')
      return
    }
    if(changing)return
    changing=true
    const rev=model.s.desk.rev
    try{
      const result=await watch(id?{op,id,rev}:{op,rev})
      if(!model||model.mask)return
      const messages={read:'已标为已读',readAll:'工作区提醒已全部读完',readPinned:'直接标记的提醒已读'}
      const errors={stale:'工作区已有更新，请核对后再试',busy:'正在保存，请稍后再试',limit:'已达到标记上限，请先移除不再跟进的分支'}
      toast(result.ok?messages[op]:errors[result.code]||'工作区未保存，请刷新后再试')
    }finally{changing=false}
  }
  function reveal(id){
    releaseAnchor()
    const node=tree.nodes.get(id)
    if(!node)return false
    // Bots live in the flat section in both modes, below the tree in hierarchy.
    // Keep the current search when it already includes the new bookmark.
    if(compact||node.kind==='bot'){
      const find=()=>flat.querySelector(`[data-ov-visit="${id}"]`)
      if(node.kind!=='bot'||!find()){
        search.value='';filter='';controls();render()
      }
      const hit=find()
      if(!hit)return false
      const card=hit.closest('.flat-card')
      const block=node.kind!=='bot'?'nearest':card.offsetHeight>scroll.clientHeight?'start':'center'
      card.scrollIntoView({block,inline:'nearest'})
      hit.focus({preventScroll:true})
      align()
      return true
    }
    search.value='';filter=''
    preview=!isWatched(node)?id:''
    for(const a of tree.path(node).slice(0,-1)){folded.delete(a.id);expanded.add(a.id)}
    controls();render()
    const hit=plan.byId.get(id)
    if(!hit)return false
    scroll.scrollLeft=Math.max(0,hit.x+hit.width+plan.padding-scroll.clientWidth)
    scroll.scrollTop=hit.low-scroll.clientHeight/2
    align()
    hit.dom.querySelector('.ov-main').focus({preventScroll:true})
    if(preview)speech('本次临时显示未跟进的新工作区')
    return true
  }
  function focusMode(next){
    preview=''
    filter=next;clearFolds();controls();render({reset:true,seek:!!next})
  }
  function fold(id){
    const b=plan.byId.get(id)
    if(!b?.canFold)return
    function resetChildren(n){
      for(const c of n.children){
        folded.delete(c.id);expanded.delete(c.id);resetChildren(c)
      }
    }
    resetChildren(b.n)
    if(b.limited){expanded.add(id);folded.delete(id)}
    else{folded.add(id);expanded.delete(id)}
    render({anchor:id})
    const now=plan.byId.get(id)
    if(now?.children.length&&scroll.clientWidth<now.width*2+plan.gap+plan.padding*2)
      scroll.scrollLeft=Math.max(0,now.x+2*now.width+plan.gap+plan.padding-scroll.clientWidth)
    speech((b.limited?'已展开':'已收起')+b.n.label)
  }
  function visit(id){
    const node=tree.nodes.get(id)
    if(!node)return
    if(node.kind==='bot'){if(!model.mask)openBot(id);return}
    if(compact&&node.workspaceId&&!model.mask){workspace(node.workspaceId);return}
    if(compact){if(!model.mask)inspect(node);return}
    const b=plan.byId.get(id)
    if(!b)return
    const n=b.n
    if(n.workspaceId&&!model.mask){workspace(n.workspaceId);return}
    if(b.canFold){fold(id);return}
    if(n.kind==='project'&&!model.mask){edit(n.id);return}
    dialog(types[n.kind],`<h3>${E(n.label)}</h3><p>当前没有可显示的下级工作区。</p>`)
  }
  function home(){search.value='';filter='';clearFolds();controls();render({reset:true})}
  function mode(next,showUnread=false){
    if(compact===next)return
    compact=next;preview='';oldX=oldY=0
    saveLayout({op:'desk',mode:compact?'compact':'hierarchy'})
    if(showUnread){
      search.value='';focusMode('new')
      button('unread').focus({preventScroll:true})
    }else home()
  }
  function back(){
    if(search.value){search.value='';search.blur();clearFolds();render({reset:true});return}
    home()
  }
  function leave(){releaseAnchor();preview='';highlight(null)}
  function clear(){
    leave()
    pinned.clear();unread.clear();duplicates.clear();inherited=0;filter=''
    tree=model=plan=null
    oldX=oldY=0;lastSize='';search.value='';clearFolds()
    for(const group of [cards,lines,bands,heads,empty,flat])group.replaceChildren()
  }
  function help(){
    dialog('怎样使用工作区',`<h3>精简</h3><p>只列出直接标记的工作区与 Bot。点「＋标记」切到 Bot，点名称或书签即可加入。看到「已选」后点「完成」，列表会定位到刚加入的 Bot。搜索或筛选挡住它时会显示全部。再次点书签取消标记。侧栏和大图分开记住显示模式。</p>
    <p>同名工作区下方会标明项目，也可以用项目名搜索。「另有分支未读」指通过上级跟进、未单独标记的工作区，点「查看分支」进入层级的未读列表。</p>
    <h3>层级</h3><p>标记项目或工作区后，可以看到它的上级路径和下级分支。仅用于定位的上级不会触发提醒。独立标记的 Bot 列在下方。</p>
    <h3>状态与跳转</h3><p>蓝色「工作中」表示当前有任务在运行，绿色「已完成未读」表示仍有未确认的完成提醒。两种标签可以同时出现。筛选数字按工作区和 Bot 计数，同一条目可以同时出现在两项筛选中。点 #标签 可以筛选同一标签，再点一次取消。点名字打开工作区或 Bot 主对话，点对勾将这一项的提醒标为已读。</p>
    <p>从右侧点 Bot 打开聊天时，地图会在右侧恢复一次。滚动列表或切换面板后可以继续自由浏览。</p>
    <p>⌥F2 打开下一条未读 Bot 对话或定位到所属工作区。普通工作区会保留未读提醒。精简模式的「全部已读」只处理直接标记的条目。按 ⌥F1 或 ⇧⌘M 返回地图。</p>`,true)
  }
  const actions={home,compact:()=>mode(true),hierarchy:()=>mode(false),branches:()=>mode(false,true),mark:markDialog,help,
    working:()=>focusMode('running'),unread:()=>focusMode('new'),deskAll:()=>focusMode(''),readAll:()=>change(compact?'readPinned':'readAll'),
    left:()=>{scroll.scrollLeft-=plan.cardWidth+plan.gap},
    right:()=>{scroll.scrollLeft+=plan.cardWidth+plan.gap}}
  el.addEventListener('click',e=>{
    const b=e.target.closest('button')
    if(!b||b.disabled||!model)return
    const v=b.dataset
    if(v.ov&&Object.hasOwn(actions,v.ov))actions[v.ov]()
    else if(v.create&&!model.mask){
      const n=tree.nodes.get(v.create)
      if(n?.canBranch)createDialog(n,scope(n))
    }
    else if(v.ovPin)change(pinned.has(v.ovPin)?'remove':'add',v.ovPin)
    else if(v.ovRead)change('read',v.ovRead)
    else if(v.ovVisit)visit(v.ovVisit)
    else if(v.ovFork)fold(v.ovFork)
    else if(v.ovInspect&&!model.mask){
      const n=tree.nodes.get(v.ovInspect)
      if(n)inspect(n)
    }
    else if(v.ovEdit&&!model.mask)edit(v.ovEdit)
  })
  for(const evt of ['pointerover','focusin'])cards.addEventListener(evt,e=>{
    const card=e.target.closest('[data-ov-id]')
    highlight(card?.dataset.ovId)
    if(evt==='focusin'&&card&&e.target.matches('.new-branch:is(:focus-visible,:not(:hover))')){
      // Focusing the hidden action changes its position when the toolbar appears.
      card.scrollIntoView({block:'nearest',inline:'nearest'})
      align()
    }
  })
  for(const evt of ['pointerout','focusout'])cards.addEventListener(evt,e=>{
    if(!e.relatedTarget?.closest?.('[data-ov-id]'))highlight(null)
  })
  scroll.addEventListener('scroll',()=>{
    if(!scroll.clientHeight)return
    if(botAnchor&&scroll.scrollTop!==oldY&&lastSize===scroll.clientWidth+'x'+scroll.clientHeight)releaseAnchor()
    if(!scrollFrame)scrollFrame=requestAnimationFrame(align)
  },{passive:true})
  search.oninput=()=>{clearFolds();render({reset:true,seek:!!search.value})}
  search.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){e.preventDefault();search.value='';search.blur();clearFolds();render({reset:true})}
    if(e.key==='Enter')scroll.querySelector('.ov-found .ov-main,.flat-visit')?.focus()
  }
  $('#ov-span').onchange=e=>{span=+e.target.value;update(model,stale)}
  $('#ov-mode').onchange=e=>{personal=e.target.value==='me';update(model,stale)}
  // In a background webview a second animation frame may arrive much later.
  // Reposition the existing row immediately without resizing observed content.
  new ResizeObserver(()=>{
    if(botAnchor&&lastSize&&tree&&!el.hidden&&scroll.clientHeight)placeScroll(scroll.scrollLeft,oldY)
    requestAnimationFrame(()=>{
      if(!tree||el.hidden||!scroll.clientWidth||!scroll.clientHeight)return
      if(lastSize!==scroll.clientWidth+'x'+scroll.clientHeight)render()
    })
  }).observe(scroll)
  return {home,reveal,isPreview:id=>preview===id,update,loading,clear,note,back,leave,help,position,restore,focus:()=>{search.focus();search.select()}}
}
