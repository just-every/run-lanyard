import {type Bindings} from '../auth.server'
import {keyed} from './domain/model'
import {liveWebhookOwner,openWebhookReceiver,webhookEndpoint} from './partner-webhooks'

const retryMinutes=[1,5,15,60]
const maxAttempts=retryMinutes.length+1
const inQueue="status IN ('pending','retrying','sending')"
type Delivery={subscription_id:string;event_id:string;payload:string;attempts:number}

/** Leased claims survive restarts. Receivers deduplicate by the event ID. */
export async function deliverWebhooks(env:Bindings,scheduledAt:number) {
 if(env.RER_DEMO==='1')return
 const db=env.DB
 const clock=()=>Math.max(scheduledAt,Date.now())
 const now=clock()
 const ready=await db.batch([
  db.prepare(`UPDATE l_partner_webhook_deliveries SET status='failed',next_attempt_at=NULL,claim_id=NULL,last_http_status=NULL,last_error='Delivery outcome unknown'
   WHERE status='sending' AND next_attempt_at<=? AND attempts>=?`).bind(now,maxAttempts),
  db.prepare(`SELECT d.subscription_id,d.event_id FROM l_partner_webhook_deliveries d JOIN l_partner_webhooks w ON w.id=d.subscription_id
   WHERE ${inQueue} AND d.next_attempt_at<=? AND d.attempts<? AND ${liveWebhookOwner}
   ORDER BY d.next_attempt_at,d.event_id,d.subscription_id LIMIT 10`).bind(now,maxAttempts),
 ])
 for(const candidate of ready[1].results as Pick<Delivery,'subscription_id'|'event_id'>[]){
  const {subscription_id,event_id}=candidate,claim=crypto.randomUUID()
  const claimedAt=clock()
  const delivery=await db.prepare(`UPDATE l_partner_webhook_deliveries SET status='sending',attempts=attempts+1,last_attempt_at=?,next_attempt_at=?,claim_id=?
   WHERE subscription_id=? AND event_id=? AND ${inQueue} AND next_attempt_at<=? AND attempts<?
   AND EXISTS(SELECT 1 FROM l_partner_webhooks w WHERE w.id=subscription_id AND ${liveWebhookOwner})
   RETURNING payload,attempts,(SELECT sealed_receiver FROM l_partner_webhooks WHERE id=?) AS sealed_receiver`)
   .bind(claimedAt,claimedAt+120_000,claim,subscription_id,event_id,claimedAt,maxAttempts,subscription_id)
   .first<Pick<Delivery,'payload'|'attempts'>&{sealed_receiver:string}>()
  if(!delivery)continue
  let httpStatus:number|null=null,error:string|null=null
  try{
   const {url,secret}=await openWebhookReceiver(env,subscription_id,delivery.sealed_receiver)
   const endpoint=webhookEndpoint(url,env)
   const timestamp=String(Math.floor(Date.now()/1000))
   const signature=await keyed(secret,`${timestamp}.${delivery.payload}`)
   const current=await db.prepare(`SELECT 1 FROM l_partner_webhooks w JOIN l_partner_webhook_deliveries d ON d.subscription_id=w.id
    WHERE w.id=? AND d.event_id=? AND d.claim_id=? AND ${liveWebhookOwner}`).bind(subscription_id,event_id,claim).first()
   if(!current)continue
   try{
    const response=await fetch(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(5000),body:delivery.payload,
     headers:{'content-type':'application/json','x-lanyard-event-id':event_id,'x-lanyard-timestamp':timestamp,'x-lanyard-signature':`v1=${signature}`}})
    httpStatus=response.status
    error=response.ok?null:'Receiver declined the delivery'
    if(response.body)await response.body.cancel().catch(()=>{})
   }catch{error='Receiver unavailable or timed out'}
  }catch{error='Receiver URL or signing secret is unavailable'}
  const delay=retryMinutes[delivery.attempts-1],next=error&&delay?clock()+delay*60_000:null
  const status=error?(next?'retrying':'failed'):'delivered'
  await db.prepare(`UPDATE l_partner_webhook_deliveries SET status=?,next_attempt_at=?,last_http_status=?,last_error=?,claim_id=NULL
   WHERE subscription_id=? AND event_id=? AND claim_id=?`).bind(status,next,httpStatus,error,subscription_id,event_id,claim).run()
 }
}
