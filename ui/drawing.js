'use strict'
function createDrawingTools({el,world,stage,surface,icon,E,dialog,close,toast,request,plan,view,refresh,hold,locateMark,cardName,basePoints,mergeLayout,placeCards,settled}){
  const D=DrawingData,G=DrawingGroup,root=el.getRootNode(),layer=createDrawingLayer(world,E)
  const names={select:'选择',arrow:'箭头',line:'直线',box:'方框',text:'文字框'}
  const colors={violet:'紫色',teal:'青色',amber:'橙色',rose:'玫红色',slate:'灰色'}
  const button=(id,art,label,caption='')=>`<button type="button" data-draw="${id}" title="${label}" aria-label="${label}">${icon(art)}${caption?' <span>'+caption+'</span>':''}</button>`
  const $=q=>el.querySelector(q)
  $('.pc-layers').insertAdjacentHTML('beforeend',`<button class="ink-start" data-draw="start" title="画图 · 添加箭头、直线、方框和文字框" aria-label="画图">${icon('pencil')}画图</button>`)
  surface.insertAdjacentHTML('beforeend',`
    <div class="ink-toolbar pc-float" role="group" aria-label="画图工具" hidden>
      <div class="ink-tools">${Object.entries(names).map(([id,name])=>button(id,'ink'+id,name,name)).join('')}</div>
      <div class="ink-style" role="group" aria-label="颜色与样式">
        ${Object.entries(colors).map(([id,label])=>`<button type="button" class="ink-swatch tone-${id}" data-draw="${id}" title="${label}" aria-label="${label}"></button>`).join('')}
        ${button('dash','inkdash','切换虚线')}
      </div>
      <div class="ink-edit">${button('label','pencil','编辑文字','编辑')+button('reverse','inkreverse','反转箭头')+button('lock','inklock','锁定框内内容')+button('remove','trash','删除所选标注')}</div>
      <div class="ink-history">${button('undo','inkundo','撤销画图')+button('redo','inkredo','重做画图')}</div>
      <button class="ink-done" data-draw="done" type="button" title="完成画图，返回浏览">完成</button>
    </div>
    <div class="ink-note" role="status" hidden></div>`)
  const start=$('.ink-start'),bar=$('.ink-toolbar'),hint=$('.ink-note')
  const control=k=>bar.querySelector('[data-draw="'+k+'"]')
  let scope='',masked=false,active=false,tool='select',color='violet',dash=false,selected=''
  let gesture,seed,preview,over,lastTap,spaceDown=false,redraw=0
  let anchorSet='',lastZoom=0,lastPlan
  let textSize=22,groupPreview,suppressClick=false
  const store=createDrawingStore(async input=>{
    const reply=await request('drawings',input)
    if(reply?.layout&&mergeLayout(reply.layout))return {...reply,reposition:true}
    return reply
  },changed,toast)
  const state=()=>store.state(scope)
  const allowed=()=>!!scope&&!masked&&!el.hidden
  const ready=()=>allowed()&&state().rev>=0&&!state().unavailable
  const items=()=>allowed()?state().items:[]
  const lookup=id=>items().find(s=>s.id===id)
  const owner=(id,key)=>G.owner(items(),id,key)
  const positions=()=>G.positions(basePoints(scope),state().queue)
  const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('')
  const locate=p=>D.locate(p,plan())
  const anchors=()=>[...new Set(items().flatMap(s=>[s.a.card,s.b.card,...(s.frame?.cards||s.lock?.cards||[])]).filter(Boolean))].sort()
  function changed(key,reposition=false){
    if(key!==scope||!allowed())return
    if(gesture?.original&&(!store.same(lookup(gesture.original.id),gesture.original)||reposition&&gesture.group))cancel()
    if(selected&&!lookup(selected))selected=''
    const next=anchors().join(',')
    const layout=reposition||next!==anchorSet
    anchorSet=next
    refresh(layout)
    paint()
  }
  function load(key,mask,force=false){
    if(scope!==key||masked!==mask){
      finish()
      scope=key;masked=mask
      anchorSet=anchors().join(',')
    }
    if(allowed())store.load(scope,force)
    controls()
  }
  function bounds(layout,linkedOnly=false){
    const list=items()
    return D.bounds(layout,linkedOnly?list.filter(s=>s.frame||s.lock?.cards.length||s.a.card&&s.b.card):list)
  }
  function controls(){
    start.hidden=masked||active
    start.disabled=!ready()&&!state().unavailable
    start.title=state().unavailable?'读取标注失败，点此重试':'画图 · 添加箭头、直线、方框和文字框'
    surface.classList.toggle('pc-inking',active)
    surface.classList.toggle('ink-marking',active&&tool!=='select'&&!spaceDown)
    bar.hidden=hint.hidden=!active
    if(!active){hint.textContent='';return}
    const target=lookup(selected)
    for(const k of Object.keys(names))control(k).setAttribute('aria-pressed',String(k===tool))
    for(const k of Object.keys(colors))control(k).setAttribute('aria-pressed',String(k===color))
    control('dash').setAttribute('aria-pressed',String(dash))
    control('label').disabled=control('remove').disabled=!target
    control('dash').disabled=target?.kind==='text'||tool==='text'
    control('reverse').hidden=target?.kind==='box'
    control('reverse').disabled=target?.kind!=='arrow'
    const lock=control('lock'),locked=!!target?.lock
    lock.hidden=target?.kind!=='box'
    lock.disabled=lock.hidden
    lock.title=locked?'解锁内容':'锁定框内内容'
    lock.setAttribute('aria-label',lock.title)
    if(lock.getAttribute('aria-pressed')!==String(locked)){
      lock.setAttribute('aria-pressed',String(locked))
      lock.innerHTML=icon(locked?'inkunlock':'inklock')+'<span>'+(locked?'解锁':'锁定')+'</span>'
    }
    control('undo').disabled=!state().undo.length
    control('redo').disabled=!state().redo.length
    hint.textContent=state().unavailable?'标注暂不可用，请刷新':state().writing?'正在保存标注…':
      tool==='text'?'点选文字框的位置 · Esc 取消':target?.kind==='text'?'拖动文字框 · 双击修改文字和字号':
      target?.lock?'已锁定 '+(target.lock.cards.length+target.lock.marks.length)+' 项 · 拖动可整体移动':
      seed?'点终点完成 · Esc 取消':tool==='box'?'拖动圈选区域 · Shift 正方形':
      tool!=='select'?'拖动绘制，或依次点两张卡片':target?
      (target.kind==='box'?(target.frame?'跟随 '+target.frame.cards.length+' 张卡片 · 点锁整体移动':'拖边框移动 · 右键锁定内容'):'拖端点改连 · 拖线自由移动'):'点选标注 · 拖空白平移'
    if(!ready())for(const b of bar.querySelectorAll('button:not(.ink-done)'))b.disabled=true
    else for(const b of bar.querySelectorAll('.ink-tools button,.ink-swatch'))b.disabled=false
  }
  function paint(){
    if(redraw)cancelAnimationFrame(redraw)
    redraw=0
    const layout=plan(),z=view().zoom
    lastZoom=z;lastPlan=layout
    if(selected&&layout&&!gesture){
      const s=lookup(selected)
      if(!s||!D.geometry(s,layout))selected=''
    }
    // A background refresh may remove a card during a drag or between clicks.
    if((seed&&!locate(seed))||(gesture?.a&&!locate(gesture.a))||
      (gesture?.original&&(!layout||!D.geometry(gesture.original,layout))))cancel()
    if(gesture?.group&&gesture.group.plan!==layout)cancel()
    layer.paint(groupPreview?.items||items(),layout,z,selected,preview)
    controls()
  }
  function repaint(){
    if(lastPlan!==plan()||lastZoom!==view().zoom)paint()
  }
  function schedule(){
    if(!redraw)redraw=requestAnimationFrame(paint)
  }
  function hover(id){
    const node=id&&el.querySelector('[data-card="'+id+'"]')
    if(over===node)return
    over?.classList.remove('ink-target')
    over=node
    over?.classList.add('ink-target')
  }
  function cancel(){
    const pointer=gesture?.pointer,holder=gesture?.holder||stage
    if(gesture?.cardDrag&&gesture.moved)suppressClick=true
    if(groupPreview&&groupPreview.plan===plan())placeCards(groupPreview.patch.points,'before')
    groupPreview=null
    gesture=preview=seed=lastTap=null
    if(pointer!=null&&holder.hasPointerCapture(pointer))holder.releasePointerCapture(pointer)
    if(pointer!=null)settled()
    hover()
  }
  function finish(){
    cancel()
    active=spaceDown=false;selected='';tool='select'
    paint()
  }
  function select(s){
    selected=s?.id||''
    if(s){color=s.color;if(s.kind!=='text')dash=s.dash}
    tool='select'
  }
  function begin(mode='arrow',source){
    if(!ready()){
      if(allowed()){store.load(scope,true);toast('正在重新读取标注，请稍后再试')}
      return
    }
    cancel()
    hold()
    active=true
    selected='';tool=mode
    if(source&&plan()?.visible.has(source)){
      seed={card:source}
      hover(source)
    }
    paint()
    stage.focus({preventScroll:true})
  }
  function save(s,after){
    if(owner(s.id)){toast('请先解锁所属方框');return false}
    if(!!s.lock===!!after?.lock)return store.edit(scope,s.id,after)
    const patch=G.patch(s,after,items(),positions(),plan())
    if(!patch){toast('框内卡片已变化，请刷新后重试');return false}
    return store.edit(scope,s.id,after,patch)
  }
  function commit(s){
    if(!ready()||!D.valid(s))return
    select(s)
    save(lookup(s.id)||s,s)
    paint()
  }
  function toggleLock(s){
    if(!s||s.kind!=='box')return
    if(s.lock){
      const {lock,...free}=s
      commit(free)
      return
    }
    const result=G.collect(s,items(),plan(),D)
    if(!result.value){
      toast(({empty:'请先完整框住卡片或标注',grouped:'分组可直接整组拖动。请先将成员移出分组再锁定。',locked:'与已锁定的内容重叠，请先解锁另一方框',
        limit:'每个方框最多锁定 200 张卡片'})[result.code]||'请重新选择方框')
      return
    }
    commit(result.value)
  }
  function groupStart(s){
    return {plan:plan(),items:items(),positions:positions(),original:s}
  }
  function groupMove(t,p){
    const start=t.group,original=start.original
    if(start.plan!==plan())return
    const delta=D.point({x:p.x-t.start.x,y:p.y-t.start.y})
    const moved=G.translate(original,delta.x,delta.y)
    const patch=G.patch(original,moved,start.items,start.positions,plan())
    if(!patch)return
    const byId=new Map(patch.members.map(m=>[m.id,m.after]))
    byId.set(moved.id,moved)
    groupPreview={plan:plan(),patch,items:items().map(m=>byId.get(m.id)||m)}
    placeCards(patch.points,'after')
    schedule()
    return patch
  }
  function newText(center){
    if(!ready())return
    if(tool!=='select'||!active)begin('select')
    label({id:uid(),kind:'text',size:textSize,color,dash:false,label:''},D.point(center))
  }
  function textAt(pos){
    const r=stage.getBoundingClientRect()
    const inside=pos&&pos.x>=r.left&&pos.x<=r.right&&pos.y>=r.top&&pos.y<=r.bottom
    begin('select')
    const where=stage.getBoundingClientRect()
    const point=inside?{x:pos.x-where.left,y:pos.y-where.top}:{x:where.width/2,y:where.height/2}
    newText(D.fromScreen(point,view()))
  }
  function label(s,center){
    const key=scope,text=s.kind==='text'
    const sizes=[16,22,30]
    const title=text?(center?'添加文字框':'编辑文字框'):'标注文字'
    const fieldHTML=text?`<textarea id="ink-label" maxlength="120" rows="3" placeholder="例如：上线准备" required>${E(s.label)}</textarea>
      <div class="ink-sizes" role="group" aria-label="文字大小">${sizes.map((v,i)=>`<label><input type="radio" name="size" value="${v}" ${s.size===v?'checked':''}><span>${['小号','中号','大号'][i]}</span></label>`).join('')}</div>`:
      `<input id="ink-label" type="text" maxlength="36" autocomplete="off" placeholder="例如：初稿审核" value="${E(s.label)}">`
    dialog(title,`<form id="ink-form"><label for="ink-label">${text?'区域名称或说明':names[s.kind]+'说明'}</label>
      ${fieldHTML}
      <p>${text?'回车保存，Shift + 回车换行。最多 8 行、120 个字符。':'仅保存在本机。留空可去掉文字。'}</p>
      <div class="dlg-actions"><button type="button" class="btn" data-do="close">取消</button><button type="submit" class="btn primary">保存</button></div></form>`,false,'drawing')
    const field=root.querySelector('#ink-label')
    field.focus();field.select()
    if(text)field.onkeydown=e=>{
      if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();field.form.requestSubmit()}
    }
    field.form.onsubmit=e=>{
      e.preventDefault()
      const name=field.value.trim()
      if(text&&(!name||name.split('\n').length>8)){toast('请输入 1 至 8 行文字');field.focus();return}
      if(text)textSize=Number(field.form.elements.size.value)
      close()
      if(scope!==key||!ready()||(!center&&!store.same(lookup(s.id),s))||owner(s.id)){
        toast('标注已变化，请重新选择');return
      }
      const next={...s,label:name}
      if(!text)commit(next)
      else{
        const {zoom}=view(),margin=8/zoom
        const start=center||D.geometry(s,plan()).mid
        const box=layer.textBox({...next,size:textSize},start,Math.max(100,Math.min(330,stage.clientWidth/zoom-34-margin*2)))
        if(center){
          // Keep a newly placed title reachable at the viewport edges. Later
          // drags are unconstrained, including across a card or past the edge.
          const low=D.fromScreen({x:0,y:0},view())
          const high=D.fromScreen({x:stage.clientWidth,y:stage.clientHeight},view())
          const shift=k=>Math.max(low[k]+margin-box.a[k],Math.min(0,high[k]-margin-box.b[k]))
          commit(G.translate(box,shift('x'),shift('y')))
        }else commit(box)
      }
      stage.focus({preventScroll:true})
    }
  }
  function command(k){
    if(k==='start'){begin();return}
    if(k==='done'){finish();stage.focus({preventScroll:true});return}
    if(!ready()||!active)return
    // Picking a colour or dash while a card is armed must keep that card.
    if(gesture||!seed||!(Object.hasOwn(colors,k)||k==='dash'))cancel()
    const s=lookup(selected)
    if(Object.hasOwn(names,k))begin(k)
    else if(Object.hasOwn(colors,k)){
      color=k
      if(s)commit({...s,color})
    }else if(k==='dash'){
      dash=!dash
      if(s)commit({...s,dash})
    }else if(k==='undo'||k==='redo'){
      const patch=store.history(scope,k==='redo')
      if(patch)select(patch.after)
    }else if(s){
      if(k==='label'){label(s);return}
      if(k==='lock')toggleLock(s)
      if(k==='frame'&&s.kind==='box'&&!s.lock){
        const next=s.frame?D.unpin(s,D.geometry(s,plan())):D.pin(s,plan())
        if(next)commit(next)
        else toast('请先完整框住 1 至 200 张卡片')
      }
      if(k==='reverse'&&s.kind==='arrow')commit({...s,a:s.b,b:s.a})
      if(k==='remove'){selected='';save(s,null)}
    }
    paint()
    stage.focus({preventScroll:true})
  }
  function manage(){
    if(!ready()||!items().length||!plan())return
    const key=scope,marks=[...items()].reverse()
    const name=p=>p.card?cardName(p.card)||'卡片已移出':'自由端点'
    const row=(s,i)=>{
      const visible=!!D.geometry(s,plan())
      const parent=owner(s.id)
      const info=parent?'方框已锁定 · 定位整组':s.lock?'已锁定 '+(s.lock.cards.length+s.lock.marks.length)+' 项':s.kind==='text'?'文字框':s.kind==='box'?(s.frame?'跟随 '+s.frame.cards.length+' 张卡片':'固定方框'):
        name(s.a)+(s.kind==='arrow'?' → ':' — ')+name(s.b)
      const title=s.label||names[s.kind]+' '+(marks.length-i)
      return `<div class="ink-row tone-${s.color}">
        ${icon('ink'+s.kind)}
        <div><strong>${E(title)}</strong><small>${E(info)}${visible?'':' · 当前不可见'}</small></div>
        <button type="button" data-find-mark="${i}" class="flat" ${visible?'':'disabled'}>定位</button>
        <button type="button" data-drop-mark="${i}" ${parent?'disabled':''} aria-label="删除标注 ${E(title)}" title="删除标注" class="flat">${icon('trash')}</button>
      </div>`
    }
    dialog('管理标注',`<p>这里只显示当前模式的标注。定位可继续编辑，删除后可撤销。</p>
      <div id="ink-list">${marks.map(row).join('')}</div>`,true,'drawing')
    root.querySelector('#ink-list').onclick=e=>{
      const b=e.target.closest('[data-find-mark],[data-drop-mark]')
      if(!b||b.disabled)return
      const s=marks[b.dataset.findMark??b.dataset.dropMark]
      close()
      if(scope!==key||!ready()||!s||!store.same(s,lookup(s.id))){toast('标注已变化，请重新选择');return}
      if(b.hasAttribute('data-drop-mark')){
        begin('select')
        save(s,null)
        return
      }
      if(!plan()||!D.geometry(s,plan())){toast('请先展开关联卡片或取消筛选');return}
      showShape(s.id,'edit')
      locateMark(owner(s.id)||s)
    }
  }
  function showShape(id,action){
    const s=owner(id)||lookup(id)
    if(!s||!ready()||!plan()||!D.geometry(s,plan()))return
    begin('select')
    select(s)
    if(action==='edit')paint()
    else command(action)
  }
  for(const parent of [start,bar])parent.addEventListener('click',e=>{
    e.stopPropagation()
    const b=e.target.closest('[data-draw]')
    if(b&&!b.disabled)command(b.dataset.draw)
  })

  // Use the same inverse pan and zoom as the map. Pointer capture keeps the
  // original gesture alive while the preview, cards and handles are repainted.
  function point(e){
    const rect=stage.getBoundingClientRect()
    return D.fromScreen({x:e.clientX-rect.left,y:e.clientY-rect.top},view())
  }
  function endpoint(p,e){
    if(e.altKey)return D.point(p)
    const card=root.elementFromPoint?.(e.clientX,e.clientY)?.closest('[data-card]')
    return D.snap(p,plan(),view().zoom,card?.dataset.card)
  }
  function line(a,p,e,id){
    let b=tool==='box'?D.point(p):endpoint(p,e)
    const origin=locate(a)
    if(e.shiftKey&&!b.card&&origin)b=D.constrain(origin,p,tool==='box')
    hover(b.card||a.card)
    return {id,kind:tool,color,dash,label:'',a,b}
  }
  function draft(t,e,p){
    if(t.action==='draw')return line(t.a,p,e,t.id)
    if(t.action==='move')return D.shift(t.original,t.geometry,p.x-t.start.x,p.y-t.start.y)
    const end=t.original.kind==='box'?D.point(p):endpoint(p,e)
    hover(end.card)
    return D.resize(t.original,t.geometry,t.index,end,plan(),e.shiftKey)
  }
  const consume=e=>{e.preventDefault();e.stopImmediatePropagation()}
  stage.addEventListener('pointerdown',e=>{
    suppressClick=false
    if(e.button!==0||e.ctrlKey||!ready()||!plan())return
    if(gesture){consume(e);return}
    const hit=e.target.closest('[data-ink]'),card=e.target.closest('[data-card]')
    const main=e.target.closest('.pc-main')
    const parent=hit?owner(hit.dataset.ink):card&&(active||main)&&owner(card.dataset.card,'cards')
    const shape=parent||hit&&lookup(hit.dataset.ink)
    // Keep a simple click on a locked card available for normal navigation.
    if(!active&&main&&parent){
      e.stopImmediatePropagation()
      gesture={action:'move',group:groupStart(parent),original:parent,cardDrag:true,holder:main,pointer:e.pointerId,start:point(e)}
      try{main.setPointerCapture(e.pointerId)}catch{}
      return
    }
    if(!active&&!shape)return
    if(active&&(spaceDown||tool==='select'&&!shape)){
      selected=''
      cancel();paint()
      if(!e.target.closest('[data-card]'))return
      consume(e);stage.focus({preventScroll:true});return
    }
    consume(e)
    if(!active)begin('select')
    stage.focus({preventScroll:true})
    const p=point(e)
    if(tool==='select'&&shape){
      select(shape)
      gesture={action:!parent&&hit?.hasAttribute('data-knob')?'resize':'move',index:Number(hit?.dataset.knob),
        original:shape,geometry:D.geometry(shape,plan()),group:shape.lock?groupStart(shape):null}
    }else if(tool==='text'){
      gesture={action:'text'}
    }else{
      const a=seed||(tool==='box'?D.point(p):endpoint(p,e))
      gesture={action:'draw',a,id:uid(),continuing:!!seed}
      hover(a.card)
    }
    Object.assign(gesture,{pointer:e.pointerId,start:p})
    try{stage.setPointerCapture(e.pointerId)}catch{}
    paint()
  },true)
  stage.addEventListener('pointermove',e=>{
    if(!active&&!gesture?.cardDrag||!ready()||!plan())return
    const p=point(e)
    if(!gesture){
      if(seed){
        preview=line(seed,p,e,'preview')
        if(!D.valid(preview))preview=null
        schedule()
      }else if(tool==='line'||tool==='arrow')hover(endpoint(p,e).card)
      return
    }
    if(e.pointerId!==gesture.pointer)return
    consume(e)
    if(!e.buttons&&e.pointerType==='mouse'){cancel();paint();return}
    if(D.distance(p,gesture.start)*view().zoom>=4)gesture.moved=true
    if(!gesture.moved&&!gesture.continuing)return
    if(gesture.action==='text')return
    if(gesture.group){
      if(gesture.cardDrag)hold()
      groupMove(gesture,p);return
    }
    preview=draft(gesture,e,p)
    if(!D.valid(preview))preview=null
    schedule()
  },true)
  stage.addEventListener('pointerleave',()=>{
    if(!gesture){hover(seed?.card);if(preview){preview=null;schedule()}}
  })
  function end(e){
    if(!gesture||e.pointerId!==gesture.pointer)return
    consume(e)
    const t=gesture
    const final=e.type==='pointerup'&&ready()&&plan()
    const p=point(e)
    const moved=t.moved||D.distance(p,t.start)*view().zoom>=4
    if(t.action==='text'){
      cancel()
      if(final)newText(p)
      else paint()
      return
    }
    if(t.group&&(moved||t.cardDrag)){
      if(t.cardDrag&&moved){hold();stage.focus({preventScroll:true});suppressClick=true}
      const patch=final&&moved&&groupMove(t,p)
      cancel()
      if(patch){
        if(!t.cardDrag)select(patch.after)
        store.edit(scope,patch.id,patch.after,patch)
      }else if(final&&moved)toast('组内卡片已变化，请刷新后重试')
      paint()
      return
    }
    const value=final&&(moved||t.continuing)?draft(t,e,p):null
    // Pointer capture and repainting the SVG can suppress the browser's
    // dblclick event. Pair two stationary taps on the very same stroke.
    const tap=final&&!moved&&t.action==='move'
    const twice=tap&&lastTap?.id===t.original.id&&e.timeStamp-lastTap.at<420&&D.distance(p,lastTap.p)*view().zoom<6
    cancel()
    if(twice){command('label');return}
    if(tap)lastTap={id:t.original.id,p,at:e.timeStamp}
    if(value&&D.valid(value)){
      const follow=value.kind==='box'&&(t.action==='draw'||t.original?.frame)
      commit(follow&&D.pin(value,plan())||value)
    }
    else if(final&&!moved&&t.action==='draw'&&!t.continuing&&tool!=='box'){
      seed=t.a;hover(seed.card)
    }
    paint()
  }
  for(const name of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(name,end,true)
  stage.addEventListener('wheel',e=>{if(gesture)consume(e)},{passive:false,capture:true})
  stage.addEventListener('click',e=>{
    if(suppressClick||active&&!e.ctrlKey)consume(e)
    suppressClick=false
  },true)
  stage.addEventListener('dblclick',e=>{
    if(!active)return
    consume(e)
    if(selected&&!gesture&&!root.querySelector('#ink-form')&&e.target.closest('[data-ink]')?.dataset.ink===selected)command('label')
  },true)
  function abort(){
    spaceDown=false;lastTap=null
    if(gesture||seed||preview){cancel();paint()}
    else{hover();controls()}
  }
  window.addEventListener('blur',abort)
  window.addEventListener('resize',abort)
  window.addEventListener('keyup',e=>{
    if(e.code==='Space'&&spaceDown){spaceDown=false;controls()}
  })
  el.addEventListener('keydown',e=>{
    if(gesture?.cardDrag&&e.key==='Escape'){consume(e);cancel();paint();return}
    if(!active&&(e.metaKey||e.ctrlKey)&&e.target===stage&&e.key.toLowerCase()==='z'&&ready()){
      const entries=e.shiftKey?state().redo:state().undo
      if(entries.at(-1)?.points){consume(e);store.history(scope,e.shiftKey)}
      return
    }
    if(!active||e.isComposing||e.defaultPrevented||e.altKey||
      e.target.closest('input,select,textarea,[role=menu]'))return
    const key=e.key.toLowerCase()
    if(e.metaKey||e.ctrlKey){
      if(key==='z'){consume(e);command(e.shiftKey?'redo':'undo')}
      return
    }
    if(key==='escape'){
      consume(e)
      if(gesture||seed){cancel();paint()}
      else if(tool!=='select'||selected)begin('select')
      else finish()
      return
    }
    if(gesture)return
    if(e.code==='Space'&&!e.target.closest('button')){
      consume(e);spaceDown=true;controls();return
    }
    if(key==='delete'||key==='backspace'){consume(e);command('remove');return}
    if(key==='enter'&&selected&&e.target===stage){consume(e);command('label');return}
    const mode={a:'arrow',l:'line',r:'box',t:'text',v:'select'}[key]
    if(mode){consume(e);begin(mode)}
  },true)
  function leave(){
    finish()
    layer.paint([],null,1)
    lastPlan=null
  }
  function listen(){
    try{window.orca.plugin.on('map.drawingsChanged',data=>store.notify(data))}catch{}
    const check=()=>{if(allowed()&&!root.host.hidden&&!document.hidden)store.load(scope,true)}
    document.addEventListener('visibilitychange',()=>{if(document.hidden)abort();else check()})
    window.addEventListener('focus',check)
  }
  listen()
  const obstacles=()=>items().filter(s=>s.kind==='text'||s.kind==='box'&&!s.frame)
    .map(s=>D.geometry(s,plan())?.r).filter(Boolean)
  return {load,paint,repaint,leave,bounds,anchors,abort,begin,finish,lookup,showShape,ready,obstacles,
    owner,positions,textAt,manage,get count(){return items().length},get active(){return active},get busy(){return !!gesture}}
}
