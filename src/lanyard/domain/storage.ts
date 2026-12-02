import {partnerReplay} from './partner-roster'
import {currentPartner,partnerGrant} from '../partner-scope'
import {calendarStatements} from '../calendar-events'
// Adapted from saved siblings glove-storage.ts: a false CHECK guard rolls back
// the complete D1 batch, including source claims, audit and idempotent outcome.
import {type Actor,type State,type Context,type Staff,kinds,need,fail,sha} from './model'
import {comparisonGrant} from '../comparison-scope'
import {useCurrency} from '../money'
export async function actor(db:D1Database,session:{userId:string;email:string;isOwner:boolean}):Promise<Actor> {
 const email=session.email.trim().toLowerCase();need(session.userId&&email,'Sign in required',403)
 const [erased,found]=await Promise.all([db.prepare('SELECT 1 FROM l_erasure_journal WHERE identity_hash=?').bind(await sha(email)).first(),db.prepare('SELECT * FROM l_staff WHERE email=? COLLATE NOCASE AND active=1 AND erased_at IS NULL').bind(email).first<Staff>()])
 const person=erased?null:found
 need(session.isOwner||person,'Staff access has been revoked or is not granted',403)
 return {id:session.userId,email,role:session.isOwner?'owner':person!.role,staffId:person?.id,isOwner:session.isOwner}
}
export async function live(db:D1Database,a:Actor):Promise<Actor> {
 if(a.role==='agent') { if(a.partner)await currentPartner(db,a);need(a.isOwner===true&&a.id,'Agent must be bound to an owner by the authenticated wrapper',403);return {...a,staffId:undefined} }
 return actor(db,{userId:a.id,email:a.email,isOwner:a.isOwner===true||a.role==='owner'})
}
export async function load(db:D1Database):Promise<State> {
 const r=await db.batch<any>([db.prepare('SELECT version,timezone,country,currency FROM l_meta WHERE id=1'),db.prepare('SELECT * FROM l_staff ORDER BY name,id'),db.prepare("SELECT kind,data FROM l_records WHERE kind<>'auditpayloads' ORDER BY id"),db.prepare('SELECT * FROM l_payroll_claims'),db.prepare("SELECT target_id FROM l_deputy_sources WHERE resource='Timesheet' AND payroll_conflict=1")])
 const meta=r[0].results[0],s={version:meta.version,timezone:meta.timezone,country:meta.country,currency:meta.currency,staff:r[1].results,claims:r[3].results,deputyPayrollConflicts:r[4].results.map((row:{target_id:string})=>row.target_id)} as State
 useCurrency(s.currency)
 for(const k of kinds)s[k]=[]
 for(const row of r[2].results)if((kinds as readonly string[]).includes(row.kind))s[row.kind as typeof kinds[number]].push(JSON.parse(row.data))
 return s
}
export async function saved(db:D1Database,id:string,a:Actor,digest:string) {
 const old=await db.prepare('SELECT actor_id,digest,result FROM l_commands WHERE id=?').bind(id).first<any>()
 if(!old)return null
 need(old.actor_id===a.id&&old.digest===digest,'Command identity already used by another actor or body',409);return JSON.parse(old.result)
}
export async function commit(c:Context,before:State,name:string,commandId:string,digest:string,result:unknown) {
 const q:D1PreparedStatement[]=[], guard=(sql:string,...values:any[])=>q.push(c.db.prepare(`INSERT INTO l_guard(id,ok) VALUES(?,CASE WHEN (${sql}) THEN 1 ELSE 0 END)`).bind(crypto.randomUUID(),...values))
 guard('EXISTS(SELECT 1 FROM l_meta WHERE id=1 AND version=? AND timezone=? AND country=? AND currency=?)',before.version,before.timezone,before.country,before.currency)
 // Fence imports and live grants too: imports may not advance l_meta.
 guard('(SELECT COUNT(*) FROM l_staff)=?',before.staff.length)
 for(const s of before.staff)guard('EXISTS(SELECT 1 FROM l_staff WHERE id=? AND version=? AND active=? AND role=? AND email=? AND name=? AND payroll_id IS ? AND erased_at IS ? AND position IS ? AND rate_cents IS ? AND site IS ?)',s.id,s.version,s.active,s.role,s.email,s.name,s.payroll_id,s.erased_at,s.position,s.rate_cents,s.site)
 if(c.a.role==='staff'||c.a.role==='manager')guard('EXISTS(SELECT 1 FROM l_staff WHERE id=? AND email=? COLLATE NOCASE AND active=1 AND erased_at IS NULL AND role=?)',c.a.staffId,c.a.email,c.a.nativeRole??c.a.role)
 if(c.a.role==='owner'||c.a.role==='agent')guard("EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')",c.a.id)
 else guard("EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active')",c.a.id)
 // Recheck the scoped key in the transaction that persists the proposal and its audit.
 if(c.a.role==='agent'&&c.a.agentKeyId)guard("EXISTS(SELECT 1 FROM l_agent_keys k JOIN oa_operators o ON o.id=k.owner_id WHERE k.id=? AND k.owner_id=? AND k.revoked_at IS NULL AND k.expires_at>? AND o.version=k.owner_version AND o.status='active' AND o.role='owner')",c.a.agentKeyId,c.a.id,Date.now())
 if(c.a.role==='agent'&&name==='learn.propose')guard(`EXISTS(${comparisonGrant})`,c.a.agentKeyId,c.a.id,Date.now(),c.s.learnproposals.find(r=>r.id===c.entity)?.site)
 if(c.a.partner)guard(`EXISTS(${partnerGrant})`,c.a.partner.keyId,c.a.id,c.a.partner.site,c.a.partner.version,Date.now())
 if(c.kiosk)guard(`EXISTS(SELECT 1 FROM l_kiosk_sessions k JOIN l_kiosk_devices d ON d.id=k.device_id JOIN l_kiosk_pins p ON p.staff_id=k.staff_id WHERE k.token_hash=? AND d.id=? AND k.revoked_at IS NULL AND k.expires_at>? AND d.revoked_at IS NULL AND d.locked=0 AND p.version=k.pin_version)`,c.kiosk.sessionHash,c.kiosk.deviceId,Date.now())
 for(const k of kinds) { const old=new Map(before[k].map(r=>[r.id,JSON.stringify(r)]));for(const r of c.s[k])if(old.get(r.id)!==JSON.stringify(r))q.push(c.db.prepare('INSERT INTO l_records(kind,id,revision,data) VALUES(?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision,data=excluded.data').bind(k,r.id,r.revision,JSON.stringify(r))) }
 q.push(...calendarStatements(c,before),...c.sql)
 q.push(c.db.prepare('INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at,agent_id,agent_name,sponsor_name,operation_id,approvers) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),c.storedActor??c.a.id,c.a.nativeRole??c.a.role,name,c.entity,c.now,c.a.delegation?.agentId??null,c.a.delegation?.agentName??null,c.a.delegation?.sponsorName??null,c.a.delegation?.operationId??null,JSON.stringify(c.a.delegation?.approvers??[])))
 q.push(c.db.prepare('UPDATE l_meta SET version=version+1,timezone=?,country=?,currency=?,region_set=CASE WHEN ? THEN 1 ELSE region_set END WHERE id=1').bind(c.s.timezone,c.s.country,c.s.currency,c.s.regionSet?1:0))
 const response={ok:true,result,version:before.version+1}
 q.push(c.db.prepare('INSERT INTO l_commands(id,actor_id,digest,result,created_at) VALUES(?,?,?,?,?)').bind(commandId,c.storedActor??c.a.id,c.storedDigest??digest,JSON.stringify(name==='privacy.export'?{ok:true,result:{exported:true}}:response),c.now))
 q.push(c.db.prepare('DELETE FROM l_guard'))
 try { await c.db.batch(q) } catch(e) { const replay=await saved(c.db,commandId,{...c.a,id:c.storedActor??c.a.id},digest);if(replay){if(c.a.partner){partnerReplay(await load(c.db),c.a,replay);await currentPartner(c.db,c.a)}return replay}const message=e instanceof Error?e.message:String(e);if(/constraint|CHECK|UNIQUE/i.test(message))fail('State changed or identity conflicts; reload before retrying',409);throw e }
 return response
}
