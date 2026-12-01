import {buildPushPayload} from '@block65/webcrypto-web-push'
import type {Bindings} from '../auth.server'
import {schedulePushMessage,schedulePushTtl} from './domain/schedule-notices'
import {activePushIdentity,schedulePushKey} from './schedule-push-devices'

const batchSize=24
const activeDevice=`EXISTS(SELECT 1 ${activePushIdentity} AND p.id=d.staff_id AND o.id=d.operator_id AND o.version=d.operator_version)`
type Candidate={notice_id:string;revision:number;kind:string;language:'en'|'es';device_id:string;endpoint:string;p256dh:string;auth:string}

export async function deliverSchedulePush(env:Bindings,at:string){
 const {DB}=env
 const cutoff=new Date(Date.parse(at)-schedulePushTtl*1000).toISOString()
 const candidates=(await DB.prepare(`SELECT n.id notice_id,n.revision,json_extract(n.data,'$.kind') kind,d.id device_id,d.endpoint,d.p256dh,d.auth,
   CASE WHEN json_extract(lang.data,'$.language')='es' THEN 'es' ELSE 'en' END language
   FROM l_schedule_push_devices d
   JOIN l_records n ON n.kind='schedulenotices' AND json_extract(n.data,'$.staffId')=d.staff_id
   LEFT JOIN l_records lang ON lang.kind='clocklanguages' AND json_extract(lang.data,'$.staffId')=d.staff_id
   WHERE json_extract(n.data,'$.status')='current' AND json_extract(n.data,'$.acknowledgedAt') IS NULL
   AND json_extract(n.data,'$.pushVersion')>d.opted_in_version AND json_extract(n.data,'$.createdAt') BETWEEN ? AND ?
   AND ${activeDevice}
   AND NOT EXISTS(SELECT 1 FROM l_schedule_push_deliveries sent WHERE sent.notice_id=n.id AND sent.device_id=d.id)
   ORDER BY json_extract(n.data,'$.createdAt'),n.id,d.id LIMIT ?`).bind(cutoff,at,batchSize).all<Candidate>()).results
 if(!candidates.length)return
 const vapid=await schedulePushKey(env)
 if(!vapid)throw Error('Schedule push key unavailable')
 for(const n of candidates){
  const message={data:JSON.stringify(schedulePushMessage(n.notice_id,n.kind,n.language)),options:{ttl:schedulePushTtl}}
  const payload=await buildPushPayload(message,{endpoint:n.endpoint,expirationTime:null,keys:{p256dh:n.p256dh,auth:n.auth}},vapid)
  // Claim before crossing the provider boundary. A timeout can mean the
  // provider accepted it, so replay never sends a second request for this pair.
  const claim=await DB.prepare(`INSERT INTO l_schedule_push_deliveries(notice_id,device_id,state,attempted_at)
   SELECT n.id,d.id,'attempted',? FROM l_schedule_push_devices d JOIN l_records n
    ON n.kind='schedulenotices' AND json_extract(n.data,'$.staffId')=d.staff_id
   WHERE d.id=? AND d.endpoint=? AND d.p256dh=? AND d.auth=? AND n.id=? AND n.revision=?
    AND json_extract(n.data,'$.pushVersion')>d.opted_in_version
    AND ${activeDevice}
   ON CONFLICT DO NOTHING`).bind(at,n.device_id,n.endpoint,n.p256dh,n.auth,n.notice_id,n.revision).run()
  if(!claim.meta.changes)continue
  let status=0
  try{
   const response=await fetch(n.endpoint,{...payload,redirect:'manual',signal:AbortSignal.timeout(5000)})
   status=response.status
   await response.body?.cancel()
  }catch{/* A refused or ambiguous request retains its deduplication claim. */}
  const accepted=status>=200&&status<300
  if(status===404||status===410)await DB.prepare('DELETE FROM l_schedule_push_devices WHERE id=? AND endpoint=? AND p256dh=? AND auth=?')
   .bind(n.device_id,n.endpoint,n.p256dh,n.auth).run()
  else await DB.prepare('UPDATE l_schedule_push_deliveries SET state=? WHERE notice_id=? AND device_id=?')
   .bind(accepted?'accepted':'failed',n.notice_id,n.device_id).run()
 }
}
