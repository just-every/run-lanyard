import {type Context,type Row} from './model'

/** Queue only subscriptions live at the moment the publication commits. */
export function queueSchedulePublication(c:Context, publication:Row, sites:Set<string>) {
 const events=Array.from(sites).filter(Boolean).map(site=>{
  const id=crypto.randomUUID()
  const payload=JSON.stringify({id,type:'schedule.published',version:1,site,week:publication.week,
   publicationId:publication.id,revision:publication.revision,publishedAt:c.now})
  return {id,site,payload}
 })
 if(!events.length)return
 const now=Date.parse(c.now)
 c.sql.push(c.db.prepare(`INSERT INTO l_partner_webhook_deliveries(subscription_id,event_id,payload,week,created_at,next_attempt_at)
  SELECT w.id,json_extract(e.value,'$.id'),json_extract(e.value,'$.payload'),?,?,?
  FROM json_each(?) e JOIN l_partner_webhooks w ON w.site=json_extract(e.value,'$.site')
  JOIN oa_operators o ON o.id=w.owner_id AND o.version=w.owner_version
  WHERE w.revoked_at IS NULL AND o.role='owner' AND o.status='active'`).bind(publication.week,now,now,JSON.stringify(events)))
}
