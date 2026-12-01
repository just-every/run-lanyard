import {reconcileEventNotices} from './domain/event-notices'
import {deliverReports} from './report-delivery'
import {type Bindings} from '../auth.server'
import {actor,load,commit} from './domain/storage'
import {reconcileNotices} from './domain/notices'
import {reconcileCutoffFollowups} from './domain/cutoff-followup'
import {type Context,canonical,sha} from './domain/model'

/** Seed cron entry: D1's version guard makes overlapping ticks/commands atomic. */
export async function lanyardScheduled(controller:Pick<ScheduledController,'scheduledTime'>,env:Bindings) {
 const now=new Date(Math.max(controller.scheduledTime,Date.now())).toISOString()
 const row=await env.DB.prepare("SELECT id,email FROM oa_operators WHERE role='owner' AND status='active' ORDER BY created_at LIMIT 1").first<{id:string;email:string}>()
 if(!row)return
 for(let attempt=0;;attempt++){
  const a=await actor(env.DB,{userId:row.id,email:row.email,isOwner:true}),before=await load(env.DB),s=structuredClone(before)
  const c:Context={a,s,db:env.DB,now,sql:[],entity:'reminder-scheduler'}
  await reconcileNotices(c,a)
  reconcileCutoffFollowups(c)
  await reconcileEventNotices(c,a)
  if(s.cutoffcases.length===before.cutoffcases.length&&canonical(s.notices)===canonical(before.notices)&&canonical(s.eventnotices)===canonical(before.eventnotices))break
  const id=crypto.randomUUID();c.entity='reminder-scheduler'
  try{await commit(c,before,'notice.tick',id,await sha(id),{processedAt:now});break}
  catch(error){if((error as {status?:number}).status!==409||attempt===2)throw error}
 }
 await deliverReports(env,new Date(controller.scheduledTime).toISOString())
}
