import {buildPushPayload} from '@block65/webcrypto-web-push'
import type {Bindings} from '../auth.server'
import {schedulePushMessage,schedulePushTtl} from './domain/schedule-notices'
import {wall} from './domain/settings'
import {activePushIdentity,schedulePushKey} from './schedule-push-devices'

const batchSize=24
const activeDevice=`EXISTS(SELECT 1 ${activePushIdentity} AND p.id=d.staff_id AND o.id=d.operator_id AND o.version=d.operator_version)`
const queued=`json_extract(n.data,'$.status')='current' AND json_extract(n.data,'$.acknowledgedAt') IS NULL
 AND json_extract(n.data,'$.pushVersion')>d.opted_in_version AND json_extract(n.data,'$.createdAt') BETWEEN ? AND ?
 AND ${activeDevice}
 AND NOT EXISTS(SELECT 1 FROM l_schedule_push_deliveries sent WHERE sent.notice_id=n.id AND sent.device_id=d.id)`
const quietStart="json_extract(pref.data,'$.quietStart')",quietEnd="json_extract(pref.data,'$.quietEnd')"
const quietAt=(time:string)=>`(CASE WHEN ${quietStart}<${quietEnd}
 THEN ${time}>=${quietStart} AND ${time}<${quietEnd}
 ELSE ${time}>=${quietStart} OR ${time}<${quietEnd} END)`
const queuedReminder=`json_extract(n.data,'$.status')='active' AND json_extract(n.data,'$.kind')='acknowledgment'
 AND json_extract(n.data,'$.escalation')=0 AND json_extract(n.data,'$.employee')=1
 AND json_extract(n.data,'$.pushVersion')>d.opted_in_version AND json_extract(n.data,'$.due')<=?
 AND json_extract(n.data,'$.expires')>? AND ${activeDevice}
 AND NOT EXISTS(SELECT 1 FROM l_records pref CROSS JOIN (SELECT ? AS time) tick
  WHERE pref.kind='noticepreferences' AND json_extract(pref.data,'$.staffId')=d.staff_id AND ${quietStart}<>''
  AND (${quietAt("json_extract(n.data,'$.pushDueWall')")} OR ${quietAt('tick.time')}))
 AND NOT EXISTS(SELECT 1 FROM l_schedule_push_deliveries sent WHERE sent.notice_id=n.id AND sent.device_id=d.id)`
const cutoff=(at:string)=>new Date(Date.parse(at)-schedulePushTtl*1000).toISOString()
type Candidate={notice_id:string;revision:number;kind:string;language:'en'|'es';device_id:string;operator_version:number;endpoint:string;p256dh:string;auth:string;expires:string|null}
export type PushOutcome={state:'queued'|'attempted'|'accepted'|'failed';devices:number}

function groupOutcomes(rows:(PushOutcome&{id:string})[]){
 const outcomes:Record<string,PushOutcome[]>={}
 for(const {id,state,devices} of rows)(outcomes[id]??=[]).push({state,devices})
 return outcomes
}

/** Match the history reader's existing scope without exposing device data. */
export async function schedulePushHistory(db:D1Database,staffId:string|null){
 const rows=(await db.prepare(`SELECT n.id,sent.state,COUNT(*) devices
  FROM l_schedule_push_deliveries sent JOIN l_records n ON n.kind='schedulenotices' AND n.id=sent.notice_id
  WHERE (? IS NULL OR json_extract(n.data,'$.staffId')=?)
  GROUP BY n.id,sent.state ORDER BY sent.state`).bind(staffId,staffId).all<PushOutcome&{id:string}>()).results
 return groupOutcomes(rows)
}

// Return counts for an employee's own notices. Device identifiers and endpoints
// stay in the delivery tables.
export async function schedulePushOutcomes(db:D1Database,staffId:string,at:string){
 const rows=(await db.prepare(`WITH own AS (
   SELECT kind,id,data FROM l_records WHERE
    (kind='schedulenotices' AND json_extract(data,'$.staffId')=?) OR
    (kind='notices' AND json_extract(data,'$.recipient')=? AND json_extract(data,'$.kind')='acknowledgment'
     AND json_extract(data,'$.employee')=1 AND json_extract(data,'$.escalation')=0)
  )
  SELECT n.id,sent.state,COUNT(*) devices FROM own n JOIN l_schedule_push_deliveries sent ON sent.notice_id=n.id
  GROUP BY n.id,sent.state
  UNION ALL
  SELECT n.id,'queued',COUNT(*) FROM own n JOIN l_schedule_push_devices d ON d.staff_id=?
  WHERE n.kind='schedulenotices' AND ${queued}
  GROUP BY n.id
  ORDER BY 2`).bind(staffId,staffId,staffId,cutoff(at),at).all<PushOutcome&{id:string}>()).results
 return groupOutcomes(rows)
}

