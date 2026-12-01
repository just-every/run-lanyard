import {type Bindings} from '../auth.server'
import {decryptJson,encode,encryptJson,utf8} from '../modules/operator-auth/identity/oidc/aes-gcm.mjs'
import {type Actor,keys,need,sha,text} from './domain/model'

type Subscription={id:string;label:string;site:string;endpoint_host:string;revoked_at:number|null;active:number}
const ownerAuthority="SELECT 1 FROM oa_operators WHERE id=? AND version=? AND role='owner' AND status='active'"
export const liveWebhookOwner=`w.revoked_at IS NULL AND EXISTS(SELECT 1 FROM oa_operators o
 WHERE o.id=w.owner_id AND o.version=w.owner_version AND o.role='owner' AND o.status='active')`

export function webhookEndpoint(value:string,env:Bindings) {
 const url=URL.canParse(value)?new URL(value):null
 need(url&&!url.username&&!url.password&&!url.href.includes('#'),'Enter a webhook URL without credentials or a fragment')
 const appOrigin=new URL(env.AUTH_ORIGIN)
 if(env.AUTH_LOCAL==='true'){
  // Miniflare allows private network fetches. Keep development receivers on
  // an explicit loopback port, without resolving an owner-supplied hostname.
  need(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port&&url.port!==appOrigin.port,
   'Use an HTTP receiver on 127.0.0.1 with a separate port in local development')
  return url
 }
 const host=url.hostname
 need(url.protocol==='https:'&&!url.port&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]+$/.test(host)&&
  !/\.(?:localhost|local|internal|home|lan|test|invalid|onion|arpa)$/.test(host)&&host!==appOrigin.hostname,
 'Use a public HTTPS webhook URL')
 return url
}

async function encryptionKey(env:Bindings) {
 const material=await crypto.subtle.digest('SHA-256',utf8.encode(`lanyard-webhook-sealing/v1\0${env.SESSION_SECRET}`))
 return crypto.subtle.importKey('raw',material,'AES-GCM',false,['encrypt','decrypt'])
}

export async function openWebhookReceiver(env:Bindings,id:string,sealed:string):Promise<{url:string;secret:string}> {
 return decryptJson(await encryptionKey(env),id,JSON.parse(sealed))
}

export async function partnerWebhooks(db:D1Database,a:Actor) {
 if(a.role!=='owner')return {subscriptions:[],deliveries:[]}
 const [subscriptions,deliveries]=await db.batch([
  db.prepare(`SELECT w.id,w.label,w.site,w.endpoint_host,w.revoked_at,(${liveWebhookOwner}) AS active
   FROM l_partner_webhooks w WHERE w.owner_id=? ORDER BY w.created_at DESC,w.id`).bind(a.id),
  db.prepare(`SELECT d.subscription_id,d.event_id,d.week,d.status,d.attempts,d.next_attempt_at,d.last_attempt_at,d.last_http_status,d.last_error
   FROM l_partner_webhooks w JOIN l_partner_webhook_deliveries d ON d.subscription_id=w.id
   WHERE w.owner_id=? AND d.event_id IN (
    SELECT recent.event_id FROM l_partner_webhook_deliveries recent WHERE recent.subscription_id=w.id
    ORDER BY recent.created_at DESC,recent.event_id LIMIT 20
   ) ORDER BY d.created_at DESC,d.event_id`).bind(a.id),
 ])
 return {subscriptions:subscriptions.results as Subscription[],deliveries:deliveries.results}
}

export async function partnerWebhookCommand(env:Bindings,a:Actor,name:string,input:Record<string,unknown>) {
 need(a.role==='owner','Only the owner manages schedule webhooks',403)
 const db=env.DB,now=Date.now(),at=new Date(now).toISOString()
 const audit=(id:string)=>db.prepare(`INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at)
  SELECT ?,?,'owner',?,?,? WHERE changes()=1`).bind(crypto.randomUUID(),a.id,name,id,at)
 if(name==='partner.webhook.revoke'){
  keys(input,['id'])
  const id=text(input.id,'subscription id',80)
  const result=await db.batch([
   db.prepare(`UPDATE l_partner_webhooks SET revoked_at=?,sealed_receiver=NULL
    WHERE id=? AND owner_id=? AND revoked_at IS NULL AND EXISTS(${ownerAuthority})`).bind(now,id,a.id,a.id,a.ownerVersion),
   audit(id),
   db.prepare(`UPDATE l_partner_webhook_deliveries SET status='cancelled',next_attempt_at=NULL,claim_id=NULL
    WHERE subscription_id=? AND status IN ('pending','retrying','sending')
    AND EXISTS(SELECT 1 FROM l_partner_webhooks WHERE id=? AND owner_id=? AND revoked_at IS NOT NULL)
    AND EXISTS(${ownerAuthority})`).bind(id,id,a.id,a.id,a.ownerVersion),
   db.prepare(`SELECT id FROM l_partner_webhooks WHERE id=? AND owner_id=? AND EXISTS(${ownerAuthority})`)
    .bind(id,a.id,a.id,a.ownerVersion),
  ])
  need(result[3].results.length,'Subscription or owner authority changed; reload before retrying',409)
  return {revoked:true}
 }
 need(name==='partner.webhook.create','Unknown schedule webhook command',404)
 need(env.RER_DEMO!=='1','Schedule webhooks are unavailable in demo mode',403)
 keys(input,['label','site','url','requestId'])
 const label=text(input.label,'label',80),site=text(input.site,'cafe',80),requestId=text(input.requestId,'request id',80)
 need(/^[A-Za-z0-9-]{8,80}$/.test(requestId),'Invalid subscription creation request')
 const endpoint=webhookEndpoint(text(input.url,'webhook URL',2048),env)
 const digest=await sha(JSON.stringify([label,site,endpoint.href]))
 const id=crypto.randomUUID(),secret=encode(crypto.getRandomValues(new Uint8Array(32)))
 const sealed=JSON.stringify(await encryptJson(await encryptionKey(env),id,{url:endpoint.href,secret}))
 const result=await db.batch<{id:string;request_digest:string}>([
  db.prepare(`INSERT INTO l_partner_webhooks(id,owner_id,owner_version,label,site,endpoint_host,sealed_receiver,created_at,request_id,request_digest)
   SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(${ownerAuthority}) AND (
    EXISTS(SELECT 1 FROM l_staff WHERE site=? AND active=1 AND erased_at IS NULL) OR
    EXISTS(SELECT 1 FROM l_records WHERE kind='locations' AND json_extract(data,'$.site')=?)
   ) ON CONFLICT(owner_id,request_id) DO NOTHING`)
   .bind(id,a.id,a.ownerVersion,label,site,endpoint.host,sealed,now,requestId,digest,a.id,a.ownerVersion,site,site),
  audit(id),
  db.prepare(`SELECT id,request_digest FROM l_partner_webhooks WHERE owner_id=? AND request_id=? AND EXISTS(${ownerAuthority})`)
   .bind(a.id,requestId,a.id,a.ownerVersion),
 ])
 const saved=result[2].results[0]
 need(saved,'Choose an existing cafe with current owner access')
 need(saved.request_digest===digest,'Subscription creation request already used for different input',409)
 return {id:saved.id,...(result[0].meta.changes===1?{webhookSecret:secret}:{})}
}
