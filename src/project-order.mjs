import {validId} from './organization.mjs'

export const ORDER_KEY='map-overview-order.v1'
const valid=ids=>Array.isArray(ids)&&ids.length<=10000&&ids.every(validId)&&new Set(ids).size===ids.length
export function readOrder(stored){
  if(stored==null)return {rev:0,ids:[]}
  if(!valid(stored.ids)||!Number.isSafeInteger(stored.rev)||stored.rev<0)throw new Error('order_unavailable')
  return {rev:stored.rev,ids:stored.ids.slice()}
}
function topIds(snapshot){
  const present=new Set(snapshot.projects.map(p=>p.id))
  return new Set(snapshot.projects.filter(p=>!present.has(p.parent)).map(p=>p.id))
}
export function showOrder(model,stored){
  const visible=topIds(model.snapshot)
  model.snapshot.projectOrder=stored?{rev:stored.rev,ids:stored.ids.filter(id=>visible.has(id)),available:true}:
    {rev:0,ids:[],available:false}
  return model
}
export function changeOrder(old,snapshot,input){
  if(input?.rev!==old.rev)return {code:'stale'}
  const ids=input.ids,keys=topIds(snapshot)
  if(!valid(ids)||ids.length!==keys.size||!ids.every(x=>keys.has(x)))return {code:'invalid'}
  // Keep a temporarily hidden or nested project in its old slot for when it returns.
  let i=0
  const saved=old.ids.map(id=>keys.has(id)?ids[i++]:id).concat(ids.slice(i))
  if(!valid(saved))return {code:'invalid'}
  return {next:{rev:old.rev+1,ids:saved}}
}
