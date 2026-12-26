// The same UI opens offline with fictitious data. The worker never falls back to this example.
function exampleMap(){
  const now=Date.now()
  const projects=['北辰工作台','潮汐移动端','星港设计系统','开发者文档'].map((name,i)=>({name,id:'p'+i}))
  const bots=['版本协调','接口检查','性能分析','产品设计','开发助手','视觉走查','文档编辑','示例维护'].map((name,i)=>({name,id:'b'+i,agent:i%2?'Codex':'Antigravity'}))
  const labels=[['研发','重点'],['产品'],['研发'],['文档']]
  for(const [i,p] of projects.entries())p.tags=labels[i]
  const specialties=[['协调'],['统计','数据'],['绘图'],['设计'],['开发'],['协调'],['文档'],['资料']]
  for(const [i,b] of bots.entries()){
    b.tags=specialties[i]
    b.project='p'+[0,0,0,1,1,2,3,3][i]
    if(i===1||i===2)b.parent='b0'
    if(i===4)b.parent='b3'
  }
  const rows=[]
  function add(title,p,b,status,m,kind='chat',parent=-1){
    const id='r'+rows.length
    rows.push({id,title,kind,project:projects[p]?.id || '',bot:bots[b]?.id || '',
      workspace:kind==='chat'?'':projects[p]?.name || '',agent:bots[b]?.agent || 'Codex',
      parent:parent<0?'':'r'+parent,via:parent<0?'':'派工',status,seen:now-m*60000,
      source:kind==='chat'?'手动归类':kind==='worker'?'派工记录':'直接工作区',manual:kind==='chat',
      items:status==='attention'?[rows.length+1]:[],action:kind==='chat'?'chat':kind==='terminal'?'terminal':'workspace'})
  }
  add('确认发布范围',0,0,'attention',2)
  add('复核返回字段',0,1,'running',5,'chat',0)
  add('绘制性能趋势',0,2,'waiting',9,'chat',0)
  add('整理接口文档',0,null,'done',93,'direct')
  add('确认新版交互',1,3,'attention',7)
  add('同步模块回归测试',1,4,'running',3,'terminal',4)
  add('修复长文本换行',1,null,'done',52,'direct')
  add('核对主题配色',2,5,'running',12)
  add('清理重复图标',2,1,'done',41,'chat',7)
  add('更新组件示例',2,null,'done',78,'direct')
  add('核对命令行用法',3,6,'waiting',22)
  add('维护入门示例',3,7,'done',97)
  add('更新版本日志',3,6,'planned',122)
  add('检查缺失字段',0,null,'done',130,'worker',1)
  add('核对表格列名',0,null,'done',131,'worker',13)
  rows[0].itemInfo=[{number:1,status:'attention',title:'确认发布时间'},{number:2,status:'planned',title:'整理筛选记录'}]
  rows[0].items=[1,2]
  rows[13].archived=rows[14].archived=true
  const workspaces=[]
  function space(title,p,status,members,parent=-1){
    const id='s'+workspaces.length
    workspaces.push({id,kind:'space',title,project:'p'+p,bot:'',members:members.map(n=>'r'+n),
      action:'workspace',parent:parent<0?'':'s'+parent,via:parent<0?'':'子工作区',
      source:'工作区记录',status,seen:now-120000,items:[]})
  }
  space('北辰主工作区',0,'empty',[])
  space('接口联调',0,'done',[3],0)
  space('潮汐移动端主工作区',1,'done',[6])
  space('同步测试',1,'running',[5],2)
  space('长文本验证',1,'empty',[],2)
  space('主题配色',2,'done',[9])
  return {rows,projects,bots,workspaces,at:now,warnings:[]}
}
