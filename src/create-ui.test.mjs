import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {assemble} from './model.mjs'
import {workspace,sample} from './fixtures.mjs'

const load=createRequire(import.meta.url)
const B=load('../ui/board-data.js'),G=load('../ui/group.js')
const T=load('../ui/tree-data.js'),O=load('../ui/overview-data.js')
const source=file=>readFileSync(new URL('../ui/'+file,import.meta.url),'utf8')
function map(mask=false){
  const a={...workspace(),branch:'main',defaultBranch:true}
  const b={...workspace('child'),parent:a.wid,parentInstance:a.instance,branch:'topic'}
  const folder={...workspace('folder','other'),workspaceKind:'folder'}
  const {snapshot}=assemble(sample({spaces:[a,b,folder]}))
  return T.build(B.init(snapshot,mask,G))
}

test('only visible Git project and workspace nodes offer creation in all three layouts',()=>{
  const tree=map()
  const [project,parent,child]=[...tree.nodes.values()].filter(n=>n.canBranch)
  assert.equal(project.kind,'project')
  assert.equal(project.defaultBranch,'main')
  assert.equal(parent.branch,'main')
  assert.equal(child.branch,'topic')
  const scope=O.selection(tree,[parent.id])
  for(const plan of [O.layout(tree,T,{full:true}),O.layout(tree,T,{scope}),T.layout(tree,{level:'all'})]){
    assert.deepEqual(new Set(plan.boxes.filter(b=>b.n.canBranch).map(b=>b.n.id)),new Set([project.id,parent.id,child.id]))
    assert.ok(plan.boxes.every(b=>['root','project','space'].includes(b.n.kind)))
  }
  for(const n of map(true).nodes.values())assert.ok(!n.canBranch&&!n.branch&&!n.defaultBranch)
})

test('hover and keyboard actions fit the narrowest cards in either color scheme',()=>{
  const board=source('board.css'),overview=source('overview.css'),canvas=source('tree.css')
  const rule=(css,selector)=>{
    const at=css.indexOf(selector+'{')
    assert.notEqual(at,-1,selector)
    return css.slice(at+selector.length+1,css.indexOf('}',at))
  }
  const px=(css,key)=>Number(css.match(new RegExp('(?:^|;)'+key+':([0-9.]+)px'))?.[1])
  const add=rule(board,'.new-branch')
  assert.match(add,/opacity:0;pointer-events:none/)
  assert.match(rule(board,'.ov-node:is(:hover,:focus-within) .new-branch'),/opacity:1;pointer-events:auto/)
  assert.match(add,/color:var\(--brand-ink\)/)
  assert.equal(new Set([...board.matchAll(/--brand-ink:(#[a-f0-9]+)/g)].map(m=>m[1])).size,2)
  const state='.ov-node:has(.new-branch):is(:hover,:focus-within)'
  const tools=rule(overview,state+' :is(.ov-edit,.ov-flag,.new-branch,.ov-done)').trim()
  assert.match(tools,/position:static;flex:none/)
  const gap=Number(tools.match(/margin:0 0 0 (\d+)px/)[1])
  const right=px(rule(overview,state),'padding-right')
  assert.ok(right>=px(rule(overview,'.ov-fork,.ov-edit'),'width')/2+4)
  const more=rule(canvas,'.pc-more').trim()
  const offset=px(more,'right')
  assert.match(more,/position:absolute/)
  assert.match(rule(canvas,'.pc-node:is(.pc-saved,:hover,:focus-within,.pc-selected) .pc-more'),/opacity:1;pointer-events:auto/)
  assert.match(rule(canvas,'#pc-menu'),/position:fixed/)
  const toggle=px(rule(canvas,'.pc-surface.mini .pc-toggle'),'width')/2+5
  assert.ok(offset>=toggle)
  const tree=map()
  for(const width of [320,360,720,1024,1440]){
    const view=O.layout(tree,T,{width,height:110,full:true})
    // The sort handle only exists on projects. Unread is a workspace-only fourth action.
    const item=px(tools,'width')+gap
    assert.ok(view.cardWidth-2-right-Math.max(4*item,3*item+px(rule(overview,'.ov-handle'),'width'))>20)
    assert.ok(view.cardHeight>px(tools,'height'))
    const minWidth=Math.min(...T.layout(tree,{width,level:'all'}).boxes.filter(b=>b.n.canBranch).map(b=>b.w))
    const row=Math.max(px(more,'min-width'),13+17+5+12) // bookmark, dots, gap and padding
    assert.ok(minWidth-offset-row>toggle)
  }
})
