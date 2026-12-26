'use strict'
// The picker and direct drops use the same stable IDs and guarded group edit.
function createTeams({el,icon,E,dialog,close,toast,context,save,transfer,locate}){
  const root=el.getRootNode(),$=s=>root.querySelector(s)
  const M=MapTeams,selected=new Set()
  const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('')
  const get=id=>context().groups.find(g=>g.id===id)
  const owner=id=>M.owner(context().groups,id)
  const bar=el.querySelector('.pc-layers')
  bar.insertAdjacentHTML('beforeend','<button type="button" class="team-start" aria-label="分组" title="分组 · 选取项目、工作区、Bot 或对话">'+icon('teams')+'<span>分组</span></button>')
  const start=bar.querySelector('.team-start')
  const surface=el.querySelector('.pc-surface')
  surface.insertAdjacentHTML('beforeend','<div class="pc-float team-selection" hidden><button type="button" data-join></button><button type="button" data-cancel title="取消选择" aria-label="取消选择">'+icon('x')+'</button></div>')
  const selection=surface.querySelector('.team-selection')
  const layer=el.querySelector('#pc-teams')
  const stacked=new Set()
  const stage=el.querySelector('#pc-stage')
  stage.insertAdjacentHTML('beforeend','<div class="team-hint" role="status" hidden></div>')
  surface.insertAdjacentHTML('beforeend','<div class="team-feedback" hidden><span role="status"></span><button type="button" data-drop-name hidden>命名</button><button type="button" data-drop-undo>撤销</button></div>')
  const hint=stage.querySelector('.team-hint'),feedback=surface.querySelector('.team-feedback')
  const undo=feedback.querySelector('[data-drop-undo]'),nameNew=feedback.querySelector('[data-drop-name]')
  let marked,timer,serial=0
  function dismiss(){
    serial++
    clearTimeout(timer)
    feedback.hidden=true
    feedback.querySelector('span').textContent=''
    nameNew.onclick=null
    nameNew.hidden=true
    undo.onclick=null
  }
  function unmark(){
    marked?.classList.remove('team-target','team-leaving')
    marked=null
    hint.hidden=true
    hint.textContent=''
  }
  function highlight(hit,pos,origin){
    if(!hit){unmark();return}
    const frame=hit.exit?origin:hit.frame
    const target=frame?layer.querySelector('[data-team="'+frame.id+'"]'):
      el.querySelector('[data-card="'+hit.card.n.id+'"]')
    if(target!==marked){
      unmark()
      if(!target)return
      marked=target
      target.classList.add(hit.exit?'team-leaving':'team-target')
      hint.textContent=hit.exit?'松手移出分组':hit.frame?(hit.frame.group.members.length>=200?'分组已满':'松手加入「'+hit.frame.group.name+'」'):'松手成组 · '+hit.card.n.label
      hint.hidden=false
    }
    const half=hint.offsetWidth/2+6
    hint.style.left=Math.max(half,Math.min(stage.clientWidth-half,pos.x))+'px'
    hint.style.top=Math.max(4,Math.min(stage.clientHeight-38,pos.top<54?pos.bottom+13:pos.top-47))+'px'
  }
  async function combine(source,hit){
    const {groups,scope}=context()
    const change=M.join(groups,source,hit,uid)
    if(!change){toast(hit.frame?.group.members.length>=200?'分组已满，每组最多 200 项':'分组已变化，请重新拖动');return}
    clear()
    const ticket=serial
    const {before,value}=change
    const saved=await save(before,value,null,{drop:hit})
    if(saved)feedbackFor(ticket,scope,before?'已加入':'已创建',saved,()=>save(saved,before,null,{undo:true}),!before)
  }
  async function extract(box,origin,hit){
    const ctx=context()
    const edit=M.release(ctx,box,origin,hit,uid)
    if(!edit){toast(hit.frame?.group.members.length>=200?'分组已满，每组最多 200 项':'分组已变化，请重新拖动');return}
    clear()
    const ticket=serial
    const saved=await transfer(edit,hit)
    if(!saved)return
    const [from,to]=saved.changes
    const text=to?(to.before?'已加入':'已创建'):from.value?'已移出':'已解散'
    feedbackFor(ticket,saved.scope,text,to?.value||from.before,()=>transfer(M.reverse(saved)),to&&!to.before)
  }
  function feedbackFor(ticket,scope,text,group,revert,created=false){
    if(ticket!==serial||scope!==context().scope||el.hidden)return
    const previous=$('#toast')
    if(previous)previous.hidden=true
    const message=feedback.querySelector('span'),label=document.createElement('bdi')
    message.textContent=text
    label.textContent='「'+group.name+'」'
    message.append(label)
    nameNew.hidden=!created
    nameNew.onclick=created?()=>{
      if(ticket!==serial||scope!==context().scope||!available())return
      const current=get(group.id)
      if(!current){dismiss();toast('分组已变化，请重新选择');return}
      rename(current)
    }:null
    feedback.hidden=false
    undo.onclick=async()=>{
      dismiss()
      if(scope!==context().scope||!available())return
      if(await revert())toast('已撤销分组操作')
    }
    timer=setTimeout(dismiss,7000)
  }
  function available(){
    const {model,drawing}=context()
    if(!model||model.mask||el.hidden)return false
    if(!drawing.ready()||model.s.layout?.unavailable){toast('正在读取画布，请稍后重试');return false}
    return true
  }
  function updateSelection(){
    const {model,plan}=context()
    for(const id of selected)if(model?.mask||!plan?.visible.has(id)||owner(id))selected.delete(id)
    selection.hidden=!selected.size
    selection.querySelector('[data-join]').textContent='加入分组 · '+selected.size
    for(const card of el.querySelectorAll('[data-card]'))card.classList.toggle('team-picked',selected.has(card.dataset.card))
  }
  function clear(){
    dismiss();unmark()
    selected.clear();selection.hidden=true
    for(const card of el.querySelectorAll('.team-picked'))card.classList.remove('team-picked')
  }
  function pick(id){
    if(!available())return
    const {tree,drawing}=context()
    if(!M.movable(tree.nodes.get(id))){toast('可选择项目、工作区、Bot 和对话');return}
    dismiss()
    if(owner(id)){toast('已在分组中，可右键编辑分组');return}
    if(drawing.owner(id,'cards')){toast('请先解锁所属方框');return}
    if(selected.has(id))selected.delete(id)
    else if(selected.size<200)selected.add(id)
    else toast('每组最多 200 项')
    updateSelection()
  }
  function render(measuring=false){
    const {model,plan}=context()
    start.hidden=!!model.mask
    if(measuring||model.mask)stacked.clear()
    layer.innerHTML=model.mask?'':(plan.teams||[]).map(frame=>{
      const {group:g,x,y,w,h,head,members}=frame
      const count=frame.count??members.length
      const amount=count===g.members.length?String(count):count+' / '+g.members.length
      const verb=g.collapsed?'展开':'折叠'
      const signals=(frame.running?'，工作中':'')+(frame.unread?'，已完成未读':'')
      const title='单击'+verb+' · 拖动整个分组 · 点铅笔修改组名'+signals
      return '<section class="team-frame tone-'+g.color+(g.collapsed?' team-collapsed':'')+(stacked.has(g.id)?' team-stacked':'')+'" data-team="'+g.id+'" aria-label="'+E(g.name)+'" style="left:'+x+'px;top:'+y+'px;width:'+w+'px;height:'+h+'px">'+
        '<div class="team-head" style="height:'+head+'px">'+
        '<button type="button" class="team-grip" data-team-grip="'+g.id+'" aria-expanded="'+!g.collapsed+'" aria-label="'+verb+'分组 '+E(g.name)+'，'+amount+' 项'+signals+'" title="'+title+'">'+
        icon(g.collapsed?'right':'down')+'<bdi>'+E(g.name)+'</bdi><small title="匹配成员数">'+amount+'</small>'+
        (frame.running?'<i class="team-signal state-working" title="工作中">'+icon('activity')+'</i>':'')+
        (frame.unread?'<i class="team-signal state-unread" title="已完成未读">'+icon('checked')+'</i>':'')+'</button>'+
        '<button type="button" data-team-rename="'+g.id+'" aria-label="修改组名 '+E(g.name)+'" title="修改组名">'+icon('pen')+'</button>'+
        '<button type="button" data-team-add="'+g.id+'" aria-label="编辑分组 '+E(g.name)+'" title="添加或移除成员">'+icon('plus')+'</button>'+
        '<button type="button" data-menu="team:'+g.id+'" aria-label="'+E(g.name)+'，分组操作" aria-haspopup="menu" aria-controls="pc-menu" aria-expanded="false" title="分组操作">'+icon('more')+'</button></div></section>'
    }).join('')
    if(!measuring){updateSelection();return}
    // Use the same title, counter and controls at the actual column width.
    // offsetHeight is in map units, regardless of the current canvas zoom.
    const sizes=new Map()
    const labels=[...layer.querySelectorAll('.team-grip bdi')]
    // Let long titles use the full header width above the controls.
    // Batch reads and writes so large maps only need one extra layout pass.
    const long=labels.filter(label=>label.offsetHeight>40)
    for(const label of long){
      const frame=label.closest('[data-team]')
      stacked.add(frame.dataset.team)
      frame.classList.add('team-stacked')
    }
    for(const label of labels){
      const id=label.closest('[data-team]').dataset.team,h=label.offsetHeight
      if(stacked.has(id))sizes.set(id,h+42)
      else if(h>20)sizes.set(id,h+22)
    }
    return sizes
  }
  const nameField='<input id="team-name" type="text" maxlength="48" autocomplete="off" placeholder="分组名称" aria-label="分组名称" aria-describedby="modalNotice">'
  function bindName(name,submit){
    name.oninput=()=>{name.removeAttribute('aria-invalid');toast('')}
    name.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();submit.click()}
    }
  }
  function validName(name,group){
    const error=M.nameError(context().groups,group?.id,name.value)
    if(!error)return true
    toast(error)
    name.setAttribute('aria-invalid','true')
    name.focus()
    return false
  }
  function rename(group){
    const {scope}=context()
    dialog('修改组名','<div id="team-rename">'+nameField+
      '<div class="dlg-actions"><button type="button" class="btn" data-do="close">取消</button>'+
      '<button type="button" class="btn primary" id="team-rename-save">保存</button></div></div>',false,'team')
    const name=$('#team-name'),submit=$('#team-rename-save')
    name.value=group.name
    bindName(name,submit)
    submit.onclick=async()=>{
      if(submit.disabled||!available()||scope!==context().scope||!validName(name,group))return
      const next=name.value.trim()
      if(next===group.name){close();return}
      submit.disabled=name.readOnly=true
      submit.textContent='保存中…'
      const saved=await save(group,{...group,name:next},null,{rename:true})
      if(!submit.isConnected)return
      if(!saved){
        submit.disabled=name.readOnly=false
        submit.textContent='保存'
        name.focus()
        return
      }
      close();dismiss()
      layer.querySelector('[data-team-rename="'+group.id+'"]')?.focus({preventScroll:true})
      toast('组名已保存')
    }
    name.focus();name.select()
  }
  function openPicker({team,add=[],pos,browse=false}={}){
    if(!available())return
    dismiss()
    const {model,tree,drawing,scope,label,groups}=context()
    drawing.finish()
    const initial=team,canJoin=!team&&add.length&&groups.length
    const rows=M.catalog(model,tree,scope)
    const byId=new Map(rows.map(r=>[r.id,r]))
    const taken=new Map(groups.flatMap(g=>g.members.map(id=>[id,g])))
    const choices={all:'全部',...(scope!=='projects'?{bot:'Bot'}:{}),talk:'对话',...(scope!=='bots'?{project:'项目',space:'工作区'}:{}),picked:'已选'}
    const symbols={project:'folder',bot:'robot',talk:'messages',space:'space'}
    const colors=Object.keys(M.colors)
    let kind='all',picked,limit=80,saving=false,color
    const defaults=M.defaults(groups)
    const draft=uid()
    dialog(team?'编辑分组':canJoin?'加入分组':'新建分组',
      '<div id="team-editor">'+
      (canJoin?'<label>目标分组<select id="team-target" aria-label="目标分组"><option value="">＋ 新建分组</option>'+groups.map(g=>'<option value="'+g.id+'">'+E(g.name)+'</option>').join('')+'</select></label>':'')+
      '<div class="team-title-line">'+nameField+
      '<div class="team-colors" role="group" aria-label="分组颜色">'+colors.map(c=>'<button type="button" class="ink-swatch tone-'+c+'" data-color="'+c+'" aria-label="'+M.colors[c]+'" title="'+M.colors[c]+'"></button>').join('')+'</div></div>'+
      '<div class="team-filter"><div class="team-tabs" role="group" aria-label="成员类型">'+Object.entries(choices).map(([k,v])=>'<button data-type="'+k+'">'+v+'</button>').join('')+'</div>'+
      '<input type="search" id="team-find" autocomplete="off" placeholder="搜索名称、所属 Bot、工作区或标签" aria-label="搜索分组成员"></div>'+
      '<div class="team-results" role="group" aria-label="选择分组成员"></div>'+
      '<div class="team-foot"><span id="team-count" role="status"></span><span class="grow"></span><button class="btn" data-do="close">取消</button><button class="btn primary" id="team-submit"></button></div></div>',false,'team')
    const editor=$('#team-editor'),name=$('#team-name'),find=$('#team-find'),list=$('.team-results'),submit=$('#team-submit')
    function chooseColor(c){
      color=c
      for(const b of editor.querySelectorAll('[data-color]'))b.setAttribute('aria-pressed',String(b.dataset.color===color))
    }
    function refresh(reset=true){
      const top=reset?0:list.scrollTop
      if(reset)limit=80
      const terms=M.norm(find.value).split(/\s+/).filter(Boolean)
      const missing=Array.from(picked).filter(id=>!byId.has(id)).map(id=>({id,name:'暂不可用的成员',source:'可移除或保留，重新出现时自动恢复',tags:[]}))
      const matches=missing.concat(rows).filter(r=>{
        if(kind==='picked'?!picked.has(r.id):kind!=='all'&&kind!==r.kind)return false
        if(!terms.length)return true
        const hay=M.norm([r.name,r.source,...r.tags.map(tag=>'#'+tag)].join(' '))
        return terms.every(t=>hay.includes(t))
      })
      for(const b of editor.querySelectorAll('[data-type]'))b.setAttribute('aria-pressed',String(kind===b.dataset.type))
      list.innerHTML=matches.slice(0,limit).map(r=>{
        const checked=picked.has(r.id),other=taken.get(r.id)
        const block=other&&other.id!==team?.id?'已在「'+other.name+'」':drawing.owner(r.id,'cards')?'方框已锁定':''
        const sub=[M.names[r.kind],r.source,block].filter(Boolean).join(' · ')
        return '<button type="button" class="team-option" data-member="'+r.id+'" data-member-kind="'+(r.kind||'missing')+'" aria-pressed="'+checked+'"'+(block&&!checked?' disabled':'')+'>'+
          icon(symbols[r.kind]||'alert')+'<span><bdi>'+E(r.name)+'</bdi><small>'+E(sub)+'</small></span><i>'+icon('check')+'</i></button>'
      }).join('')+(matches.length>limit?'<button class="team-more" data-more-members>显示更多（剩余 '+(matches.length-limit)+'）</button>':'')
      if(!matches.length)list.innerHTML='<p>'+(kind==='picked'&&!picked.size?'还没有选择成员':'没有匹配的成员')+'</p>'
      list.scrollTop=top
      $('#team-count').textContent=label+' · 已选 '+picked.size+' 项'
      submit.disabled=saving||!picked.size
      submit.textContent=team?initial?'保存修改':'加入分组':'创建分组'
    }
    function fill(g){
      team=g
      picked=new Set([...(team?.members||[]),...add])
      name.value=team?.name||defaults.name
      chooseColor(team?.color||defaults.color)
      kind=team&&initial&&!browse?'picked':'all'
      find.value=''
      refresh()
    }
    if(canJoin)$('#team-target').onchange=e=>fill(groups.find(g=>g.id===e.target.value))
    find.oninput=()=>refresh()
    editor.onclick=e=>{
      const b=e.target.closest('button')
      if(!b||saving||b.disabled)return
      const v=b.dataset
      if(v.color)chooseColor(v.color)
      if(v.type){kind=v.type;refresh()}
      if(v.moreMembers!==undefined){limit+=80;refresh(false)}
      if(v.member){
        if(picked.has(v.member))picked.delete(v.member)
        else if(picked.size>=200){toast('每组最多 200 项');return}
        else picked.add(v.member)
        toast('')
        refresh(false)
        if(!e.detail)list.querySelector('[data-member="'+v.member+'"]')?.focus({preventScroll:true})
      }
    }
    bindName(name,submit)
    submit.onclick=async()=>{
      if(saving||!available()||scope!==context().scope)return
      if(!validName(name,team))return
      if(!picked.size||picked.size>200){toast('请选择 1 至 200 项');return}
      if([...picked].some(id=>drawing.owner(id,'cards'))){toast('成员已锁定，请先解锁方框');return}
      const value={id:team?.id||draft,name:name.value.trim(),color,x:team?.x||0,y:team?.y||0,members:[...picked],...(team?.collapsed?{collapsed:true}:{})}
      saving=true;submit.disabled=true
      editor.inert=true
      const ok=await save(team||null,value,pos)
      if(!editor.isConnected)return
      if(!ok){editor.inert=false;saving=false;submit.disabled=false;return}
      close();clear()
      locate(value.id)
      toast((team?'已更新「':'已创建「')+value.name+'」 · '+value.members.length+' 项')
    }
    fill(team)
    if(!team){name.focus();name.select()}
    else find.focus()
  }
  function manage(){
    if(!available())return
    dismiss()
    const {groups,drawing,model,tree,scope}=context()
    drawing.finish()
    const valid=new Set(M.catalog(model,tree,scope).map(r=>r.id))
    dialog('管理分组','<div id="team-list"><button class="btn primary" data-team-new>'+icon('plus')+'新建分组</button>'+
      groups.map(g=>{
        const count=g.members.filter(id=>valid.has(id)).length
        return '<div class="team-row tone-'+g.color+'" data-team-row="'+g.id+'">'+
          '<button data-find-group title="定位分组"'+(!count?' disabled':'')+'><i></i><span><bdi>'+E(g.name)+'</bdi><small>'+g.members.length+' 项'+(count<g.members.length?' · '+(g.members.length-count)+' 项暂不可用':'')+'</small></span></button>'+
          '<button data-update-group class="btn">编辑</button><button data-ungroup class="btn">解散</button></div>'
      }).join('')+'</div>',false,'team')
    $('#team-list').onclick=e=>{
      const b=e.target.closest('button')
      if(!b||b.disabled)return
      if(b.hasAttribute('data-team-new')){openPicker();return}
      const g=get(b.closest('[data-team-row]')?.dataset.teamRow)
      if(!g){close();return}
      if(b.hasAttribute('data-find-group')){close();locate(g.id)}
      if(b.hasAttribute('data-update-group'))openPicker({team:g})
      if(b.hasAttribute('data-ungroup'))dissolve(g)
    }
  }
  function dissolve(g){
    if(!g||!available())return
    dialog('解散分组', '<p>解散「'+E(g.name)+'」后，项目、Bot 和工作区恢复原排布，曾拖出到画布的对话回到原位置，其他对话回到列表。原对话、书签和实际归属都会保留。</p>'+
      '<div class="dlg-actions"><button data-do="close" class="btn">取消</button><button id="team-confirm" class="btn danger">确认解散</button></div>',false,'team')
    const b=$('#team-confirm')
    b.onclick=async()=>{
      b.disabled=true
      const ok=await save(g,null)
      if(!b.isConnected)return
      if(ok){close();clear();toast('已解散分组，原条目已保留')}
      else b.disabled=false
    }
  }
  function command(cmd,id,pos){
    if(!available())return
    dismiss()
    const {drawing}=context()
    if(drawing.active)drawing.finish()
    const g=id.startsWith('team:')?get(id.slice(5)):owner(id)
    if(cmd==='groupNew')openPicker({add:[...selected],pos})
    if(cmd==='groupManage')manage()
    if(cmd==='groupJoin')openPicker({add:[...new Set([...selected,id])]})
    if(g&&cmd==='groupToggle'){
      const previous=$('#toast')
      if(previous)previous.hidden=true
      save(g,M.toggle(g),null,{toggle:true})
    }
    if(g&&cmd==='groupRename')rename(g)
    if(g&&cmd==='groupEdit')openPicker({team:g})
    if(g&&cmd==='groupDrop')dissolve(g)
    if(g&&cmd==='groupRemove'){
      if(g.members.length===1){dissolve(g);return}
      save(g,{...g,members:g.members.filter(k=>k!==id)}).then(ok=>{if(ok)toast('已移出分组，原条目已保留')})
    }
  }
  start.onclick=()=>selected.size?openPicker({add:[...selected]}):context().groups.length?manage():openPicker()
  selection.querySelector('[data-join]').onclick=()=>openPicker({add:[...selected]})
  selection.querySelector('[data-cancel]').onclick=clear
  layer.addEventListener('click',e=>{
    const button=e.target.closest('button')
    if(!button)return
    const {teamGrip,teamAdd,teamRename}=button.dataset
    if(teamGrip&&!context().drawing.active)command('groupToggle','team:'+teamGrip)
    else if(teamRename&&!context().drawing.active)command('groupRename','team:'+teamRename)
    else if(teamAdd&&get(teamAdd))openPicker({team:get(teamAdd),browse:true})
  })
  return {render,get,owner,clear,pick,command,highlight,unmark,combine,extract,dismiss,get picking(){return selected.size>0}}
}
