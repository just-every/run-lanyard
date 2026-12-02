import {fail, need, sha, type Actor} from '../../domain/model'
import {calendarAssignment} from '../../calendar-events'
import {load} from '../../domain/storage'
import {planDeputy, type ImportReads, type SourceLink} from './plan'
import {byteLimit, encoding, enteredDigest, parse} from './source'

type Plan = Awaited<ReturnType<typeof planDeputy>>
type Receipt = Pick<Plan, 'counts' | 'findings' | 'differences' | 'totals'> & {
  fingerprint: string; sourceDigest: string; installation: string; venueTimezone: string; state: 'preview' | 'completed'
}
const authority = "EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')"

async function reviewed(db: D1Database, owner: Actor, key: string, field: 'fingerprint' | 'source_digest') {
  const stored = await db.prepare(`SELECT receipt FROM l_deputy_imports WHERE ${field}=? AND owner_id=? AND ${authority}`)
    .bind(key, owner.id, owner.id).first<{receipt:string}>()
  return stored ? JSON.parse(stored.receipt) as Receipt : null
}

async function readFile(request: Request): Promise<string> {
  need(request.headers.get('content-type')?.split(';')[0].trim() === 'application/json', 'Send the Deputy JSON file as application/json', 415)
  need(Number(request.headers.get('content-length') ?? 0) <= byteLimit, 'Deputy import is larger than 1 MB', 413)
  need(request.body, 'Provide the Deputy JSON file')
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', {fatal:true,ignoreBOM:true})
  let bytes = 0, raw = ''
  try {
    for (;;) {
      const {value,done} = await reader.read()
      if (done) break
      bytes += value.byteLength
      need(bytes <= byteLimit, 'Deputy import is larger than 1 MB', 413)
      try { raw += decoder.decode(value, {stream:true}) } catch { need(false, 'Deputy JSON must be UTF-8') }
    }
  } finally { await reader.cancel() }
  try { return raw + decoder.decode() } catch { return fail('Deputy JSON must be UTF-8') }
}

// Each statement binds well under D1's single-value limit. All chunks publish
// together, including the exact original, source keys, receipt and audit.
function collections<T>(db: D1Database, statement: string, rows: T[], ...args: (number|string)[]) {
  const statements: D1PreparedStatement[] = []
  let values: string[] = [], size = 2
  const flush = () => {
    if (values.length) statements.push(db.prepare(statement).bind('[' + values.join(',') + ']', ...args))
    values = []
    size = 2
  }
  for (const row of rows) {
    const json = JSON.stringify(row), length = encoding.encode(json).length + 1
    if (size + length > 60_000) flush()
    values.push(json)
    size += length
  }
  flush()
  return statements
}
const column = (name: string) => "json_extract(value,'$." + name + "')"
const select = (...columns: string[]) => columns.map(column).join(',')
async function publish(db: D1Database, owner: Actor, raw: string, plan: Plan, receipt: Receipt, version: number) {
  const now = new Date().toISOString(), {fingerprint,sourceDigest,installation} = receipt
  const guard = (predicate: string, ...args: (number|string)[]) => db.prepare(`INSERT INTO l_guard(id,ok) VALUES(?,CASE WHEN (${predicate}) THEN 1 ELSE 0 END)`)
    .bind(crypto.randomUUID(), ...args)
  const staff = await Promise.all(plan.staff.map(async row => ({...row, identityHash:await sha(row.email)})))
  const statements = [
    guard(authority, owner.id),
    guard('EXISTS(SELECT 1 FROM l_meta WHERE id=1 AND version=?)',version),
    ...collections(db, `INSERT INTO l_guard(id,ok)
      SELECT ${column('id')},CASE WHEN NOT EXISTS(SELECT 1 FROM l_erasure_journal e WHERE e.identity_hash=${column('identityHash')})
      AND NOT EXISTS(SELECT 1 FROM oa_operators o WHERE lower(o.email)=${column('email')} AND (o.id!=?2 OR o.status!='active' OR o.role!='owner'))
      THEN 1 ELSE 0 END FROM json_each(?1)`, staff, owner.id),
    ...collections(db, `INSERT INTO l_staff(id,name,email,payroll_id,role,active,version,position,site,deputy_availability)
      SELECT ${select('id','name','email','payroll_id','role','active','version','position','site','deputy_availability')} FROM json_each(?)`,staff),
    ...collections(db, `INSERT INTO oa_operators(id,display_name,email,status,role,created_at)
      SELECT ${select('id','name','email','status')},'member',?2 FROM json_each(?1)`,plan.admissions,Date.parse(now)),
    ...collections(db, `INSERT INTO l_records(kind,id,revision,data)
      SELECT ${select('kind','data.id','data.revision','data')} FROM json_each(?)`,plan.records),
    ...collections(db, `INSERT INTO l_deputy_supervisor_notes(time_id,comment)
      SELECT ${select('timeId','comment')} FROM json_each(?)`,plan.supervisorNotes),
    ...collections(db, `INSERT INTO l_calendar_events(staff_id,lineage,sequence,data,updated_at)
      SELECT ${select('staffId','lineage')},0,value,?2 FROM json_each(?1)`,
      plan.records.filter(r => r.kind === 'shifts' && r.data.status === 'published')
        .map(r => calendarAssignment(r.data,r.data.site,plan.venueTimezone)),now),
    ...collections(db, `UPDATE l_deputy_sources SET payroll_conflict=1 WHERE installation=?2 AND resource='Timesheet'
      AND target_id IN (SELECT value FROM json_each(?1))`,plan.payrollConflicts,installation),
    ...collections(db, 'UPDATE l_staff SET deputy_availability=0,version=version+1 WHERE id IN (SELECT value FROM json_each(?)) AND deputy_availability=1',plan.disableDefaults),
    ...collections(db, `INSERT INTO l_payroll_claims(time_id,time_revision,batch_id,root_id,minutes)
      SELECT ${column('timeId')},1,?2,${select('timeId','minutes')} FROM json_each(?1)`,plan.claims,fingerprint),
    ...collections(db, `INSERT INTO l_deputy_sources(installation,resource,source_id,digest,target_id)
      SELECT ?2,${select('resource','source_id','digest','target_id')} FROM json_each(?1)`,plan.links,installation),
    db.prepare('INSERT INTO l_deputy_imports(fingerprint,owner_id,source_digest,receipt) VALUES(?,?,?,?)')
      .bind(fingerprint,owner.id,sourceDigest,JSON.stringify(receipt)),
    db.prepare("INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at) VALUES(?,?,'owner','import.deputy',?,?)")
      .bind(crypto.randomUUID(),owner.id,fingerprint,now),
    db.prepare('UPDATE l_meta SET version=version+1,timezone=? WHERE id=1').bind(plan.venueTimezone),
    db.prepare('DELETE FROM l_guard'),
  ]
  // Split on UTF-16 code unit boundaries without separating a surrogate pair.
  for (let offset=0, part=0; offset<raw.length; part++) {
    let end = Math.min(offset+24_000,raw.length)
    const last = raw.charCodeAt(end-1)
    if (end < raw.length && last >= 0xd800 && last <= 0xdbff) end--
    statements.push(db.prepare('INSERT INTO l_deputy_originals(fingerprint,part,content) VALUES(?,?,?)').bind(fingerprint,part,raw.slice(offset,end)))
    offset = end
  }
  try { await db.batch(statements) } catch (error) {
    const replay = await reviewed(db, owner, sourceDigest, 'source_digest')
    if (replay?.fingerprint === fingerprint) return replay
    if (error instanceof Error && /constraint|unique/i.test(error.message)) need(false,'Lanyard changed since the preview. Preview again',409)
    throw error
  }
  return receipt
}

