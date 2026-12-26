// Project → Bot → conversation. The connector layer follows the selected cards on scroll.
function createOwners({el,span,btn,icon,rowCard,paint,dismiss,toast,view,projected,saveMeta,ready,demo,organized}) {
  const $=key=>document.getElementById(key)
  const pane=$('owners')
  const code=MapGroups.tagCode
  const selected={project:'',bot:''}
  let scrollers=[],selectedScroll=null,layoutFrame
  const same=(x,y)=>code(x)===code(y)
  const pctTag=tag=>{
    let n=0
    for(const ch of code(tag))n=(n*31+ch.codePointAt(0))%6
    return 'tone'+n
  }
  const entity=id=>projected().entities.get(id)
  const labelFor=e=>e.kind==='bot'?'Bot':'项目'
  // A native select can be operated by keyboard but cannot wrap its selected option.
  function fullChoice(select){
    const field=span('','fullChoice'),text=span('')
    text.setAttribute('aria-hidden','true')
    const sync=()=>{text.textContent=select.selectedOptions[0]?.textContent||''}
    sync()
    select.addEventListener('change',()=>queueMicrotask(sync))
    field.append(text,select)
    return field
  }
  function chooseTag(value){
    view.tag=same(view.tag,value)?'':value
    view.focus=''
    view.collapsed.clear()
    view.page=0
    dismiss()
    paint()
    $('tagList').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true})
  }
  function chip(tag,action,label){
    const button=btn('tagChip '+pctTag(tag),label||'筛选标签 '+tag,action||(()=>chooseTag(tag)),span(tag,'clip'))
    toggleChip(button,!action && same(view.tag,tag))
    return button
  }
  function toggleChip(button,active){button.setAttribute('aria-pressed',String(active))}
  function tagLine(e,limit=2){
    const line=el('div','tagLine')
    for(const tag of MapGroups.visibleTags(e.tags,view.tag,limit))line.append(chip(tag))
    if(e.tags.length>limit)line.append(btn('tagRemainder','查看全部标签',()=>showTags(e.id),'+'+(e.tags.length-limit)))
    return line
  }
  function showTags(id){
    const e=entity(id)
    if(!e||view.mask)return
    dismiss()
    const box=$('orgEditor'),title=e.name+' · 全部标签'
    const head=el('div','between')
    head.append(span(title),btn('square','关闭标签',()=>dismiss(),icon('close')))
    const tags=el('div','editorBody tagLine allTags')
    for(const tag of e.tags)tags.append(chip(tag))
    box.setAttribute('aria-label',title)
    box.append(head,tags,btn('secondary','编辑标签与归属',()=>edit(id),'编辑标签与归属'))
    box.showModal()
  }
  function toolbar(){
    const p=projected(),bar=$('organizeBar'),list=$('tagList')
    bar.hidden=view.mask || !p.entities.size
    list.replaceChildren()
    if(bar.hidden)return
    const tags=[...p.tagMap.values()].sort((a,b)=>a.localeCompare(b,'zh-CN'))
    if(view.tag&&!p.tagMap.has(code(view.tag)))tags.unshift(view.tag)
    if(!tags.length){
      list.append(span('点项目或 Bot 旁的标签图标开始设置','barHint'))
      return
    }
    const all=btn('anyTag','显示所有标签',()=>chooseTag(''),'全部标签')
    toggleChip(all,!view.tag)
    list.append(all)
    let active
    for(const label of tags){
      const node=chip(label)
      if(same(label,view.tag))active=node
      list.append(node)
    }
    if(active)list.scrollLeft=Math.max(0,active.offsetLeft-list.clientWidth/2)
    else list.scrollLeft=0
  }
  function editButton(e,caption=false){
    const title='编辑'+labelFor(e)+'「'+e.name+'」的标签与归属'
    const b=btn('editOwner',title,()=>edit(e.id),icon('tag',15))
    if(caption)b.append('编辑')
    b.dataset.edit=e.id
    return b
  }
  function edit(id){
    if(view.mask||!entity(id))return
    const p=projected(),e=entity(id)
    const box=$('orgEditor')
    if(!view.editing)dismiss()
    view.detail='organization'
    view.editing=e.id
    box.replaceChildren()
    box.setAttribute('aria-label','标签与归属')
    const form=el('div','editorBody')
    const line=el('div','between')
    line.append(span('标签与归属'),btn('square','关闭设置',()=>dismiss(),icon('close')))
    const picker=el('select','objectPicker')
    picker.setAttribute('aria-label','选择要设置的项目或 Bot')
    for(const [name,items] of [['项目',p.projects],['Bot',p.bots]]){
      const group=el('optgroup')
      group.label=name
      for(const [key,label] of items)group.append(new Option(label,key))
      picker.append(group)
    }
    picker.value=e.id
    const head=el('label','formLabel','当前'+labelFor(e))
    head.htmlFor=picker.id='entityPicker'
    box.append(line,form)
    form.append(head,e.kind==='bot'?fullChoice(picker):picker)
    if(!box.open)box.showModal()
    if(!ready()){
      picker.disabled=true
      form.append(el('p','prompt','设置暂时无法读取，请刷新后再试。'))
      return
    }
    const draft=MapGroups.tagDraft(e.tags,p.tagMap)
    const tagHeading=el('div','between tagHeading')
    const count=el('h3')
    count.setAttribute('aria-live','polite')
    const field=el('input','tagField')
    field.type='text'
    field.autocomplete='off'
    field.placeholder='输入标签，回车添加'
    field.maxLength=610
    field.setAttribute('aria-label','输入标签')
    const fieldRow=el('div','tools')
    fieldRow.append(field,btn('secondary','添加标签',()=>{if(accept())field.focus()},'添加'))
    const choices=el('div','tagDraft suggestions')
    choices.setAttribute('role','group')
    choices.setAttribute('aria-label','点选标签，再点一次取消')
    const note=el('p','short')
    const error=el('p','editError')
    error.setAttribute('role','alert')
    const buttons=new Map()
    const limit=Math.max(8,e.tags.length)
    let saving=false,expanded=false
    const more=btn('tagExpand','展开全部标签',()=>{
      expanded=!expanded
      showChoices()
    })
    more.setAttribute('aria-controls',choices.id='tagChoices')
    tagHeading.append(count,more)
    // Keep the checked and unchecked controls in their original positions.
    // Only an explicit collapse or expand changes the visible set.
    function showChoices(){
      let i=0
      for(const [key,button] of buttons){
        button.hidden=!expanded&&i>=limit&&!draft.selected.has(key)
        i++
      }
      more.hidden=buttons.size<=limit
      more.textContent=expanded?'收起标签':'全部 '+buttons.size+' 个 ›'
      more.title=expanded?'收起标签':'展开全部标签'
      more.setAttribute('aria-label',more.title)
      more.setAttribute('aria-expanded',String(expanded))
    }
    function updateDraft(message=''){
      error.textContent=message
      if(message)return false
      count.textContent='标签 · 已选 '+draft.selected.size+' / 12'
      const previous=buttons.size
      for(const [key,tag] of draft.choices){
        let button=buttons.get(key)
        if(!button){
          button=chip(tag,()=>updateDraft(draft.toggle(tag)),'标签 '+tag)
          buttons.set(key,button)
          choices.append(button)
        }
        toggleChip(button,draft.selected.has(key))
      }
      if(previous!==buttons.size||!buttons.size)showChoices()
      choices.hidden=!buttons.size
      note.textContent=buttons.size?'点选标签，再点一次取消。可用顿号或逗号分隔新标签。':'还没有标签。输入名称后按回车，或直接保存。'
      return true
    }
    function accept(){
      if(!updateDraft(draft.add(field.value)))return false
      const last=field.value.normalize('NFKC').split(/[,、;\n]/u).map(code).filter(Boolean).pop()
      if(last&&buttons.has(last)){
        const button=buttons.get(last)
        button.hidden=false
        button.scrollIntoView({block:'nearest'})
      }
      field.value=''
      return true
    }
    field.addEventListener('keydown',event=>{
      if(event.isComposing)return
      if(event.key==='Enter'){event.preventDefault();accept()}
    })
    updateDraft()
    form.append(tagHeading,choices,fieldRow,note)
    function select(label,current,items,empty,except=new Set()){
      const control=el('select','orgSelect')
      control.setAttribute('aria-label',label)
      const key='editor-'+(box.querySelectorAll('select').length)
      const cap=el('label','formLabel',label)
      cap.htmlFor=control.id=key
      control.add(new Option(empty,''))
      if(current&&!items.has(current))control.add(new Option('原关联暂不可用',current))
      for(const [key,name] of items)if(!except.has(key))control.add(new Option(name,key))
      control.value=current
      form.append(cap,e.kind==='bot'&&items===p.bots?fullChoice(control):control)
      return control
    }
    let home
    if(e.kind==='bot'){
      home=select('默认项目',e.project,p.projects,'不指定项目')
      form.append(el('p','short','仅用于没有项目记录的对话和待办。已有工作区归属和单独指定的项目优先。'))
    }
    const parent=select(e.kind==='bot'?'上级 Bot':'上级项目',e.parent,e.kind==='bot'?p.bots:p.projects,'无上级',MapGroups.descendants(id,p.entities))
    const save=btn('primary','保存标签与归属',async()=>{
      if(saving||!accept())return
      const tags=draft.values()
      saving=true
      const controls=Array.from(box.querySelectorAll('button,input,select'))
      for(const c of controls)c.disabled=true
      const result=await saveMeta({id:e.id,kind:e.kind,tags:tags.slice(),parent:parent.value,project:home?.value||'',rev:e.rev})
      saving=false
      for(const c of controls)c.disabled=false
      if(!result.ok){
        const info={cycle:'不能将下级设为上级。',missing:'该对象已变化，请刷新后重新选择。',tags:'请核对标签的长度和数量。',busy:'另一个修改正在保存，请稍后再试。',stale:'其他窗口已修改该项，请关闭后刷新再编辑。'}
        error.textContent=info[result.code]||'未能保存，请刷新后重试。'
        return
      }
      if(view.editing!==id)return
      if(view.tag && e.tags.some(t=>same(t,view.tag)) && !tags.some(t=>same(t,view.tag)))view.tag=''
      if(view.mode==='owners'){
        if(e.kind==='bot'){
          selected.bot=e.id
          if(home.value)selected.project=home.value
        }else selected.project=e.id
        selectedScroll='both'
      }
      dismiss()
      organized(demo?'已更新示例，重新打开后复原':'标签与归属已保存到本机地图',e.tags.filter(t=>!draft.selected.has(code(t))))
    },'保存')
    picker.onchange=()=>{
      if(draft.changed()||field.value.trim()||parent.value!==e.parent||(home?.value||'')!==e.project){
        picker.value=e.id
        error.textContent='请先保存当前修改，或关闭后放弃修改。'
        return
      }
      edit(picker.value)
    }
    form.append(el('p','short',demo?'示例改动仅在此页面生效。':'上级关系仅在地图上展示，不改变 Orca 的权限或派工。'))
    box.append(error,save)
    const subs=[...p.entities.values()].filter(x=>x.parent===id)
    if(subs.length)form.append(el('h3','','直属下级'),el('p','',subs.map(x=>x.name).join('、')))
    form.scrollTop=0
    picker.focus({preventScroll:true})
  }
  $('orgEditor').oncancel=event=>{
    event.preventDefault()
    if(!$('orgEditor').querySelector('.primary:disabled'))dismiss()
  }
  $('organize').prepend(icon('tag',15))
  $('organize').onclick=()=>{
    const p=projected()
    const id=view.mode==='owners'?[selected.bot,selected.project].find(x=>entity(x)):view.focus
    const kind=view.mode==='bots'?'bot':view.mode==='projects'?'project':''
    const first=kind&&(p.groups.find(g=>entity(g.id)?.kind===kind)||[...p.entities.values()].find(e=>e.kind===kind))
    edit(entity(id)?id:first?.id||p.entities.keys().next().value)
  }
  function drawLinks(){
    if(pane.hidden||pane.classList.contains('compact')||scrollers.length!==3)return
    const bounds=pane.getBoundingClientRect()
    const svg=pane.querySelector('svg.connectors')
    if(!svg)return
    svg.replaceChildren()
    const subordinates=new Set()
    // Explicit parent links stay within one column. A project link alone never implies a supervisor.
    for(const lane of scrollers.slice(0,2)){
      const box=lane.getBoundingClientRect()
      const cards=new Map(Array.from(lane.querySelectorAll('.ownerCard'),c=>[c.dataset.entity,c]))
      for(const [id,card] of cards){
        const parent=cards.get(entity(id)?.parent)
        if(!parent)continue
        const source=parent.getBoundingClientRect(),target=card.getBoundingClientRect()
        const a=source.bottom-bounds.top,b=target.top+target.height/2-bounds.top
        if(target.top>box.bottom||target.bottom<box.top||source.bottom<box.top||b<=(a+5)||target.left-source.left<10)continue
        const x=source.left+5-bounds.left,end=target.left-bounds.left
        const line=document.createElementNS('http://www.w3.org/2000/svg','path')
        line.setAttribute('d','M'+x+' '+a+' V'+(b-5)+' q0 5 5 5 H'+end)
        line.setAttribute('class','superior '+(lane===scrollers[0]?'projectLink':'botLink'))
        svg.append(line)
        subordinates.add(card)
      }
    }
    for(let i=0;i<2;i++){
      const start=scrollers[i].querySelector('.chosen')
      if(!start)continue
      const p=start.getBoundingClientRect(),l=scrollers[i].getBoundingClientRect()
      const r=scrollers[i+1].getBoundingClientRect()
      const x1=p.right-bounds.left,y1=Math.max(l.top+2,Math.min(l.bottom-2,p.top+p.height/2))-bounds.top
      for(const dest of scrollers[i+1].children){
        if(!dest.matches('.ownerCard,.ownerRow')||subordinates.has(dest))continue
        const end=dest.getBoundingClientRect(),cy=end.top+end.height/2
        if(cy<r.top||cy>r.bottom)continue
        const x2=end.left-bounds.left,y2=cy-bounds.top
        const line=document.createElementNS('http://www.w3.org/2000/svg','path')
        line.setAttribute('d','M'+x1+' '+y1+' C'+(x1+(x2-x1)*.64)+' '+y1+' '+(x2-(x2-x1)*.64)+' '+y2+' '+x2+' '+y2)
        line.setAttribute('class',dest.classList.contains('chosen')?'bright':'wire'+i)
        svg.append(line)
      }
    }
  }
  function relink(){
    if(layoutFrame)cancelAnimationFrame(layoutFrame)
    layoutFrame=requestAnimationFrame(drawLinks)
  }
  function statusText(rows){
    for(const state of ['attention','error','running']){
      const count=rows.filter(r=>r.status===state).length
      if(count)return span(count+' '+({attention:'待确认',error:'异常',running:'运行'})[state],'badge '+state)
    }
    return null
  }
  function jump(project,bot=''){
    dismiss()
    selected.project=project
    selected.bot=bot
    selectedScroll=bot?'bot':'project'
    paint(true)
  }
  function render(compact){
    const p=projected(),groups=p.ownerGroups
    const old=scrollers.map(x=>x.scrollTop)
    const was={...selected}
    const group=groups.find(g=>g.id===selected.project)||groups[0]
    const unit=group?.units.find(u=>u.id===selected.bot)||group?.units[0]
    selected.project=group?.id||''
    selected.bot=unit?.id||''
    scrollers=[]
    pane.replaceChildren()
    pane.classList.toggle('compact',compact)
    if(!group)return
    const lanes=el('div','lanes')
    pane.append(lanes)
    function lane(label,count,index){
      const section=el('section','ownerLane lane'+index)
      const head=el('div','laneTitle')
      head.append(span(label),span(count,'laneCount'))
      const content=el('div','laneContent')
      content.setAttribute('aria-label',label)
      content.onscroll=relink
      section.append(head,content)
      lanes.append(section)
      scrollers.push(content)
      return {content,head}
    }
    const left=lane('项目',groups.filter(g=>g.id!=='other').length,0)
    const middle=lane('Bot 与工作区',group.units.length,1)
    const right=lane('对话与任务',unit?.rows.length||0,2)
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('class','connectors')
    svg.setAttribute('aria-hidden','true')
    pane.append(svg)
    function navigateTo(id){
      const e=entity(id)
      if(!e)return
      let locate=e.kind==='project'?groups.find(g=>g.id===id):groups.find(g=>g.id===group.id&&g.units.some(u=>u.id===id))||
        groups.find(g=>g.units.some(u=>u.id===id))
      if(!locate){toast('当前筛选未包含这个上级');return}
      jump(locate.id,e.kind==='bot'?e.id:'')
      selectedScroll='both'
      align()
    }
    function card(entry,index){
      const isProject=index===0
      const e=entity(entry.id)
      const target=isProject?group:unit
      const chosen=entry.id===target?.id
      const block=el('div','ownerCard'+(chosen?' chosen':'')+(entry.depth?' indented':''))
      block.dataset.entity=entry.id
      if(!compact&&entry.depth)block.style.marginLeft=Math.min(3,entry.depth)*17+'px'
      const title=el('div','ownerTop')
      const tile=span('','tile')
      tile.append(icon(isProject||entry.id==='direct'?'project':'bot',16))
      const choose=key=>isProject?jump(key):jump(group.id,key)
      title.append(tile)
      if(compact){
        const select=el('select','ownerPick')
        select.setAttribute('aria-label',isProject?'切换项目':'切换 Bot 或工作区')
        for(const option of isProject?groups:group.units){
          select.add(new Option((option.depth?'↳ ':'')+option.name+' · '+option.rows.length+' 项',option.id))
        }
        select.value=entry.id
        select.onchange=()=>choose(select.value)
        title.append(isProject?select:fullChoice(select))
      }else{
        const select=btn('ownerPick',(isProject?'查看项目 ':'查看 Bot 或工作区 ')+entry.name,()=>choose(entry.id),span(entry.name,'clip'))
        select.setAttribute('aria-pressed',String(chosen))
        title.append(select)
      }
      if(e&&!view.mask)title.append(editButton(e))
      block.append(title)
      const meta=el('div','ownerMeta')
      if(isProject)meta.append(span(entry.nBots+' 个 Bot'))
      else if(e){
        const basis=entry.origin.has('默认项目')?'默认项目':([...entry.origin].filter(Boolean)[0]||'未指定项目')
        meta.append(span(basis))
      }
      meta.append(span(entry.rows.length+' 项'))
      const stat=statusText(entry.rows)
      if(stat)meta.append(stat)
      if(!compact)block.append(meta)
      const parent=entity(e?.parent)
      if(parent){
        const relation=btn('parentLink','上级 · '+parent.name,()=>navigateTo(parent.id),span('↳ 上级 · '+parent.name,'clip'))
        block.append(relation)
      }
      if(e?.tags.length)block.append(tagLine(e,compact?3:2))
      if(!compact){
        block.addEventListener('click',ev=>{if(!ev.target.closest('button,select'))choose(entry.id)})
      }
      return block
    }
    for(const g of compact?[group]:groups)left.content.append(card(g,0))
    for(const u of compact?(unit?[unit]:[]):group.units)middle.content.append(card(u,1))
    if(!group.units.length){
      const empty=el('div','laneEmpty','当前项目暂无关联的 Bot 或对话。')
      if(!view.mask&&p.bots.size)empty.append(btn('secondary','设置 Bot 默认项目',()=>edit(p.bots.keys().next().value),'设置 Bot 归属'))
      middle.content.append(empty)
    }
    if(unit?.rows.length)for(const r of unit.rows){
      const block=rowCard(r,true)
      block.classList.add('ownerRow')
      block.querySelector('.sub .clip').textContent=r.kind==='chat'?
        (r.home?'主对话 · ':'')+(r.source||'Bot 对话'):r.kind==='item'?'原对话未定位':r.workspace||MapGroups.kinds[r.kind]
      right.content.append(block)
    }else{
      const empty=el('div','laneEmpty',unit?'此处暂无匹配的对话或任务。':'选择有会话的项目继续查看。')
      right.content.append(empty)
    }
    if(unit&&entity(unit.id)){
      const others=groups.filter(g=>g.id!==group.id&&g.units.some(u=>u.id===unit.id))
      if(others.length){
        const wrap=el('div','crossProjects')
        wrap.append(span('此 Bot 还在','short'))
        for(const other of others)wrap.append(btn('jumpProject','查看 '+other.name+' 中的同一 Bot',()=>{
          jump(other.id,unit.id)
          selectedScroll='both'
          align()
        },span(other.name,'clip')))
        right.content.append(wrap)
      }
    }
    function align(){
      const projectChanged=was.project!==selected.project
      const botChanged=was.bot!==selected.bot
      for(let i=0;i<scrollers.length;i++){
        const lane=scrollers[i]
        lane.scrollTop=(i>0&&(projectChanged||selectedScroll==='project'))||
          (i===2&&(botChanged||selectedScroll))?0:(old[i]||0)
        const chosen=lane.querySelector('.chosen')
        if(!compact && chosen&&(selectedScroll==='both'||(i===0&&projectChanged)||(i===1&&botChanged))){
          const r=chosen.getBoundingClientRect(),s=lane.getBoundingClientRect()
          if(r.top<s.top||r.bottom>s.bottom)lane.scrollTop+=r.top-s.top-12
        }
      }
      selectedScroll=null
      relink()
    }
    align()
  }
  function clear(){scrollers=[];pane.replaceChildren()}
  function resetSelection(){selected.project='';selected.bot='';selectedScroll='both'}
  return {render,clear,toolbar,edit,editButton,tagLine,resetSelection}
}
