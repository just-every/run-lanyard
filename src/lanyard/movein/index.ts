import {
  planD1Import, createD1ImportJob, applyD1ImportBatches, undoD1Import, resumeD1Import,
  readD1ImportJob, readD1ImportOriginals, rollbackD1Import,
} from '../../modules/import-kit/src/d1/index.ts'
import type { D1ImportContext, D1Database as KitDatabase, D1Sql, D1TargetAdapter, ImportJob, ImportMapping, ImportPlan } from '../../modules/import-kit/src/d1/index.ts'
import { staffImportFormats, staffSource } from './csv'
import { whenIWorkFormat, whenIWorkSource } from './when-i-work'
import { homebaseArtifact, homebaseNamespace, homebaseRosterSource } from './homebase'
import { destination, staffTargets, nativeConflicts } from './targets'
import { ImportError, requiredText } from './errors'
import { historyCommand } from './history'
export { ImportError } from './errors'
export type ImportActor = { id: string; email: string; role: string }

// Each staff record an import action creates or removes leaves an activity event in the same atomic kit batch.
function auditedTargets(actor: ImportActor, action: string): D1TargetAdapter {
  const event = (staffId: string): D1Sql => ({ sql: 'INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at) VALUES(?,?,?,?,?,?)', params: [crypto.randomUUID(), actor.id, actor.role, action, staffId, new Date().toISOString()] })
  return { ...staffTargets, write: row => [...staffTargets.write(row), event(row.targetId)], remove: (dest, kind, id) => [...staffTargets.remove(dest, kind, id), event(id)] }
}

function importContext(db: D1Database, actor: ImportActor, action: string, { namespace, mappingVersion }: Pick<D1ImportContext, 'namespace' | 'mappingVersion'>): D1ImportContext {
  return {
    destination, namespace, mappingVersion, storage: { database: db as unknown as KitDatabase, targets: auditedTargets(actor, action) },
    batchSize: 10, maxBatches: 1, reversalPolicy: 'preserve-conflicts',
    authorization: { principalId: actor.id, predicate: () => ({
      sql: "EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')",
      params: [actor.id],
    }) },
  }
}
const mapStaff: ImportMapping['map'] = record => {
  return { effects: [{ targetKind: 'staff', targetId: record.sourceId,
    value: { ...(record.payload as Record<string, string | null>), role: 'staff', active: 0, version: 1, erased_at: null, inUse: false } }] }
}
const staffValues = (plan: ImportPlan) => plan.entries.flatMap(entry => entry.effects.map(effect => effect.value as Record<string, any>))

const homebaseFormat = { namespace: homebaseNamespace, mappingVersion: 'staff-csv-v1' }
const formats = [...staffImportFormats, whenIWorkFormat, homebaseFormat]

function ownerJobs(db: D1Database, actor: ImportActor, suffix: string, ...params: string[]) {
  const scope = formats.map(() => '(namespace=? AND mapping_version=?)').join(' OR ')
  return db.prepare(`SELECT id,state,checkpoint,total,fingerprint,error,namespace,mapping_version FROM ik_jobs
    WHERE destination=? AND principal_id=? AND (${scope}) ${suffix}`)
    .bind(destination, actor.id, ...formats.flatMap(format => [format.namespace, format.mappingVersion]), ...params)
}

export async function listImportJobs(db: D1Database, actor: ImportActor) {
  if (actor.role !== 'owner') return []
  return (await ownerJobs(db, actor, 'ORDER BY rowid DESC LIMIT 30').all()).results
}

