import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import type { Bindings } from '../auth.server'
import { sha } from './domain/model'
import { country, currency } from './domain/region'
import { timezone } from './domain/settings'

export const staffFromSetup = 'staff.first-run'

export async function applyFirstRun(env: Bindings, content: FirstRunContent) {
  const db = env.DB
  const zone = timezone(env.VENUE_TIMEZONE || content.timeZone)
  const code = currency(env.BUSINESS_CURRENCY || content.currency)
  const region = env.BUSINESS_COUNTRY ? country(env.BUSINESS_COUNTRY) : null
  const ownerEmail = env.OWNER_EMAIL?.trim().toLowerCase() ?? ''
  const people = new Map<string, string>()
  // People in setup are candidates. Native activation and invitations grant access.
  if (Array.isArray(content.people)) {
    for (const person of content.people) {
      const email = typeof person?.email === 'string' ? person.email.trim().toLowerCase() : ''
      const name = typeof person?.name === 'string' ? person.name.trim() : ''
      if (email && email !== ownerEmail && name && !people.has(email)) people.set(email, name)
    }
  }
  const candidates = await Promise.all([...people].map(async ([email, name]) => ({
    id: crypto.randomUUID(), event: crypto.randomUUID(), email, name, identity: await sha(email),
  })))
  const at = new Date().toISOString()
  const statements = [
    db.prepare(`UPDATE l_meta SET timezone=CASE WHEN version=0 THEN ? ELSE timezone END,
      currency=CASE WHEN region_set=0 THEN ? ELSE currency END,
      country=CASE WHEN region_set=0 THEN COALESCE(?,country) ELSE country END
      WHERE id=1 AND ((version=0 AND timezone<>?) OR
        (region_set=0 AND (currency<>? OR country<>COALESCE(?,country))))`)
      .bind(zone, code, region, zone, code, region),
    db.prepare(`INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at)
      SELECT ?, 'installer', 'installer', 'settings.first-run', 'settings', ? WHERE changes() > 0`)
      .bind(crypto.randomUUID(), at),
  ]
  if (candidates.length) {
    const input = JSON.stringify(candidates)
    statements.push(
      db.prepare(`WITH candidates AS (
        SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.name') AS name,
          json_extract(value,'$.email') AS email, json_extract(value,'$.identity') AS identity
        FROM json_each(?)
      )
      INSERT INTO l_staff(id,name,email,role,active,version)
      SELECT id,name,email,'staff',0,1 FROM candidates
      WHERE NOT EXISTS (SELECT 1 FROM oa_operators WHERE role='owner' AND oa_operators.email=candidates.email COLLATE NOCASE)
        AND NOT EXISTS (SELECT 1 FROM l_erasure_journal WHERE identity_hash=candidates.identity)
      ON CONFLICT(email) DO NOTHING`).bind(input),
      db.prepare(`INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at)
        SELECT json_extract(candidate.value,'$.event'), 'installer', 'installer', ?, staff.id, ?
        FROM json_each(?) AS candidate JOIN l_staff AS staff ON staff.id=json_extract(candidate.value,'$.id')`)
        .bind(staffFromSetup, at, input),
    )
  }
  await db.batch(statements)
}
