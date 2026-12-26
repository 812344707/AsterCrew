// Private, versioned map annotations. This module handles entity IDs, never workspace names.
export const ORG_KEY='map-organization.v1'
export const validId=x=>typeof x==='string' && /^[a-f0-9]{24}$/.test(x)
export function cleanTags(input) {
  if(!Array.isArray(input))return null
  const out=[],seen=new Set()
  for(const value of input){
    if(typeof value!=='string'||/[\u0000-\u001f\u007f]/u.test(value))return null
    const tag=value.normalize('NFKC').trim().replace(/^#+\s*/u,'').replace(/\s+/gu,' ')
    if(!tag||Array.from(tag).length>24||/[,、;；]/u.test(tag))return null
    const code=tag.toLowerCase()
    if(!seen.has(code)){seen.add(code);out.push(tag)}
  }
  return out.length<=12?out:null
}

export function readOrg(saved) {
  if(saved==null)return {}
  if(typeof saved!=='object'||Array.isArray(saved))throw new Error('invalid_organization')
  const result={}
  for(const [id,value] of Object.entries(saved)){
    if(!validId(id)||!['bot','project'].includes(value?.kind)||
       !Number.isSafeInteger(value.rev)||value.rev<1||!cleanTags(value.tags)||
       (value.parent!==''&&!validId(value.parent))||
       (value.project!==''&&(!validId(value.project)||value.kind!=='bot')))throw new Error('invalid_organization')
    result[id]={kind:value.kind,rev:value.rev,tags:cleanTags(value.tags),parent:value.parent,project:value.project}
  }
  return result
}
export function annotate(model,org,available=true){
  const s=model.snapshot
  if(!available)s.warnings.push('标签和从属设置读取失败，已暂停修改')
  s.orgAvailable=available
  for(const [kind,list] of [['project',s.projects],['bot',s.bots]]){
    for(const entity of list){
      const data=org[entity.id]
      if(data?.kind!==kind)continue
      entity.tags=data.tags
      entity.parent=data.parent
      if(kind==='bot')entity.project=data.project
      entity.rev=data.rev
    }
  }
  return model
}

// Refuse cross-kind parents, indirect cycles, stale edits and references not in the current inventory.
export function changeOrg(saved,snapshot,input){
  const {id,kind,rev,parent='',project=''}=input||{}
  if(!validId(id)||!['bot','project'].includes(kind))return {code:'invalid'}
  const list=kind==='bot'?snapshot.bots:snapshot.projects
  const prior=saved[id]
  if(!list.some(x=>x.id===id)||(prior&&prior.kind!==kind))return {code:'missing'}
  if((prior?.rev||0)!==rev)return {code:'stale'}
  const tags=cleanTags(input.tags)
  if(!tags)return {code:'tags'}
  if(project!=='' && (kind!=='bot'||!validId(project)||
     (prior?.project!==project&&!snapshot.projects.some(x=>x.id===project))))return {code:'missing'}
  if(parent!=='' && (!validId(parent)||(prior?.parent!==parent&&!list.some(x=>x.id===parent))))return {code:'missing'}
  const seen=new Set([id])
  for(let p=parent;p;p=saved[p]?.parent){
    if(seen.has(p))return {code:'cycle'}
    if(saved[p]&&saved[p].kind!==kind)return {code:'missing'}
    seen.add(p)
  }
  return {next:{...saved,[id]:{kind,rev:rev+1,tags,parent,project}}}
}
