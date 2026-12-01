import { Buffer } from 'node:buffer'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index.ts'
import type { Diagnostic, SourceBundle, SourceRecord } from '../../modules/import-kit/src/types.ts'
import { parse } from './csv'
import { ImportError, requiredText } from './errors'
import { workbookRows, type WorkbookRow } from './when-i-work-workbook'

export const whenIWorkFormat = {
  namespace: 'lanyard.staff.when-i-work.v1',
  mappingVersion: 'when-i-work-users-v1',
}
const maxBytes = 100_000
const fields = {
  first: ['first name', 'first'],
  last: ['last name', 'last'],
  email: ['email address', 'email', 'e-mail address', 'e-mail'],
  payroll: ['employee id', 'employee code'],
}

export function whenIWorkSource(input: Record<string, unknown>) {
  const file = input.exportFile as { data?: unknown } | string | undefined
  const encoded = typeof file === 'string' ? file : file?.data
  const bytes = encoded === undefined ? Buffer.from(requiredText(input.csv, 'csv'), 'utf8') : decodeExport(encoded)
  if (bytes.length > maxBytes) throw new ImportError('csv_too_large', 413, 'When I Work uploads are limited to 100,000 bytes')
  const workbook = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4
  const artifact = `when-i-work-users.${workbook ? 'xlsx' : 'csv'}`
  const [header, ...body]: WorkbookRow[] = workbook ? workbookRows(bytes) : csvRows(bytes)
  const headings = header?.cells.map(cell => cell.trim().toLowerCase().replace(/[_\s]+/g, ' ')) ?? []
  const column = (names: string[]) => {
    const matches = headings.flatMap((heading, index) => names.includes(heading) ? [index] : [])
    if (matches.length !== 1) throw new ImportError('invalid_csv_headers', 422, `Expected one When I Work column for ${names[0]}`)
    return matches[0]
  }
  const first = column(fields.first), last = column(fields.last), emailColumn = column(fields.email), payrollColumn = column(fields.payroll)
  const mapped = new Set([first, last, emailColumn, payrollColumn])
  const unmappedColumns = headings.flatMap((_, index) => mapped.has(index) ? [] : [{
    column: index + 1, name: header.cells[index].trim() || 'Unnamed column',
  }])
  const rows = body.filter(row => row.cells.some(value => value.trim()))
  if (!rows.length || rows.length > 100) throw new ImportError('invalid_staff_count', 422, 'Import between 1 and 100 staff rows')

  const artifactHash = sha256(bytes)
  const records: SourceRecord[] = [], diagnostics: Diagnostic[] = []
  const emails = new Map<string, { line: number; name: string; payroll: string | null }>()
  const payrollIds = new Map<string, number>()
  for (const { cells, line, numericIds } of rows) {
    const report = (severity: Diagnostic['severity'], code: string, message: string) =>
      diagnostics.push({ severity, code, message: `Line ${line}: ${message}`, location: { artifact, row: line } })
    if (cells.length !== headings.length) {
      report('error', 'invalid_csv_row', `expected ${headings.length} columns, found ${cells.length}`)
      continue
    }
    const firstName = cells[first].trim(), lastName = cells[last].trim()
    const name = `${firstName} ${lastName}`, email = cells[emailColumn].trim().toLowerCase()
    const formattedId = numericIds?.get(payrollColumn)
    const payroll = (formattedId ?? cells[payrollColumn]).trim() || null
    if (!firstName || !lastName || name.length > 160) {
      report('error', 'invalid_name', 'provide a first and last name of up to 160 characters combined')
      continue
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      report('error', 'invalid_email', 'Lanyard requires an email address for each imported staff member')
      continue
    }
    if (formattedId === null) {
      report('error', 'invalid_employee_id', 'save this Employee ID as text to preserve the exact identifier')
      continue
    }
    if (payroll && payroll.length > 100) {
      report('error', 'invalid_employee_id', 'employee ID exceeds 100 characters')
      continue
    }
    const earlier = emails.get(email)
    if (earlier) {
      if (earlier.name === name && earlier.payroll === payroll) {
        report('warning', 'duplicate_row', `same staff details as line ${earlier.line}; this row will be skipped`)
      } else {
        report('error', 'duplicate_email', `email address is already used on line ${earlier.line}`)
      }
      continue
    }
    if (payroll && payrollIds.has(payroll)) {
      report('error', 'duplicate_employee_id', `employee ID is already used on line ${payrollIds.get(payroll)}`)
      continue
    }
    emails.set(email, { line, name, payroll })
    if (payroll) payrollIds.set(payroll, line)
    // The optional, editable payroll ID is not the source identity. Email is required and unique.
    const id = `wiw-${sha256(email)}`
    const payload = { id, name, email, payroll_id: payroll }
    records.push({ namespace: whenIWorkFormat.namespace, kind: 'staff', sourceId: id, payload,
      payloadHash: sha256(canonicalJson(payload)), artifactHash, location: { artifact, row: line } })
  }
  const source: SourceBundle = { records, diagnostics, artifacts: [{ name: artifact, sha256: artifactHash, size: bytes.length,
    original: { status: 'available', base64: bytes.toString('base64') } }] }
  return { source, sourceRows: rows.length, unmappedColumns }
}

function decodeExport(value: unknown): Buffer {
  if (typeof value === 'string' && value.length > Math.ceil(maxBytes / 3) * 4) {
    throw new ImportError('csv_too_large', 413, 'When I Work uploads are limited to 100,000 bytes')
  }
  if (typeof value !== 'string' || !value.length || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new ImportError('invalid_export_file', 422, 'Choose a When I Work Users CSV or XLSX file')
  }
  return Buffer.from(value, 'base64')
}

function csvRows(bytes: Buffer) {
  let csv: string
  try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new ImportError('invalid_csv', 422, 'Choose a When I Work Users XLSX or UTF-8 CSV') }
  if (csv.includes('\0')) throw new ImportError('invalid_csv', 422, 'Choose a When I Work Users XLSX or UTF-8 CSV')
  return parse(csv)
}
