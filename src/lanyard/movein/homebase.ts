import { Buffer } from 'node:buffer'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index.ts'
import type { Diagnostic, SourceBundle, SourceRecord } from '../../modules/import-kit/src/types.ts'
import { parse } from './csv'
import { ImportError, requiredText } from './errors'

export const homebaseNamespace = 'homebase.roster.csv.v1'
export const homebaseArtifact = 'homebase-roster.csv'
const maxBytes = 100_000
export type HomebaseColumn = { label: string; target: string | null }

export function homebaseRosterSource(value: unknown): { source: SourceBundle; columns: HomebaseColumn[] } {
  const data = requiredText(value, 'fileData')
  if (data.length > Math.ceil(maxBytes / 3) * 4) {
    throw new ImportError('csv_too_large', 413, 'Homebase CSV is limited to 100,000 UTF-8 bytes')
  }
  const bytes = Buffer.from(data, 'base64')
  if (bytes.toString('base64') !== data) throw new ImportError('invalid_csv', 422, 'Upload a Homebase roster CSV')
  if (bytes.length > maxBytes) throw new ImportError('csv_too_large', 413, 'Homebase CSV is limited to 100,000 UTF-8 bytes')
  let csv: string
  try {
    csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new ImportError('invalid_csv_encoding', 422, 'Upload a UTF-8 Homebase roster CSV')
  }
  if (csv.includes('\0')) throw new ImportError('invalid_csv', 422, 'Upload a Homebase roster CSV')
  const [header, ...body] = parse(csv)
  const headings = header?.cells.map(cell => cell.trim().toLowerCase()) ?? []
  const column = (label: string, ...aliases: string[]) => {
    const matches = headings.flatMap((heading, index) => [label, ...aliases].includes(heading) ? [index] : [])
    if (matches.length > 1) throw new ImportError('invalid_csv_headers', 422, `Homebase CSV has more than one ${label} column`)
    return matches[0] ?? -1
  }
  const first = column('first name'), last = column('last name')
  const fullName = first < 0 ? column('name', 'full name', 'employee name', 'team member name') : -1
  const emailColumn = column('email', 'email address', 'work email')
  const payrollColumn = column('payroll id')
  const employeeColumn = column('employee id', 'team member id')
  if ((first < 0 && fullName < 0) || emailColumn < 0) {
    throw new ImportError('invalid_csv_headers', 422, 'Homebase roster CSV must have a First Name or Name column and an Email column')
  }
  const mapping = new Map([
    [first, 'Staff name'], [first < 0 ? -1 : last, 'Staff name'], [fullName, 'Staff name'],
    [emailColumn, 'Email'], [payrollColumn, 'Payroll ID'], [employeeColumn, 'Source identity'],
  ])
  const columns = header.cells.map((label, index) => ({
    label: label.trim() || `Column ${index + 1} (no header)`,
    target: mapping.get(index) ?? null,
  }))
  const populated = body.filter(({ cells }) => cells.length > 1 || cells[0].trim())
  if (!populated.length || populated.length > 100) {
    throw new ImportError('invalid_staff_count', 422, 'Import between 1 and 100 Homebase roster rows')
  }

  const artifactHash = sha256(bytes)
  const records: SourceRecord[] = [], diagnostics: Diagnostic[] = []
  const identities = new Map<string, SourceRecord>()
  for (const { cells, line } of populated) {
    const location = { artifact: homebaseArtifact, row: line }
    const invalid = (message: string) => diagnostics.push({ severity: 'error', code: 'invalid_staff_row', message, location })
    if (cells.length !== headings.length) {
      invalid(`Expected ${headings.length} columns and found ${cells.length}.`)
      continue
    }
    const cell = (index: number) => cells[index]?.trim() ?? ''
    const name = fullName >= 0 ? cell(fullName) : [cell(first), cell(last)].filter(Boolean).join(' ')
    const email = cell(emailColumn).toLowerCase()
    const payroll_id = cell(payrollColumn) || null
    const employeeId = cell(employeeColumn)
    if (!name || name.length > 200) {
      invalid('Enter a name of 1–200 characters.')
      continue
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      invalid('Enter a valid email address.')
      continue
    }
    if ((payroll_id?.length ?? 0) > 100) {
      invalid('Payroll ID must be at most 100 characters.')
      continue
    }
    const id = `homebase-${sha256(employeeId ? `id:${employeeId}` : `email:${email}`)}`
    const payload = { id, name, email, payroll_id }
    const payloadHash = sha256(canonicalJson(payload))
    const keys = [`staff:${id}`, `email:${email}`]
    if (payroll_id) keys.push(`payroll:${payroll_id}`)
    const previous = keys.map(key => identities.get(key)).find(record => record !== undefined)
    if (previous) {
      const identical = previous.payloadHash === payloadHash
      diagnostics.push({
        severity: identical ? 'warning' : 'error', code: 'duplicate_staff', location,
        message: identical
          ? `Duplicate of line ${previous.location.row}. Only the first row will be imported.`
          : `Staff ID, email or payroll ID conflicts with line ${previous.location.row}.`,
      })
      continue
    }
    const record = { namespace: homebaseNamespace, kind: 'staff', sourceId: id, payload, payloadHash, artifactHash, location }
    records.push(record)
    for (const key of keys) identities.set(key, record)
  }
  const source: SourceBundle = {
    records, diagnostics,
    artifacts: [{ name: homebaseArtifact, sha256: artifactHash, size: bytes.length, original: { status: 'available', base64: data } }],
  }
  return { source, columns }
}
