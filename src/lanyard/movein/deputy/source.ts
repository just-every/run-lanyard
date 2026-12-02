import {need, object, sha} from '../../domain/model'
import {parseJson} from '../../../modules/import-kit/src/readers/json'
import {timezone} from '../../domain/settings'

export type SourceRow = Record<string, any>
export const resources = ['Company', 'OperationalUnit', 'EmployeeRole', 'Employee', 'EmployeeAvailability', 'LeaveRules', 'Leave', 'Roster', 'Timesheet'] as const
export type Resource = typeof resources[number]
export const byteLimit = 1_000_000
export const encoding = new TextEncoder()
export const sourceId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
export const sourceKey = (resource: string, id: unknown) => sourceId(id) ? resource + '/' + id : ''

export function parse(raw: string) {
  let parsed: unknown
  try { parsed = parseJson(raw.replace(/^\uFEFF/, ''), {artifact:'Deputy export'}) } catch { need(false, 'Invalid Deputy JSON or duplicate object field') }
  const file = object(parsed)
  need(file.format === 'deputy-api-v1' && typeof file.installation === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(file.installation), 'Supply a stable Deputy installation identifier and format deputy-api-v1')
  const exported = object(file.resources)
  const zones = object(file.locationTimezones)
  const confirmed = file.acceptedEmployeeIds
  need(Array.isArray(confirmed) && confirmed.every(sourceId) && new Set(confirmed).size === confirmed.length, 'Supply the Deputy accepted employee IDs without duplicates')
  need(typeof file.availabilityComplete === 'boolean', 'State whether the Deputy availability extraction is complete')
  need(Object.keys(file).every(key => ['format','installation','businessName','venueTimezone','locationTimezones','acceptedEmployeeIds','availabilityComplete','resources'].includes(key)), 'Unknown Deputy bundle metadata')
  const reads = Object.entries(exported).map(([resource, rows]) => {
    need(/^[A-Za-z][A-Za-z0-9]{0,79}$/.test(resource) && Array.isArray(rows), 'Each Deputy resource must be an array of API records')
    return [resource, rows as unknown[]] as const
  })
  for (const name of resources) need(Object.hasOwn(exported, name), 'Missing Deputy resource array: ' + name)
  need(reads.reduce((sum, [, rows]) => sum + rows.length, 0) <= 4000, 'Deputy imports support up to 4,000 resource rows per review', 413)
  const employees = new Set((exported.Employee as unknown[]).map(row => (row as SourceRow | null)?.Id).filter(sourceId))
  need(confirmed.every((id: number) => employees.has(id)), 'An accepted employee ID is absent from the Employee export')
  need(typeof file.businessName === 'string' && file.businessName.trim() && file.businessName.length <= 80, 'Supply the business name (up to 80 characters)')
  return {
    installation: file.installation as string, businessName: file.businessName as string, venueTimezone: timezone(file.venueTimezone),
    zones, accepted: new Set<number>(confirmed), availabilityComplete: file.availabilityComplete as boolean, reads,
  }
}
export type Source = ReturnType<typeof parse>

export function unix(value: unknown): string {
  need(typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 253402300800, 'Invalid Deputy Unix timestamp')
  return new Date(value * 1000).toISOString()
}

export function stamp(value: unknown): string | undefined {
  if (value == null || value === '') return undefined
  need(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)), 'Invalid Deputy timestamp with offset')
  return new Date(value).toISOString()
}

export function flag(value: unknown, name: string) {
  need(typeof value === 'boolean' || value === 0 || value === 1, 'Missing or invalid ' + name)
  return value === true || value === 1
}
export const marked = (value: unknown) => value === true || value === 1
export const present = (value: unknown) => value != null && value !== '' && value !== false && value !== 0 && (!Array.isArray(value) || value.length > 0)

export function period(startValue: unknown, endValue: unknown) {
  const start = unix(startValue), end = unix(endValue)
  need(end > start, 'End must be after start')
  return {start, end}
}

export function worked(row: SourceRow) {
  const bounds = period(row.StartTime, row.EndTime)
  const elapsed = (row.EndTime - row.StartTime) / 60
  const hours = row.TotalTime
  const minutes = Math.round(hours * 60)
  need(typeof hours === 'number' && Number.isFinite(hours) && Math.abs(minutes - hours * 60) < 0.31 && minutes > 0 && Number.isInteger(elapsed) && elapsed <= 2880 && minutes <= elapsed, 'Deputy payable time does not reconcile to whole minutes inside the shift')
  return {...bounds, minutes, breakMinutes: elapsed - minutes}
}

export function onlyFields(row: SourceRow, fields: string[]) {
  return Object.keys(row).filter(key => key !== 'Id' && !fields.includes(key) && row[key] != null && row[key] !== '' && (!Array.isArray(row[key]) || row[key].length > 0)).sort()
}

export async function enteredDigest(raw: string) {
  return sha('deputy-api-v1\0' + raw)
}
