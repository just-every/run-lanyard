import { ImportError } from './errors'

const required = ['Deputy ID', 'First Name', 'Last Name', 'Email']
const mapped = [...required, 'Payroll ID']

export const deputyFormat = {
  label: 'Deputy team members',
  namespace: 'deputy.team-members.csv.v1',
  mappingVersion: 'deputy-team-members-csv-v1',
  artifact: 'deputy-team-members.csv',
}

export const isDeputyCsv = (headers: string[]) => mapped.some(column => headers.includes(column))
export const unmappedDeputyColumns = (headers: string[]) => headers.filter(column => !mapped.includes(column))

export function deputyColumns(headers: string[]) {
  if (headers.some(column => !column) || new Set(headers).size !== headers.length) {
    throw new ImportError('invalid_csv_headers', 422, 'Deputy CSV headings must be nonblank and unique')
  }
  const missing = required.filter(column => !headers.includes(column))
  if (missing.length) {
    throw new ImportError('invalid_csv_headers', 422, `Missing Deputy CSV columns: ${missing.join(', ')}. Download existing team members from Deputy.`)
  }

  const [id, first, last, email, payroll] = mapped.map(column => headers.indexOf(column))
  return (cells: string[], line: number) => {
    const deputyId = cells[id]
    if (!/^\d{1,93}$/.test(deputyId)) {
      throw new ImportError('invalid_staff_row', 422, `Deputy ID must contain digits at line ${line}`)
    }
    if (!cells[first] || !cells[last] || !cells[email]) {
      throw new ImportError('invalid_staff_row', 422, `First Name, Last Name and Email are required at line ${line}`)
    }
    return [`deputy-${deputyId}`, `${cells[first]} ${cells[last]}`, cells[email], cells[payroll] ?? '']
  }
}
