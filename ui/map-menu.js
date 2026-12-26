'use strict'
// Menu entries describe existing map operations. Targets always come from the current layout.
const MapMenu=(()=>{
  const item=(id,icon,label,extra)=>({id,icon,label,...extra})
  const sections=(...groups)=>groups.map(g=>g.filter(Boolean)).filter(g=>g.length)
  function card(b,{hub,mask,desk,createTitle,drawing,groups=false,locked=false}){
    const n=b.n,bot=n.kind==='bot',project=n.kind==='project',space=n.kind==='space',talk=n.kind==='talk'
    const saved=desk?.pins?.includes(n.id)
    const follow=!mask&&!talk&&desk?.available
    return sections([
      !mask&&bot&&n.ownEntries.some(e=>e.row?.action==='chat'&&!e.row.archived)&&item('visit','messages','打开对话'),
      !mask&&space&&n.workspaceId&&item('visit','out','打开工作区'),
      !mask&&talk&&n.row.action&&item('visit','messages',n.row.action==='workspace'?'打开所在工作区':n.row.action==='terminal'?'定位终端':'打开对话'),
      !mask&&(talk||bot||space&&n.workspaceId)&&item('inspect','dot','查看详情'),
      !hub&&b.canOpen&&item(b.expanded?'collapse':'expandOne',b.expanded?'compact':'expand',b.expanded?'收起下级':'展开下级')
    ],[
      !mask&&groups&&!locked&&!b.team&&(bot||space||project||talk)&&item('groupJoin','teams','加入分组…'),
      !mask&&groups&&!locked&&!b.team&&talk&&item('hideTalk','minus','从画布收起'),
      !mask&&groups&&b.team&&item('groupEdit','teams','编辑分组…'),
      !mask&&groups&&b.team&&item('groupRemove','minus','移出分组')
    ],[
      !mask&&drawing&&item('link','inkarrow','从这里画箭头'),
      !mask&&(project||space)&&n.canBranch&&item('create','addBranch',createTitle(n)),
      !mask&&(bot||project)&&n.source&&item('edit','pen','标签与归属')
    ],[
      follow&&item(saved?'remove':'add',saved?'saved':'bookmark',saved?'取消标记':project?'标记到工作区':'加入工作区'),
      follow&&(space||bot)&&n.unread&&item('read','checked','全部标为已读')
    ])
  }
  function canvas({scope,scopes,full,filtered,layers,arrange,mask,active,timed,frequency,schedules,loading,drawing,editing,drawCount,groupCount}){
    return sections(
      Object.entries(scopes).map(([mode,label])=>item('scope-'+mode,'',label,{selected:mode===scope})),
      [
        !mask&&drawing&&item('groupNew','teams','新建分组…'),
        !mask&&drawing&&!!groupCount&&item('groupManage','layers','管理分组（'+groupCount+'）'),
        !mask&&drawing&&item('draw','pencil',editing?'完成画图':'画图'),
        !mask&&drawing&&item('addText','inktext','在这里添加文字框'),
        !mask&&drawing&&!!drawCount&&item('marks','layers','管理标注（'+drawCount+'）'),
        filtered&&item('home','home','返回全图'),
        item('fit','fit','适应画布',{hint:'F'}),
        item('center','center','定位中心'),
        item('full',full?'exitFrame':'expandFrame',full?'退出专注画布':'进入专注画布')
      ],[
        scope!=='bots'&&item('overview','hierarchy','恢复默认层级',{current:layers==='auto'}),
        scope!=='bots'&&item('projects','compact','只看项目层级',{current:layers==='projects'}),
        scope!=='bots'&&item('expand','expand','展开所有分支',{current:layers==='all'}),
        !mask&&arrange&&item('arrange','columns','恢复本模式自动排列…')
      ],[
        frequency&&item('active','activity','只看活跃',{checked:active}),
        schedules&&item('timed','clock','只看定时任务',{checked:timed}),
        !mask&&item('next','checked','下一条未读',{hint:'⌥F2'}),
        !loading&&item('refresh','refresh','刷新本机数据')
      ])
  }
  function shape(s){
    return sections([
      item('edit','pencil','编辑标注'),
      item('label','inktext',s.label?'编辑文字':'添加文字'),
      s.kind==='box'&&item('lock',s.lock?'inkunlock':'inklock',s.lock?'解锁内容':'锁定框内内容'),
      s.kind==='box'&&!s.lock&&item('frame','layers',s.frame?'固定方框位置':'跟随框内卡片'),
      s.kind==='arrow'&&item('reverse','inkreverse','反转箭头'),
      s.kind!=='text'&&item('dash','inkdash',s.dash?'改为实线':'改为虚线')
    ],[item('remove','trash','删除标注')])
  }
  // CSS constrains the menu itself. Flip at each edge, then clamp a tall menu.
  function place(rect,width,height,vw,vh){
    const axis=(first,last,size,limit)=>{
      const gap=5,edge=8
      const after=last+gap,before=first-size-gap
      const at=after+size<=limit-edge?after:before>=edge?before:Math.min(after,limit-size-edge)
      return Math.max(edge,Math.min(limit-size-edge,at))
    }
    return {left:axis(rect.left,rect.right,width,vw),top:axis(rect.top,rect.bottom,height,vh)}
  }
  function mount({el,stage,surface,describe,run,icon,E,canShow}){
    const root=el.getRootNode()
    const menu=document.createElement('div')
    menu.id='pc-menu'
    menu.setAttribute('role','menu')
    menu.tabIndex=-1
    menu.hidden=true
    el.append(menu)
    let state,consumeClick=false
    const buttons=()=>[...menu.querySelectorAll('button')]
    const trigger=()=>state?.id?el.querySelector('[data-menu="'+state.id+'"]'):el.querySelector('[data-menu="canvas"]')
    function mark(open){
      const b=trigger()
      b?.setAttribute('aria-expanded',String(open))
      b?.closest('[data-card]')?.classList.toggle('pc-selected',open)
      return b
    }
    function close(restore=false){
      if(!state)return
      const b=mark(false)
      const owner=state.owner
      state=null
      menu.hidden=true
      menu.replaceChildren()
      menu.removeAttribute('aria-label')
      if(restore)(owner?.isConnected?owner:b||stage).focus({preventScroll:true})
    }
    function sync(){
      if(!state)return
      // A background refresh may replace the DOM, change a bookmark, or remove a target.
      // Never run a changed command under the pointer.
      const data=describe(state.id)
      if(!data||JSON.stringify(data)!==state.signature){close();return}
      mark(true)
      return data
    }
    function row(a){
      const role=a.selected!==undefined||a.current!==undefined?'menuitemradio':a.checked!==undefined?'menuitemcheckbox':'menuitem'
      const check=role==='menuitem'?'':' aria-checked="'+(a.selected??a.current??a.checked)+'"'
      const end=a.hint?'<kbd>'+a.hint+'</kbd>':a.current||a.checked?icon('tick'):''
      return '<button type="button" role="'+role+'"'+check+' tabindex="-1" data-command="'+a.id+'">'+
        (a.icon?icon(a.icon):'')+'<span>'+E(a.label)+'</span>'+end+'</button>'
    }
    function focus(b){
      b?.focus({preventScroll:true})
      if(!b)return
      const r=b.getBoundingClientRect(),m=menu.getBoundingClientRect()
      if(r.top<m.top+6)menu.scrollTop+=r.top-m.top-6
      if(r.bottom>m.bottom-6)menu.scrollTop+=r.bottom-m.bottom+6
    }
    function show(owner,rect,keyboard){
      close()
      if(!canShow())return
      const markId=owner.closest('[data-ink]')?.dataset.ink
      const groupId=owner.closest('[data-team]')?.dataset.team
      const id=markId?'ink:'+markId:groupId?'team:'+groupId:owner.closest('[data-card]')?.dataset.card||''
      if(markId)owner=stage
      const data=describe(id)
      if(!data)return
      const {title,art,groups}=data
      state={id,owner,signature:JSON.stringify(data),position:keyboard?null:{x:rect.left,y:rect.top}}
      mark(true)
      menu.setAttribute('aria-label',title+'操作')
      menu.innerHTML='<div class="pc-menu-title" aria-hidden="true">'+icon(art)+'<bdi title="'+E(title)+'">'+E(title)+'</bdi></div>'+
        groups.map(g=>'<div role="group"'+(g[0].selected!==undefined?' class="pc-menu-scopes" aria-label="显示模式"':'')+'>'+g.map(row).join('')+'</div>').join('')
      if(!groups.length)menu.insertAdjacentHTML('beforeend','<p>当前没有可用操作</p>')
      menu.hidden=false
      menu.scrollTop=0
      const {left,top}=place(rect,menu.offsetWidth,menu.offsetHeight,innerWidth,innerHeight)
      menu.style.left=left+'px'
      menu.style.top=top+'px'
      focus(keyboard?buttons()[0]:menu)
    }
    function byButton(b,keyboard){
      const r=(b===stage?el.querySelector('[data-menu="canvas"]'):b).getBoundingClientRect()
      // Align the menu to the button's leading edge, or its trailing edge near a corner.
      show(b,{left:r.right+5,right:r.left-5,top:r.top,bottom:r.bottom},keyboard)
    }
    function fromPointer(e){
      if(e.target.closest('input,textarea,select,[contenteditable]'))return
      e.preventDefault()
      e.stopPropagation()
      const owner=e.target.closest('button,[data-ink],[data-team]')||e.target.closest('[data-card]')?.querySelector('.pc-main')||stage
      if(!e.clientX&&!e.clientY&&!e.button)byButton(owner,true)
      else show(owner,{left:e.clientX,right:e.clientX,top:e.clientY,bottom:e.clientY},false)
    }
    surface.addEventListener('contextmenu',fromPointer)
    // Some hosts deliver macOS Control-click as a primary click.
    surface.addEventListener('click',e=>{
      if(e.ctrlKey&&e.button===0)fromPointer(e)
    },true)
    menu.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation()})
    surface.addEventListener('click',e=>{
      const b=e.target.closest('[data-menu]')
      if(!b)return
      e.stopPropagation()
      if(state&&trigger()===b)close(true)
      else byButton(b,e.detail===0)
    })
    menu.addEventListener('click',e=>{
      e.stopPropagation()
      const action=e.target.closest('[data-command]')?.dataset.command
      if(!state||!action)return
      const data=sync()
      if(!data)return
      const {id,position}=state
      const allowed=data.groups.some(group=>group.some(a=>a.id===action))
      close(true)
      if(allowed)run(action,id,position)
    })
    root.addEventListener('pointerdown',e=>{
      consumeClick=false
      if(!state||menu.contains(e.target)||e.target.closest('[data-menu]'))return
      close()
      // Clicking away on another card must not open that chat or start a drag.
      if(e.button===0&&!e.ctrlKey&&stage.contains(e.target)){
        consumeClick=true
        e.preventDefault();e.stopPropagation()
      }
    },true)
    root.addEventListener('click',e=>{
      if(consumeClick&&e.detail&&stage.contains(e.target)){
        e.preventDefault();e.stopPropagation()
      }
      consumeClick=false
    },true)
    el.addEventListener('keydown',e=>{
      if(e.isComposing||e.defaultPrevented)return
      if(!state&&surface.contains(e.target)&&(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')){
        e.preventDefault();e.stopPropagation()
        byButton(e.target.closest('button')||stage,true)
        return
      }
      if(!state||!menu.contains(e.target))return
      e.stopPropagation()
      if(e.key==='Tab'){close(true);return}
      if(e.key==='Escape'){e.preventDefault();close(true);return}
      const list=buttons(),i=list.indexOf(e.target)
      const next={ArrowUp:i<=0?list.length-1:i-1,ArrowDown:(i+1)%list.length,Home:0,End:list.length-1}
      if(e.target.closest('.pc-menu-scopes')){
        next.ArrowLeft=(i+2)%3;next.ArrowRight=(i+1)%3
      }
      if(Object.hasOwn(next,e.key)){e.preventDefault();focus(list[next[e.key]])}
      else if(e.target===menu&&(e.key==='Enter'||e.key===' ')){e.preventDefault();focus(list[0])}
    },true)
    stage.addEventListener('wheel',()=>close(),{passive:true})
    root.addEventListener('focusin',e=>{if(state&&!menu.contains(e.target)&&!e.target.closest('[data-menu]'))close()})
    window.addEventListener('blur',()=>close())
    window.addEventListener('resize',()=>close())
    document.addEventListener('visibilitychange',()=>{if(document.hidden)close()})
    return {close,sync}
  }
  return {card,canvas,shape,place,mount}
})()
if(typeof module!=='undefined')module.exports=MapMenu
