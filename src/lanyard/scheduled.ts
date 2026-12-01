import {reconcileEventNotices} from './domain/event-notices'
import {deliverReports} from './report-delivery'
import {deliverSchedulePush} from './schedule-push'
import {deliverWebhooks} from './webhook-delivery'
import {runtimeBindings,type Bindings} from '../auth.server'
import {actor,load,commit} from './domain/storage'
import {reconcileNotices} from './domain/notices'
import {reconcileCutoffFollowups} from './domain/cutoff-followup'
import {type Context,canonical,sha} from './domain/model'

/** Seed cron entry: D1's version guard makes overlapping ticks/commands atomic. */
export async function lanyardScheduled(controller:Pick<ScheduledController,'scheduledTime'>,env:Bindings,deliveryTime?:number) {
 const time=controller.scheduledTime
 const results=await Promise.allSettled([reconcileScheduledWork(time,env,deliveryTime),deliverWebhooks(runtimeBindings(env),time)])
 const failures=results.filter(result=>result.status==='rejected').map(result=>result.reason)
 if(failures.length)throw new AggregateError(failures,'Lanyard scheduled work failed')
}

async function reconcileScheduledWork(time:number,env:Bindings,deliveryTime?:number) {
 const dispatchTime=()=>Math.max(time,deliveryTime??Date.now())
 const now=new Date(dispatchTime()).toISOString()
 const row=await env.DB.prepare("SELECT id,email FROM oa_operators WHERE role='owner' AND status='active' ORDER BY created_at LIMIT 1").first<{id:string;email:string}>()
 if(!row)return
 let timezone:string
 for(let attempt=0;;attempt++){
  const a=await actor(env.DB,{userId:row.id,email:row.email,isOwner:true}),before=await load(env.DB),s=structuredClone(before)
  timezone=s.timezone
  const c:Context={a,s,db:env.DB,now,sql:[],entity:'reminder-scheduler'}
  await reconcileNotices(c,a)
  reconcileCutoffFollowups(c)
  await reconcileEventNotices(c,a)
  if(s.cutoffcases.length===before.cutoffcases.length&&canonical(s.notices)===canonical(before.notices)&&canonical(s.eventnotices)===canonical(before.eventnotices))break
  const id=crypto.randomUUID();c.entity='reminder-scheduler'
  try{await commit(c,before,'notice.tick',id,await sha(id),{processedAt:now});break}
  catch(error){if((error as {status?:number}).status!==409||attempt===2)throw error}
 }
 const scheduledAt=new Date(time).toISOString()
 await Promise.all([deliverReports(env,scheduledAt),deliverSchedulePush(env,scheduledAt),
  deliverSchedulePush(env,new Date(dispatchTime()).toISOString(),{timezone,now:dispatchTime})])
}
