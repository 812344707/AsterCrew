'use strict'
// Keep edits local to a display mode. Serialise a quick sequence of pointer-up,
// colour, undo and redo actions without blocking gestures on a host round-trip.
function createDrawingStore(request,changed,warn){
  const group=typeof module==='undefined'?DrawingGroup:require('./drawing-group.js')
  const states=new Map()
  function state(scope){
    if(!states.has(scope))states.set(scope,{rev:-1,items:[],confirmed:[],undo:[],redo:[],queue:[],loading:false,writing:false,unavailable:false})
    return states.get(scope)
  }
  const get=(items,id)=>items.find(x=>x.id===id)||null
  // Native transports may reorder fields. Compare only the persisted shape data.
  const samePoint=(a,b)=>a.card===b.card&&a.x===b.x&&a.y===b.y
  const same=(a,b)=>a===b||!!a&&!!b&&a.id===b.id&&a.kind===b.kind&&a.color===b.color&&
    a.size===b.size&&a.label===b.label&&a.dash===b.dash&&samePoint(a.a,b.a)&&samePoint(a.b,b.b)&&
    JSON.stringify(a.lock?.cards)===JSON.stringify(b.lock?.cards)&&JSON.stringify(a.lock?.marks)===JSON.stringify(b.lock?.marks)&&
    JSON.stringify(a.frame?.cards)===JSON.stringify(b.frame?.cards)&&JSON.stringify(a.frame?.pad)===JSON.stringify(b.frame?.pad)
  function matches(items,patch){
    return same(get(items,patch.id),patch.before)&&(!patch.members||
      patch.members.every(m=>same(get(items,m.id),m.before)))
  }
  function apply(items,{id,after,members}){
    if(members?.length){
      const next=new Map(members.map(m=>[m.id,m.after]))
      items=items.map(x=>next.get(x.id)||x)
    }
    if(!after)return items.filter(x=>x.id!==id)
    return get(items,id)?items.map(x=>x.id===id?after:x):[...items,after]
  }
  function adopt(s,data){
    s.rev=data.rev
    s.confirmed=data.items
    s.items=s.queue.reduce(apply,s.confirmed)
    s.unavailable=false
  }
  function resetHistory(s){s.undo.length=s.redo.length=0}
  async function load(scope,force=false){
    const s=state(scope)
    if(s.loading||s.writing){if(force)s.again=true;return}
    if(!force&&s.rev>=0&&!s.unavailable)return
    s.loading=true
    let result
    try{result=await request({op:'read',scope})}catch{}
    s.loading=false
    if(result?.ok){
      if(s.rev!==result.data.rev){
        resetHistory(s)
        adopt(s,result.data)
      }
      s.unavailable=false
    }else if(s.rev<0)s.unavailable=true
    changed(scope,!!result?.reposition)
    if(s.queue.length)flush(scope)
    else if(s.again){s.again=false;load(scope,true)}
  }
  async function flush(scope){
    const s=state(scope)
    if(s.loading||s.writing)return
    s.writing=true
    let reposition=false
    while(s.queue.length){
      const q=s.queue[0]
      // A refresh, or another pane, may have edited this same drawing.
      if(q.points?.length)reposition=true
      const conflict=!matches(s.confirmed,q)
      let result=conflict?{code:'stale'}:null
      if(!conflict)try{
        result=await request({op:q.points?'group':q.after?'put':'remove',scope,id:q.id,value:q.after,rev:s.rev,
          ...(q.points?{points:q.points}:{})})
      }catch{}
      if(result?.ok){
        s.queue.shift()
        adopt(s,result.data)
      }else if(result?.code==='stale'&&result.data&&!q.points&&!q.retried&&matches(result.data.items,q)){
        // Reapply once only when the other change concerned a different shape.
        q.retried=true
        adopt(s,result.data)
      }else{
        if(s.queue.some(p=>p.points?.length))reposition=true
        s.queue.length=0
        resetHistory(s)
        if(result?.data)adopt(s,result.data)
        else s.items=s.confirmed
        if(!result||result.code==='storage'){s.unavailable=true;s.again=true}
        warn(({limit:'当前模式的标注或关联数量已满，请先减少标注',stale:'另一处已修改标注，请核对后再试',
          grouped:'这张卡片已加入分组，不能同时锁定',locked:'内容已锁定，请先解锁所属方框',missing:'关联卡片已变化，请刷新后再试'})[result?.code]||'未能确认标注保存，请刷新核对')
      }
    }
    s.writing=false
    changed(scope,reposition)
    if(s.again){s.again=false;load(scope,true)}
  }
  function enqueue(scope,patch){
    const s=state(scope)
    s.items=apply(s.items,patch)
    s.queue.push({...patch})
    flush(scope)
    changed(scope,!!patch.points?.length)
  }
  function edit(scope,id,after,transaction){
    const s=state(scope)
    if(s.rev<0||s.unavailable)return false
    const before=get(s.items,id)
    if(same(before,after))return false
    const patch=transaction||{id,before,after}
    if(patch.id!==id||!matches(s.items,patch))return false
    s.redo.length=0
    s.undo.push(patch)
    if(s.undo.length>80)s.undo.shift()
    enqueue(scope,patch)
    return true
  }
  function history(scope,redo=false){
    const s=state(scope)
    if(s.rev<0||s.unavailable)return
    const entry=(redo?s.redo:s.undo).pop()
    if(!entry)return
    const patch=redo?entry:group.reverse(entry)
    if(!matches(s.items,patch)){
      resetHistory(s);changed(scope);warn('标注已在另一处修改，未覆盖最新内容')
      return
    }
    ;(redo?s.undo:s.redo).push(entry)
    enqueue(scope,patch)
    return patch
  }
  function notify({scope,rev}={}){
    if(!states.has(scope)||!(rev>state(scope).rev))return
    const s=state(scope)
    if(s.writing&&rev===s.rev+1)return
    load(scope,true)
  }
  return {load,state,edit,history,notify,same}
}
if(typeof module!=='undefined')module.exports={createDrawingStore}
