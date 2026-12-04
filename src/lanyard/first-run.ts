import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import type { Bindings } from '../auth.server'
import { sha } from './domain/model'
import { setupRegion } from './domain/region'
import { timezone } from './domain/settings'

const staffFromSetup = 'staff.first-run'
const teamSummary = "SELECT data FROM l_records WHERE kind='first_run' AND id='company-team'"
const initialInstall = 'EXISTS (SELECT 1 FROM l_meta WHERE id=1 AND version=0)'
const initialTeam = `${initialInstall} AND NOT EXISTS (${teamSummary})`

export async function readFirstRunTeam(db: D1Database) {
  const row = await db.prepare(`SELECT (${teamSummary}) AS summary, EXISTS (
    SELECT 1 FROM l_events e JOIN l_staff p ON p.id=e.entity_id
    WHERE e.action=? AND p.active=0 AND p.erased_at IS NULL
  ) AS pending`).bind(staffFromSetup).first<{ summary: string | null; pending: number }>()
  const summary: { total: number; prepared: number } | null = row?.summary ? JSON.parse(row.summary) : null
  return { summary, pending: Boolean(row?.pending) }
}

export async function applyFirstRun(env: Bindings, content: FirstRunContent) {
  const db = env.DB
  if (!await db.prepare('SELECT 1 FROM l_meta WHERE id=1 AND version=0').first()) return
  const timeZone = env.VENUE_TIMEZONE || content.timeZone
  const zone = timeZone ? timezone(timeZone) : null
  const suppliedCurrency = typeof content.currency === 'string' ? content.currency : undefined
  const region = setupRegion({ ...env, BUSINESS_CURRENCY: env.BUSINESS_CURRENCY || suppliedCurrency })
  const country = region.refused.length ? null : region.country ?? null
  const currency = region.refused.length ? null : region.currency ?? null
  const ownerEmail = env.OWNER_EMAIL?.trim().toLowerCase() ?? ''
  const supplied = Array.isArray(content.people) ? content.people : []
  const people = new Map<string, string>()
  // People in setup are candidates. Native activation and invitations grant access.
  for (const person of supplied) {
    const email = typeof person?.email === 'string' ? person.email.trim().toLowerCase() : ''
    const name = typeof person?.name === 'string' ? person.name.trim() : ''
    if (email && email !== ownerEmail && name && !people.has(email)) people.set(email, name)
  }
  const candidates = await Promise.all([...people].map(async ([email, name]) => ({
    id: crypto.randomUUID(), event: crypto.randomUUID(), email, name, identity: await sha(email),
  })))
  const at = new Date().toISOString()
  const settingsEvent = crypto.randomUUID()
  const statements = [
    db.prepare(`UPDATE l_meta SET timezone=COALESCE(?1,timezone),
      currency=CASE WHEN region_set=0 THEN COALESCE(?2,currency) ELSE currency END,
      country=CASE WHEN region_set=0 THEN COALESCE(?3,country) ELSE country END
      WHERE id=1 AND ${initialTeam} AND (timezone<>COALESCE(?1,timezone) OR
        (region_set=0 AND (currency<>COALESCE(?2,currency) OR country<>COALESCE(?3,country))))`)
      .bind(zone, currency, country),
    db.prepare(`INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at)
      SELECT ?, 'installer', 'installer', 'settings.first-run', 'settings', ? WHERE changes() > 0`)
      .bind(settingsEvent, at),
  ]
  if (supplied.length) {
    const input = JSON.stringify(candidates)
    statements.push(
      db.prepare(`INSERT INTO l_staff(id,name,email,role,active,version)
      SELECT candidates.id,candidates.name,candidates.email,'staff',0,1 FROM (
        SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.name') AS name,
          json_extract(value,'$.email') AS email, json_extract(value,'$.identity') AS identity
        FROM json_each(?)
      ) AS candidates
      WHERE ${initialTeam}
        AND NOT EXISTS (SELECT 1 FROM oa_operators WHERE role='owner' AND oa_operators.email=candidates.email COLLATE NOCASE)
        AND NOT EXISTS (SELECT 1 FROM l_erasure_journal WHERE identity_hash=candidates.identity)
      ON CONFLICT(email) DO NOTHING`).bind(input),
      db.prepare(`INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at)
        SELECT json_extract(candidate.value,'$.event'), 'installer', 'installer', ?, staff.id, ?
        FROM json_each(?) AS candidate JOIN l_staff AS staff ON staff.id=json_extract(candidate.value,'$.id')`)
        .bind(staffFromSetup, at, input),
      db.prepare(`INSERT INTO l_records(kind,id,revision,data)
        SELECT 'first_run','company-team',1,json_object('total',?,'prepared',(
          SELECT count(*) FROM json_each(?) AS candidate
          JOIN l_staff AS staff ON staff.id=json_extract(candidate.value,'$.id')
        )) WHERE ${initialTeam}`).bind(supplied.length, input),
    )
  }
  statements.push(db.prepare(`UPDATE l_meta SET version=version+1 WHERE id=1 AND version=0
    AND (EXISTS (${teamSummary}) OR EXISTS (SELECT 1 FROM l_events WHERE id=?))`).bind(settingsEvent))
  await db.batch(statements)
}