async function importHomebase(db: D1Database, context: D1ImportContext, name: string, input: Record<string, unknown>) {
  const fileData = typeof input.fileData === 'object' && input.fileData !== null
    ? (input.fileData as { data?: unknown }).data
    : input.fileData
  const { source, columns } = homebaseRosterSource(fileData)
  const blocking = source.diagnostics.some(diagnostic => diagnostic.severity === 'error')
  const apply = name === 'import.homebase.apply'
  if (blocking) {
    if (apply) throw new ImportError('invalid_staff_row', 422, 'Fix the Homebase CSV errors and preview again')
    return { columns, diagnostics: source.diagnostics, staff: source.records.map(record => record.payload) }
  }
  const plan = await planD1Import(source, { version: homebaseFormat.mappingVersion, map: mapStaff }, context)
  if (apply && requiredText(input.fingerprint, 'fingerprint') !== plan.fingerprint) {
    throw new ImportError('review_fingerprint_mismatch', 409, 'Preview this exact Homebase CSV again before applying')
  }
  const readReplay = async () => {
    const existing = await db.prepare('SELECT id FROM ik_jobs WHERE destination=? AND namespace=? AND mapping_version=? AND principal_id=? AND fingerprint=?')
      .bind(destination, homebaseNamespace, homebaseFormat.mappingVersion, context.authorization.principalId, plan.fingerprint).first<{ id: string }>()
    return existing ? { job: await readD1ImportJob(existing.id, context) } : undefined
  }
  const replay = await readReplay()
  if (replay) return replay

  const staff = staffValues(plan)
  const conflicts = await nativeConflicts(db, staff)
  if (conflicts.length) {
    const concurrent = await readReplay()
    if (concurrent) return concurrent
    if (apply) throw new ImportError('import_conflict', 409, 'Resolve Homebase staff conflicts and preview again')
  }
  if (!apply) return { fingerprint: plan.fingerprint, staff, columns, diagnostics: plan.diagnostics, conflicts }

  let job: ImportJob | undefined
  try {
    job = await createD1ImportJob(plan, { ...context, reviewedFingerprint: plan.fingerprint })
    return { job: await applyD1ImportBatches(job.id, context) }
  } catch (error) {
    // Another submission may have created or advanced the same exact job.
    // Preserve genuine apply failures so the owner can resolve them in the journal.
    if (error instanceof Error && /IMPORT_ATOMIC_GUARD|IMPORT_FINAL_GUARD|UNIQUE constraint|IMPORT_JOB_ID_REUSED/.test(error.message)) {
      const concurrent = await readReplay()
      if (concurrent && (!job || concurrent.job.checkpoint > job.checkpoint)) return concurrent
    }
    throw error
  }
}

