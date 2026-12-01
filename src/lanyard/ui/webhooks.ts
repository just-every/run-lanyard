import {disclosure,empty,field,form,h,hidden,moment,outcome,rows,status,venue} from './shared'

const labels:Record<string,string>={pending:'Queued',sending:'Sending',retrying:'Retry scheduled',delivered:'Delivered',failed:'Failed',cancelled:'Cancelled'}

export function webhookSettings(s:any,extras:any,cafes:string[]) {
 const {subscriptions,deliveries}=s.partnerWebhooks??{subscriptions:[],deliveries:[]}
 const sites=[...new Set([...cafes,...rows(s,'locations').map(location=>location.site)])].sort()
 const secret=outcome(extras)?.webhookSecret
 const date=(value:number|null)=>moment(value===null?null:new Date(value).toISOString(),venue(s))
 const choices=`<label>Webhook cafe<select name="site" required><option value="">Choose a cafe</option>${sites.map(site=>`<option value="${h(site)}">${h(site)}</option>`).join('')}</select></label>`
 const create=form('partner.webhook.create','settings',hidden('requestId',crypto.randomUUID())+
  `<div class="fields">${field('label','Webhook label','','text','required maxlength="80"')}${choices}${field('url','Receiver URL','','url','required maxlength="2048"')}</div>`,'Subscribe webhook','','primary')
 const list=subscriptions.map((receiver:any)=>{
  const {id,label,site,endpoint_host,revoked_at,active}=receiver
  const recent=deliveries.filter((d:any)=>d.subscription_id===id)
  const deliveryList=recent.length?`<table class="list stack"><thead><tr><th>Publication</th><th>Status</th><th>Last attempt</th><th>Eligible after</th></tr></thead><tbody>${recent.map((d:any)=>{
   const state=!active&&!revoked_at&&['pending','retrying','sending'].includes(d.status)?'Inactive':labels[d.status]
   return `<tr><td>Week of ${h(d.week)}<small style="overflow-wrap:anywhere">${h(d.event_id)}</small></td><td>${status(d.status==='delivered'?'accepted':d.status,state)}${d.last_error?`<small>${h(d.last_error)}${d.last_http_status?` (HTTP ${h(d.last_http_status)})`:''}</small>`:''}</td><td>${date(d.last_attempt_at)}<small>${h(d.attempts)} ${d.attempts===1?'attempt':'attempts'}</small></td><td>${date(active&&['pending','retrying'].includes(d.status)?d.next_attempt_at:null)}</td></tr>`
  }).join('')}</tbody></table>`:empty('No deliveries yet.')
  const revoke=revoked_at?'':form('partner.webhook.revoke','settings',hidden('id',id),'Revoke webhook','','secondary small')
  return disclosure(`${label} · ${site} · ${revoked_at?'Revoked':active?'Active':'Owner access changed'}`,`<p>${h(endpoint_host)}</p>${revoke}${deliveryList}`,true)
 }).join('')
 return `<section id="schedule-webhooks"><h3>Schedule publication webhooks</h3><p>Subscribe a receiver to one cafe. Use public HTTPS on a hosted installation. For local development, use HTTP at 127.0.0.1 on a separate port. Failed deliveries retry automatically with the same event ID.</p>${secret?`<p>Copy this signing secret now. It is shown once.</p><pre class="credential" style="overflow-wrap:anywhere">${h(secret)}</pre>`:''}${sites.length?create:empty('Name a cafe in People or Settings before adding a receiver.')}${list||empty('No webhook receivers yet.')}</section>`
}
