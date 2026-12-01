import { Buffer } from 'node:buffer'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index.ts'
import { parse } from './csv'
import { ImportError, requiredText } from './errors'

const columns = ['timesheet_id', 'payroll_id', 'work_date', 'worked_minutes']
export const historyHeaders = columns.join(',')
const maxBytes = 60_000
const sourceIdPattern = /^[a-zA-Z0-9_-]{1,100}$/

export type HistorySourceRow = { line: number; sourceId: string; payrollId: string; workDate: string; minutes: number }

function csvBytes(input: Record<string, unknown>) {
  // The native multipart handler normalizes the local upload to a base64
  // attachment. The review form keeps those exact bytes, including CRLF and BOM.
  const upload = input.csv && typeof input.csv === 'object' ? (input.csv as { data?: unknown }).data : undefined
  if (input.csvBase64 !== undefined || upload !== undefined) {
    const encoded = requiredText(input.csvBase64 ?? upload, 'csv')
    if (encoded.length > maxBytes * 4 / 3) throw new ImportError('csv_too_large', 413, 'Timesheet CSV is limited to 60,000 UTF-8 bytes')
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.toString('base64') !== encoded) throw new ImportError('invalid_csv', 422, 'Upload a UTF-8 CSV file')
    return bytes
  }
  return Buffer.from(requiredText(input.csv, 'csv'), 'utf8')
}

export function historySource(input: Record<string, unknown>) {
  const source = requiredText(input.source, 'source').trim().normalize('NFC')
  if (source.length > 80 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(source)) {
    throw new ImportError('invalid_source', 422, 'Use a source label of up to 80 characters on one line')
  }
  const bytes = csvBytes(input)
  if (bytes.length > maxBytes) throw new ImportError('csv_too_large', 413, 'Timesheet CSV is limited to 60,000 UTF-8 bytes')
  let csv: string
  try {
    csv = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new ImportError('invalid_csv', 422, 'Upload a UTF-8 CSV file')
  }
  if (csv.includes('\0')) throw new ImportError('invalid_csv', 422, 'Upload a UTF-8 CSV file')
  const [header, ...body] = parse(csv.replace(/^\uFEFF/, ''))
  if (!header || header.cells.length !== columns.length || header.cells.some((v, i) => v !== columns[i])) {
    const unsupported = (header?.cells ?? []).filter(cell => !columns.includes(cell))
    const names = unsupported.slice(0, 8).map(cell => JSON.stringify(cell.slice(0, 60))).join(', ')
    const details = names ? ` Unsupported columns (${unsupported.length}): ${names}. No rows were imported.` : ''
    throw new ImportError('invalid_csv_headers', 422, `Use these exact headers: ${historyHeaders}.${details}`)
  }
  if (!body.length || body.length > 100) throw new ImportError('invalid_history_count', 422, 'Import between 1 and 100 timesheet rows')
  const ids = new Set<string>()
  const rows: HistorySourceRow[] = body.map(({ cells, line }) => {
    if (cells.length !== columns.length) throw new ImportError('invalid_csv_row', 422, `Line ${line} must have four cells`)
    const [sourceId, payrollId, workDate, rawMinutes] = cells.map(cell => cell.trim())
    const date = new Date(workDate + 'T00:00:00Z')
    const minutes = Number(rawMinutes)
    if (!sourceIdPattern.test(sourceId) || payrollId.length > 100 || /\p{Cc}/u.test(payrollId) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(workDate) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== workDate ||
        !/^\d{1,4}$/.test(rawMinutes) || minutes < 1 || minutes > 1440) {
      throw new ImportError('invalid_history_row', 422, `Invalid timesheet ID, payroll ID, work date or worked minutes at line ${line}`)
    }
    if (ids.has(sourceId)) throw new ImportError('duplicate_history_row', 422, `Duplicate timesheet ID at line ${line}`)
    ids.add(sourceId)
    return { line, sourceId, payrollId, workDate, minutes }
  })
  const matches = new Map<string, string>()
  for (const [key, value] of Object.entries(input)) {
    if (!key.startsWith('match.') || value === '') continue
    const id = key.slice(6)
    if (!ids.has(id) || typeof value !== 'string' || !sourceIdPattern.test(value)) {
      throw new ImportError('invalid_history_match', 422, 'Choose a person for a timesheet in this file')
    }
    matches.set(id, value)
  }
  const sourceKey = source.toLowerCase()
  const requestHash = sha256(canonicalJson({ source, csvHash: sha256(bytes), matches: Object.fromEntries(matches) }))
  return { source, sourceKey, csv, csvBase64: bytes.toString('base64'), rows, matches, requestHash }
}