export async function deliverSchedulePush(env:Bindings,at:string,reminder?:{timezone:string;now:()=>number}){
 const {DB}=env
 const source=reminder
  ?"n.kind='notices' AND json_extract(n.data,'$.recipient')=d.staff_id"
  :"n.kind='schedulenotices' AND json_extract(n.data,'$.staffId')=d.staff_id"
 const pending=reminder?queuedReminder:queued
 const bounds=(time:string)=>reminder?[time,time,wall(time,reminder.timezone).time]:[cutoff(time),time]
 const candidates=(await DB.prepare(`SELECT n.id notice_id,n.revision,json_extract(n.data,'$.kind') kind,d.id device_id,d.operator_version,d.endpoint,d.p256dh,d.auth,
   CASE WHEN json_extract(lang.data,'$.language')='es' THEN 'es' ELSE 'en' END language,
   json_extract(n.data,'$.expires') expires
   FROM l_schedule_push_devices d
   JOIN l_records n ON ${source}
   LEFT JOIN l_records lang ON lang.kind='clocklanguages' AND json_extract(lang.data,'$.staffId')=d.staff_id
   WHERE ${pending}
   ORDER BY COALESCE(json_extract(n.data,'$.due'),json_extract(n.data,'$.createdAt')),n.id,d.id LIMIT ?`).bind(...bounds(at),batchSize).all<Candidate>()).results
 if(!candidates.length)return
 const vapid=await schedulePushKey(env)
 if(!vapid)throw Error('Schedule push key unavailable')
 for(const n of candidates){
  const preparing=reminder?reminder.now():Date.parse(at)
  const ttl=n.expires?Math.min(schedulePushTtl,Math.floor((Date.parse(n.expires)-preparing)/1000)):schedulePushTtl
  if(ttl<=0)continue
  const message={data:JSON.stringify(schedulePushMessage(n.notice_id,n.kind,n.language)),options:{ttl}}
  const subscription={endpoint:n.endpoint,expirationTime:null,keys:{p256dh:n.p256dh,auth:n.auth}}
  const payload=await buildPushPayload(message,subscription,vapid).catch(()=>null)
  // Claim before crossing the provider boundary. A timeout can mean the
  // provider accepted it, so replay never sends a second request for this pair.
  const dispatch=reminder?new Date(reminder.now()).toISOString():at
  const claim=await DB.prepare(`INSERT INTO l_schedule_push_deliveries(notice_id,device_id,state,attempted_at)
   SELECT n.id,d.id,'attempted',? FROM l_schedule_push_devices d JOIN l_records n ON ${source}
   WHERE d.id=? AND d.operator_version=? AND n.id=? AND n.revision=? AND ${pending}
   ON CONFLICT DO NOTHING`).bind(dispatch,n.device_id,n.operator_version,n.notice_id,n.revision,...bounds(dispatch)).run()
  if(!claim.meta.changes)continue
  const result=await send(n.endpoint,payload)
  const update=DB.prepare('UPDATE l_schedule_push_deliveries SET state=? WHERE notice_id=? AND device_id=?')
   .bind(result.state,n.notice_id,n.device_id)
  if(result.expired)await DB.batch([update,DB.prepare('DELETE FROM l_schedule_push_devices WHERE id=? AND operator_version=?')
   .bind(n.device_id,n.operator_version)])
  else if(result.state!=='attempted')await update.run()
 }
}

async function send(endpoint:string,payload:Awaited<ReturnType<typeof buildPushPayload>>|null):Promise<{state:Exclude<PushOutcome['state'],'queued'>;expired:boolean}>{
 if(!payload)return {state:'failed',expired:false}
 let status:number
 try{
  const response=await fetch(endpoint,{...payload,redirect:'manual',signal:AbortSignal.timeout(5000)})
  status=response.status
  await response.body?.cancel().catch(()=>{})
 }catch{return {state:'attempted',expired:false}}
 return {state:status>=200&&status<300?'accepted':'failed',expired:status===404||status===410}
}
