import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index.ts'
import { localDate } from '../domain/settings'
import { historySource, type HistorySourceRow } from './history-csv'
import { ImportError, requiredText } from './errors'
import type { ImportActor } from './index'

type StaffMatch = { id: string; name: string; payroll_id: string | null; version: number }
type RetainedRow = { source_id: string; staff_id: string; staff_name: string; payroll_id: string; work_date: string; minutes: number; batch_id: string }
type ReviewedRow = HistorySourceRow & {
  status: 'new' | 'existing' | 'unmatched' | 'conflict'
  match?: { id: string; name: string; method: 'payroll ID' | 'manual' | 'retained' }
  reason?: string
  batchId?: string
}
export type HistoryReview = { rows: ReviewedRow[]; totals: { source: Count; new: Count; existing: Count; unmatched: Count; conflict: Count } }
type Count = { rows: number; minutes: number }
type ReceiptRow = { id: string; source: string; actorId: string; importedAt: string; review: string; csv: string }
export type HistoryReceipt = Omit<ReceiptRow, 'review'> & HistoryReview
export type HistoryPreview = HistoryReview & { fingerprint: string; source: string; csvBase64: string; matches: Record<string, string> }
type Source = ReturnType<typeof historySource>
const receiptColumns = 'id,source,actor_id AS actorId,imported_at AS importedAt,review'
const activeOwner = "EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')"

function receipt({ review, ...batch }: ReceiptRow): HistoryReceipt {
  return { ...batch, ...(JSON.parse(review) as HistoryReview) }
}

function sameRow(row: HistorySourceRow, prior: RetainedRow) {
  return row.payrollId === prior.payroll_id && row.workDate === prior.work_date && row.minutes === prior.minutes
}

async function reviewHistory(db: D1Database, source: Source, now: string) {
  const [people, history, settings] = await db.batch([
    db.prepare('SELECT id,name,payroll_id,version FROM l_staff WHERE erased_at IS NULL'),
    db.prepare('SELECT source_id,staff_id,staff_name,payroll_id,work_date,minutes,batch_id FROM l_timesheet_history WHERE source_key=? AND source_id IN (SELECT value FROM json_each(?))')
      .bind(source.sourceKey, JSON.stringify(source.rows.map(row => row.sourceId))),
    db.prepare('SELECT version,timezone FROM l_meta WHERE id=1'),
  ])
  const { version, timezone } = settings.results[0] as { version: number; timezone: string }
  const today = localDate(now, timezone)
  const staff = people.results as StaffMatch[]
  const byId = new Map(staff.map(person => [person.id, person]))
  const byPayroll = new Map(staff.filter(person => person.payroll_id).map(person => [person.payroll_id, person]))
  const retained = new Map((history.results as RetainedRow[]).map(row => [row.source_id, row]))
  const rows = source.rows.map((row): ReviewedRow => {
    const manualId = source.matches.get(row.sourceId)
    const prior = retained.get(row.sourceId)
    if (prior) {
      const match = { id: prior.staff_id, name: prior.staff_name, method: 'retained' as const }
      const batchId = prior.batch_id
      if (!sameRow(row, prior) || (manualId && manualId !== prior.staff_id)) {
        return { ...row, status: 'conflict', match, batchId, reason: 'This source timesheet ID already has different retained details.' }
      }
      return { ...row, status: 'existing', match, batchId }
    }
    if (row.workDate >= today) return { ...row, status: 'conflict', reason: 'Work date must be before today in the venue time zone.' }
    const automatic = byPayroll.get(row.payrollId)
    if (automatic && manualId && manualId !== automatic.id) {
      return { ...row, status: 'conflict', reason: 'This payroll ID now matches a different person. Clear the manual choice and preview again.' }
    }
    const person = automatic ?? (manualId ? byId.get(manualId) : undefined)
    if (!person) return { ...row, status: 'unmatched' }
    return { ...row, status: 'new', match: { id: person.id, name: person.name, method: automatic ? 'payroll ID' : 'manual' } }
  })
  const totals: HistoryReview['totals'] = {
    source: { rows: rows.length, minutes: 0 },
    new: { rows: 0, minutes: 0 }, existing: { rows: 0, minutes: 0 },
    unmatched: { rows: 0, minutes: 0 }, conflict: { rows: 0, minutes: 0 },
  }
  const inserts = []
  for (const row of rows) {
    totals.source.minutes += row.minutes
    totals[row.status].rows++
    totals[row.status].minutes += row.minutes
    if (row.status === 'new' && row.match) inserts.push({ ...row, staffVersion: byId.get(row.match.id)!.version })
  }
  const review = { rows, totals }
  const fingerprint = sha256(canonicalJson({ requestHash: source.requestHash, review, inserts, timezone }))
  return { review, inserts, fingerprint, version, timezone }
}

async function applied(db: D1Database, actor: ImportActor, id: string, requestHash: string) {
  const row = await db.prepare(`SELECT ${receiptColumns},csv FROM l_timesheet_imports WHERE id=? AND request_hash=? AND ${activeOwner}`)
    .bind(id, requestHash, actor.id).first<ReceiptRow>()
  return row ? { historyReceipt: receipt(row) } : null
}