/** Caller authenticates the request and checks its origin; every kit batch rechecks the active owner. */
export async function importCommand(db: D1Database, actor: ImportActor, name: string, input: Record<string, unknown>): Promise<unknown> {
  if (actor.role !== 'owner') throw new ImportError('owner_required', 403)
  // Friendly 403 before parsing input; SQL predicates also fence every kit publication.
  const owner = await db.prepare("SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active'").bind(actor.id).first()
  if (!owner) throw new ImportError('owner_required', 403)
  if (name.startsWith('import.history.')) return historyCommand(db, actor, name, input)
  try {
    if (name === 'import.homebase.preview' || name === 'import.homebase.apply') {
      return await importHomebase(db, importContext(db, actor, name, homebaseFormat), name, input)
    }
    if (name === 'import.preview' || name === 'import.apply') {
      if (input.format !== undefined && input.format !== 'when-i-work') throw new ImportError('unknown_import_format', 400)
      const vendor = input.format === 'when-i-work' ? whenIWorkSource(input) : null
      const parsed = vendor ? { ...vendor, format: whenIWorkFormat } : staffSource(input.csv)
      const { format, source, unmappedColumns } = parsed
      const context = importContext(db, actor, name, format)
      const plan = await planD1Import(source, { version: format.mappingVersion, map: mapStaff }, context)
      const reviewedFingerprint = name === 'import.apply' ? requiredText(input.fingerprint, 'fingerprint') : plan.fingerprint
      if (reviewedFingerprint !== plan.fingerprint) throw new ImportError('review_fingerprint_mismatch', 409, vendor ? 'Preview this exact file again before applying' : 'Preview this exact CSV again before applying')
      if (name === 'import.apply' && vendor && plan.diagnostics.some(d => d.severity === 'error')) {
        throw new ImportError('invalid_export_rows', 422, 'Fix the rows marked as errors and preview the file again')
      }
      const staff = staffValues(plan)
      const existingJob = await ownerJobs(db, actor, 'AND fingerprint=?', plan.fingerprint).first<{ id: string }>()
      const conflicts = existingJob ? [] : await nativeConflicts(db, staff)
      if (name === 'import.preview') {
        const importJob = existingJob ? await readD1ImportJob(existingJob.id, context) : undefined
        const sourceLines = new Map(source.records.map(record => [record.sourceId, record.location?.row]))
        return {
          format: vendor ? 'when-i-work' : ('label' in format ? format.label : undefined), fingerprint: plan.fingerprint, counts: plan.counts, diagnostics: plan.diagnostics,
          staff, unmappedColumns, conflicts: conflicts.map(conflict => ({
            ...conflict, line: sourceLines.get(conflict.staffId),
            ...(vendor ? { email: staff.find(person => person.id === conflict.staffId)?.email } : {}),
          })),
          ...(vendor ? { sourceRows: vendor.sourceRows, existingJobId: importJob?.id } : {}),
          existingJob: importJob ? { id: importJob.id, state: importJob.state } : undefined,
          completedJobId: importJob?.state === 'completed' ? importJob.id : undefined,
        }
      }
      // A new job must be clear of known conflicts before it can write a first batch.
      // The kit and native writes still check for changes that occur during or after this review.
      if (conflicts.some(c => c.reason === 'erased_identity')) throw new ImportError('erased_identity', 409, 'An erased staff identity cannot be imported again')
      if (conflicts.length) throw new ImportError('existing_staff_requires_review', 409, vendor
        ? 'Resolve the listed staff conflicts and preview again'
        : 'This CSV matches existing staff. Preview it again and resolve the conflicts before applying.')
      const job = await createD1ImportJob(plan, { ...context, reviewedFingerprint })
      if (vendor && ['undoing', 'undone', 'rolling_back', 'rolled_back'].includes(job.state)) return { job }
      return { job: await applyD1ImportBatches(job.id, context) }
    }
    const jobId = requiredText(input.jobId, 'jobId')
    const row = await ownerJobs(db, actor, 'AND id=?', jobId).first<{ namespace: string; mapping_version: string }>()
    if (!row) throw new ImportError('import_job_not_found', 404)
    const context = importContext(db, actor, name, { namespace: row.namespace, mappingVersion: row.mapping_version })
    if (name === 'import.rollback') return { job: await rollbackD1Import(jobId, context) }
    if (name === 'import.undo') return { job: await undoD1Import(jobId, context) }
    if (name === 'import.resume') return { job: await resumeD1Import(jobId, context) }
    if (name === 'import.journal') {
      const job = await readD1ImportJob(jobId, context)
      const originals = await readD1ImportOriginals(jobId, context)
      const { results: batches } = await db.prepare('SELECT action,position,end_position,fence FROM ik_batches WHERE job_id=? ORDER BY rowid').bind(jobId).all()
      const roster = job.namespace === homebaseNamespace ? originals.find(original => original.name === homebaseArtifact) : undefined
      const columns = roster?.original.status === 'retained' ? homebaseRosterSource(roster.original.base64).columns : undefined
      await readD1ImportJob(jobId, context)
      return { job, originals, batches, ...(columns ? { homebaseColumns: columns } : {}) }
    }
    throw new ImportError('unknown_import_command', 400)
  } catch (error) {
    if (error instanceof ImportError) throw error
    const message = error instanceof Error ? error.message : ''
    if (message.includes('IMPORT_JOB_NOT_FOUND')) throw new ImportError('import_job_not_found', 404)
    if (/NATIVE_EDIT_CONFLICT|TARGET_REVISION_CONFLICT|SOURCE_ID_CONTENT_CONFLICT|IMPORT_ALREADY_REVERSING|IMPORT_ATOMIC_GUARD|IMPORT_FINAL_GUARD|JOB_BINDING_MISMATCH|OPERATION_KEY_CONFLICT|UNIQUE constraint|IMPORT_NOT_COMPLETED|IMPORT_NOT_COMPLETE|UNDO_REQUIRES|REVERSAL_MODE_CONFLICT/.test(message)) {
      throw new ImportError('import_conflict', 409, 'Import conflicts with current records or authority. Review the journal; later edits and dependent work are preserved.')
    }
    if (/IMPORT_D1_REQUEST_LIMIT|IMPORT_D1_TRANSPORT_LIMIT/.test(message)) throw new ImportError('import_request_limit', 409, 'Resume this import in a new request')
    throw error
  }
}