export async function deputyImport(request: Request, db: D1Database, owner: Actor) {
  need(owner.role === 'owner' && await db.prepare('SELECT ' + authority + ' AS allowed').bind(owner.id).first('allowed'), 'Only the native installation owner can import Deputy data',403)
  const fingerprint = request.headers.get('x-lanyard-import-fingerprint')
  if (request.method === 'GET') {
    const url = new URL(request.url), id = url.searchParams.get('receipt') ?? ''
    need(/^[a-f0-9]{64}$/.test(id), 'Supply a Deputy receipt fingerprint')
    const receipt = await reviewed(db, owner, id, 'fingerprint')
    need(receipt, 'Deputy receipt was not found',404)
    if (url.searchParams.get('original') === '1') {
      const parts = await db.prepare('SELECT content FROM l_deputy_originals WHERE fingerprint=? ORDER BY part').bind(id).all<{content:string}>()
      return new Response(parts.results.map(part => part.content).join(''), {headers:{'content-type':'application/json','cache-control':'no-store','content-disposition':'attachment; filename="deputy-original.json"'}})
    }
    return Response.json(receipt,{headers:{'cache-control':'no-store'}})
  }
  const raw = await readFile(request)
  const sourceDigest = await enteredDigest(raw)
  const previous = await reviewed(db, owner, sourceDigest, 'source_digest')
  if (previous) {
    need(!fingerprint || fingerprint === previous.fingerprint, 'Review the exact Deputy file before applying',409)
    return Response.json(previous,{headers:{'cache-control':'no-store'}})
  }
  const source = parse(raw)
  const state = await load(db)
  const [operators,erased,prior,siteGrants] = await db.batch([
    db.prepare('SELECT id,email,role,status FROM oa_operators'),
    db.prepare('SELECT identity_hash FROM l_erasure_journal'),
    db.prepare('SELECT resource,source_id,digest,target_id FROM l_deputy_sources WHERE installation=?').bind(source.installation),
    db.prepare(`SELECT site FROM l_partner_keys UNION SELECT site FROM l_kiosk_devices UNION SELECT j.value AS site FROM l_agent_keys k,json_each(k.cafes_json) j`),
  ])
  const plan = await planDeputy(source,state,{
    operators:operators.results as ImportReads['operators'],
    erased:new Set((erased.results as {identity_hash:string}[]).map(row => row.identity_hash)),
    occupiedSites:(siteGrants.results as {site:string}[]).map(r => r.site),
    prior:prior.results as SourceLink[],
  })
  const wanted = await sha(JSON.stringify({sourceDigest, owner:owner.id, version:state.version, counts:plan.counts, findings:plan.findings, differences:plan.differences, staff:plan.staff, admissions:plan.admissions, records:plan.records, claims:plan.claims,payrollConflicts:plan.payrollConflicts,disableDefaults:plan.disableDefaults,venueTimezone:plan.venueTimezone}))
  need(!fingerprint || fingerprint === wanted, 'Deputy file or plan changed. Review a fresh preview before applying',409)
  const receipt: Receipt = {
    fingerprint:wanted,sourceDigest,installation:source.installation,venueTimezone:plan.venueTimezone,
    counts:plan.counts,findings:plan.findings,differences:plan.differences,totals:plan.totals,state:fingerprint?'completed':'preview',
  }
  return Response.json(fingerprint ? await publish(db,owner,raw,plan,receipt,state.version) : receipt,{headers:{'cache-control':'no-store'}})
}