/** The owner can inspect retained originals and rows even after a staff payroll ID changes. */
export async function historyCommand(db: D1Database, actor: ImportActor, name: string, input: Record<string, unknown>) {
  if (name === 'import.history.list') {
    const before = input.before == null ? '' : requiredText(input.before, 'before')
    const { results } = await db.prepare(`SELECT id,source,imported_at AS importedAt,json_extract(review,'$.totals.new') AS added
      FROM l_timesheet_imports WHERE ${activeOwner}
      AND (?='' OR (imported_at,rowid)<(SELECT imported_at,rowid FROM l_timesheet_imports WHERE id=?))
      ORDER BY imported_at DESC,rowid DESC LIMIT 31`).bind(actor.id, before, before).all<{ id: string; source: string; importedAt: string; added: string }>()
    const historyImports = results.slice(0, 30).map(({ added, ...batch }) => ({ ...batch, added: JSON.parse(added) as Count }))
    return { historyImports, historyBefore: results.length > 30 ? historyImports[29].id : undefined, historyCursor: before }
  }
  if (name === 'import.history.read') {
    const id = requiredText(input.batchId, 'batchId')
    const row = await db.prepare(`SELECT ${receiptColumns},csv FROM l_timesheet_imports WHERE id=? AND ${activeOwner}`).bind(id, actor.id).first<ReceiptRow>()
    if (!row) throw new ImportError('history_not_found', 404, 'Historical import was not found')
    return { historyReceipt: receipt(row) }
  }
  if (name !== 'import.history.preview' && name !== 'import.history.apply') throw new ImportError('unknown_import_command', 400)
  if (name === 'import.history.apply' && input.reconciled !== 'yes' && input.reconciled !== true) {
    throw new ImportError('history_reconciliation_required', 422, 'Confirm that you reconciled the totals against the source before importing.')
  }
  const source = historySource(input)
  const reviewedId = name === 'import.history.apply' ? requiredText(input.fingerprint, 'fingerprint') : null
  if (reviewedId) {
    const replay = await applied(db, actor, reviewedId, source.requestHash)
    if (replay) return replay
  }
  const now = new Date().toISOString()
  const { review, inserts, fingerprint, version, timezone } = await reviewHistory(db, source, now)
  if (!reviewedId) return { historyPreview: { ...review, fingerprint, source: source.source, csvBase64: source.csvBase64, matches: Object.fromEntries(source.matches) } }
  if (reviewedId !== fingerprint) {
    // The same application may have committed between the replay read and the preview read.
    const replay = await applied(db, actor, reviewedId, source.requestHash)
    if (replay) return replay
    throw new ImportError('review_fingerprint_mismatch', 409, 'Preview the current file and matches again before importing')
  }
  if (review.totals.unmatched.rows || review.totals.conflict.rows) {
    throw new ImportError('history_unresolved', 409, 'Resolve every unmatched or conflicting row and preview again')
  }

  // Staff changes and both kinds of import advance l_meta. Fence the snapshot
  // that produced the matches through the transaction that stores the history.
  const guard = crypto.randomUUID()
  const pending = JSON.stringify(inserts)
  try {
    await db.batch([
      db.prepare(`INSERT INTO l_guard(id,ok) SELECT ?,CASE WHEN ${activeOwner}
        AND EXISTS(SELECT 1 FROM l_meta WHERE id=1 AND version=? AND timezone=?)
        THEN 1 ELSE 0 END`).bind(guard, actor.id, version, timezone),
      db.prepare('INSERT INTO l_timesheet_imports(id,source,request_hash,csv,actor_id,imported_at,review) VALUES(?,?,?,?,?,?,?)')
        .bind(fingerprint, source.source, source.requestHash, source.csv, actor.id, now, JSON.stringify(review)),
      db.prepare(`INSERT INTO l_timesheet_history(source_key,source_id,batch_id,staff_id,staff_name,payroll_id,work_date,minutes)
        SELECT ?,json_extract(value,'$.sourceId'),?,json_extract(value,'$.match.id'),json_extract(value,'$.match.name'),
          json_extract(value,'$.payrollId'),json_extract(value,'$.workDate'),json_extract(value,'$.minutes') FROM json_each(?)`)
        .bind(source.sourceKey, fingerprint, pending),
      db.prepare("INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at) VALUES(?,?,'owner','import.history.apply',?,?)")
        .bind(crypto.randomUUID(), actor.id, fingerprint, now),
      db.prepare('UPDATE l_meta SET version=version+1 WHERE id=1'),
      db.prepare('DELETE FROM l_guard WHERE id=?').bind(guard),
    ])
  } catch (error) {
    const replay = await applied(db, actor, reviewedId, source.requestHash)
    if (replay) return replay
    if (error instanceof Error && /constraint/i.test(error.message)) {
      throw new ImportError('history_changed', 409, 'Staff or imported history changed. Preview again before importing.')
    }
    throw error
  }
  return { historyReceipt: { id: fingerprint, source: source.source, csv: source.csv, actorId: actor.id, importedAt: now, ...review } }
}
