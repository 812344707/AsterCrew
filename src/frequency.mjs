// Local aggregates for already listed chats. No message text, payloads or provider files.
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { lstat } from 'node:fs/promises'

const isSession=id=>typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
const DAY_COUNT=30
export function calendar(at){
  const today=new Date(at)
  return Array.from({length:DAY_COUNT},(_,i)=>
    new Date(today.getFullYear(),today.getMonth(),today.getDate()-DAY_COUNT+1+i).getTime())
}

export function listedSessions(raw){
  return [...new Set([
    ...raw.bots.flatMap(b=>b.chats.map(c=>c.session)),
    ...raw.agents.filter(a=>a.kind==='chat').map(a=>a.session)
  ].filter(isSession))]
}

// Bind by an ordinal, so raw session keys never come back in the result. The only text put
// into the statement is strictly validated UUIDs. SQL is piped on stdin and never logged.
function statement(ids,days,at){
  if(!ids.length || !ids.every(isSession)||!Number.isSafeInteger(at)||
    !days.every(n=>Number.isSafeInteger(n)))throw new Error('invalid_scope')
  const input=ids.map((id,i)=>`(${i},'${id}')`).join(',')
  const bin=days.map((n,i)=>`WHEN sent >= ${n} THEN ${i}`).reverse().join(' ')
  return `.bail on
.timeout 350
PRAGMA query_only=ON;
PRAGMA trusted_schema=OFF;
PRAGMA temp_store=MEMORY;
WITH scope(ix,session_id) AS (VALUES ${input}),
current_chats AS MATERIALIZED (
  SELECT k.ix, s.session_id, s.epoch FROM scope k
  JOIN journal_chat_state s ON s.session_id=k.session_id
),
delivered AS (
  SELECT c.ix,d.item_id,a.message_id,a.admitted_personal AS personal,
         CASE WHEN a.submitted_at>0 AND a.submitted_at<=${at} THEN a.submitted_at END AS sent
  FROM current_chats c
  JOIN journal_delivered_prompts d USING(session_id,epoch)
  JOIN journal_items i USING(session_id,epoch,item_id)
  LEFT JOIN journal_submission_attempts a ON a.session_id=d.session_id
      AND a.epoch=d.epoch AND a.item_id=d.item_id
  WHERE i.root=1 AND i.hidden=0 AND i.prompt=1 AND i.message_role='user'
    AND i.subagent_row=0 AND i.command_entry=0
    AND (a.message_id IS NULL OR (a.current=1 AND a.dispatch_state='accepted' AND a.request_failure=0))
),
messages AS (
  SELECT ix,MIN(sent) sent,MAX(personal=1) personal
  FROM delivered
  GROUP BY ix,message_id,CASE WHEN message_id IS NULL THEN item_id END
),
binned AS (
  SELECT ix,CASE WHEN sent IS NULL THEN -2 ${bin} ELSE -1 END AS day,personal FROM messages
)
SELECT ix,-3 day,0 mine,0 total FROM current_chats
UNION ALL
SELECT ix,day,SUM(CASE WHEN personal THEN 1 ELSE 0 END) mine,COUNT(*) total
FROM binned WHERE day<>-1 GROUP BY ix,day;
`
}

function query(file,sql){
  return new Promise((resolve,reject)=>{
    const child=execFile('/usr/bin/sqlite3',['-batch','-bail','-init','/dev/null','-readonly','-json',file],{
      env:{PATH:'/usr/bin:/bin',LC_ALL:'C'},timeout:5500,maxBuffer:4*1024*1024,
      shell:false,windowsHide:true
    },(err,stdout)=>{
      if(err){reject(new Error('unavailable'));return}
      try{resolve(JSON.parse(stdout.trim()||'[]'))}catch{reject(new Error('schema'))}
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(sql)
  })
}

export async function readFrequency(raw,at=Date.now(),directory=process.env.ORCA_USER_DATA_PATH){
  const days=calendar(at)
  const ids=listedSessions(raw)
  const records=new Map()
  try{
    if(!ids.length || ids.length>10000)throw new Error('scope')
    const root=directory || (process.platform==='darwin'?join(homedir(),'Library','Application Support','orca'):'')
    if(!isAbsolute(root))throw new Error('location')
    const file=join(root,'agent-session-domain.db')
    if(!(await lstat(file)).isFile())throw new Error('missing')
    const rows=await query(file,statement(ids,days,at))
    for(const {ix,day,mine,total} of rows){
      if(![ix,day,mine,total].every(Number.isSafeInteger) || !ids[ix] || day< -3 || day>=days.length ||
        day===-1 || mine<0 || mine>total)throw new Error('schema')
      const id=ids[ix]
      if(day===-3){records.set(id,{daily:[],undated:0});continue}
      const entry=records.get(id)
      if(!entry)throw new Error('scope')
      if(day===-2)entry.undated+=total
      else entry.daily.push([day,mine,total])
    }
    return {days,records,ok:records.size>0}
  }catch{
    // Never use a chat's last update as a substitute for a message count.
    return {days,records:new Map(),ok:false}
  }
}

export function addFrequency(snapshot,sessions,frequency){
  if(!frequency)return
  const eligible=new Set(snapshot.rows.filter(x=>x.kind==='chat'||x.kind==='direct').map(x=>x.id))
  const chats={}
  for(const [session,id] of sessions){
    if(!id||!eligible.has(id)||!frequency.records.has(session))continue
    chats[id]=frequency.records.get(session)
  }
  snapshot.frequency={days:frequency.days,chats,ok:frequency.ok&&Object.keys(chats).length>0}
}
