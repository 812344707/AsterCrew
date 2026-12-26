// Logical positions are independent of the viewport transform and can be tested without the DOM.
const MapLayout = (() => {
  function plan(groups, view, childRows, width, heights=new Map()) {
    const nodes=[], wires=[]
    const draw=(type,data,x,y,w,h)=>{
      const item={type,data,x,y,w,h}
      nodes.push(item)
      return item
    }
    function link(a,b,side,tint){
      const x=a.x+side*a.w/2, y=a.y
      const x2=b.x-side*b.w/2, y2=b.y, mid=(x+x2)/2
      wires.push({d:'M'+x+' '+y+' C'+mid+' '+y+' '+mid+' '+y2+' '+x2+' '+y2,tint})
    }
    const totalHeight=(arr,gap)=>arr.reduce((h,b)=>h+b.span,0)+Math.max(0,arr.length-1)*gap
    const column=(arr,gap,mid,make)=>{
      let top=mid-totalHeight(arr,gap)/2
      for(const box of arr){make(box,top+box.span/2);top+=box.span+gap}
    }
    const sub=(r,d)=>{
      const below=d<64?childRows(r).map(child=>sub(child,d+1)):[]
      return {r,below,span:Math.max(65,totalHeight(below,12))}
    }
    function paintLeaf(box,parent,side,y,tint) {
      const w=box.more?136:224, h=box.more?32:65
      const x=parent.x+side*(parent.w/2+42+w/2)
      const me=draw(box.more?'more':'row',box,x,y,w,h)
      link(parent,me,side,tint)
      if(!box.more) column(box.below,12,y,(b,cy)=>paintLeaf(b,me,side,cy,tint))
    }
    if(!view.focus && groups.length>6){
      // Overview for large teams. Each card opens its own tree at a readable scale.
      const n=groups.length
      const cols=Math.min(n,Math.max(2,Math.min(6,Math.round((width-10)/250))))
      let top=-50
      for(let i=0;i<n;i+=cols){
        let tallest=100
        for(const [col,g] of groups.slice(i,i+cols).entries()){
          const h=Math.max(100,heights.get(g.id)||0)
          const x=(col-(cols-1)/2)*258
          draw('summary',{g},x,top+h/2,232,h)
          tallest=Math.max(tallest,h)
        }
        top+=tallest+16
      }
    } else if(view.mode==='branches'||view.mode==='spaces'){
      const lanes=groups.map(g=>{
        const below=view.collapsed.has(g.id)?[]:g.roots.map(r=>sub(r,0))
        return {g,below,span:Math.max(80,totalHeight(below,12))}
      })
      column(lanes,44,0,({g,below},y)=>{
        const head=draw('thread',{g},0,y,266,80)
        column(below,12,y,(b,cy)=>paintLeaf(b,head,1,cy,g.id))
      })
    } else {
      const stacks=[[],[]]
      const twoSided=!view.focus&&groups.length>1
      for(const g of groups){
        const cap=view.focus || view.expanded.has(g.id) ? g.roots.length : groups.length<3 ? 6 : 3
        const below=view.collapsed.has(g.id)?[]:g.roots.slice(0,cap).map(r=>sub(r,0))
        if(below.length && cap<g.roots.length) below.push({more:g,remain:g.roots.length-cap,span:32})
        const h=Math.max(76,heights.get(g.id)||0),span=Math.max(h,totalHeight(below,12))
        const side=!twoSided||totalHeight(stacks[1],38)<totalHeight(stacks[0],38)?1:0
        stacks[side].push({g,below,span,h})
      }
      for(let pos=0;pos<2;pos++){
        const side=pos===0?-1:1
        column(stacks[pos],38,0,({g,below,h},y)=>{
          const parent=draw('group',{g},twoSided?side*108:0,y,174,h)
          column(below,12,y,(b,cy)=>paintLeaf(b,parent,side,cy,g.id))
        })
      }
    }
    if(!nodes.length)return {nodes,wires,left:0,top:0,width:1,height:1}
    const left=Math.min(...nodes.map(n=>n.x-n.w/2)),right=Math.max(...nodes.map(n=>n.x+n.w/2))
    const top=Math.min(...nodes.map(n=>n.y-n.h/2)),bottom=Math.max(...nodes.map(n=>n.y+n.h/2))
    return {nodes,wires,left,top,width:right-left,height:bottom-top}
  }
  return {plan}
})()
if(typeof module!=='undefined') module.exports=MapLayout
