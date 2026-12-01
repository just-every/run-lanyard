import { card, disclosure, form, h, hidden } from './shared'
import type { HomebaseColumn } from '../movein/homebase'
import type { RetainedOriginal } from '../../modules/import-kit/src/types'

type HomebasePreview = {
  job?: { id: string }
  fingerprint?: string
  staff?: { id: string; name: string; email: string; payroll_id: string | null }[]
  columns?: HomebaseColumn[]
  diagnostics?: { severity: 'error' | 'warning'; message: string; location?: { row?: number } }[]
  conflicts?: { staffId: string; reason: string }[]
}

function rosterColumns(columns: HomebaseColumn[]) {
  return `<h3>CSV columns</h3><table class="list"><thead><tr><th>Homebase column</th><th>Used in Lanyard as</th></tr></thead>
    <tbody>${columns.map(({ label, target }) => `<tr><td>${h(label)}</td><td>${h(target ?? 'Kept in original CSV only')}</td></tr>`).join('')}</tbody></table>`
}

export function homebaseJournal(columns: HomebaseColumn[], originals: RetainedOriginal[]) {
  const csv = originals.find(file => file.kind === 'artifact' && file.original.status === 'retained')
  if (csv?.original.status !== 'retained') return ''
  return `<p><a download="${h(csv.name)}" href="data:text/csv;base64,${h(csv.original.base64)}">Download original Homebase CSV</a></p>${rosterColumns(columns)}`
}

export function homebaseImport(preview?: HomebasePreview, file?: string | { data: string }) {
  const multipart = 'enctype="multipart/form-data"'
  const upload = form('import.homebase.preview', 'import',
    '<label>Homebase roster CSV<input type="file" name="fileData" accept=".csv,text/csv" required></label>',
    'Preview Homebase import', multipart, 'primary')
  let body = card('Import from Homebase', upload)
  if (!preview) return body
  if (preview.job) {
    const journal = form('import.journal', 'import', hidden('jobId', preview.job.id), 'View Homebase journal', '', 'secondary')
    return body + card('Homebase import already exists', journal)
  }
  const staff = preview.staff ?? []
  const diagnostics = preview.diagnostics?.map(item =>
    `<li>${item.severity === 'error' ? 'Error' : 'Warning'} on line ${h(item.location?.row)}. ${h(item.message)}</li>`).join('') ?? ''
  const conflicts = preview.conflicts?.map(conflict => {
    const person = staff.find(row => row.id === conflict.staffId)
    const reason = conflict.reason === 'erased_identity' ? 'Erased identity' : 'Matches existing staff'
    return `<li>${h(person?.name ?? conflict.staffId)} · ${h(reason)}</li>`
  }).join('') ?? ''
  const people = staff.map(person => `<li>${h(person.name)} · ${h(person.email)}${person.payroll_id ? ` · Payroll ID ${h(person.payroll_id)}` : ''}</li>`).join('')
  const fileData = typeof file === 'string' ? file : file?.data
  const apply = preview.fingerprint && fileData && !conflicts
    ? form('import.homebase.apply', 'import', hidden('fingerprint', preview.fingerprint) + hidden('fileData', fileData)
      + '<label class="check"><input type="checkbox" required> Apply this exact Homebase preview.</label>',
      'Apply Homebase import', multipart, 'primary')
    : '<p>Resolve the issues in the CSV and preview again.</p>'
  body += card('Review Homebase roster', `<p>${staff.length} staff rows ready for review. Imported staff start inactive.</p>
    ${diagnostics ? `<h3>CSV issues</h3><ul>${diagnostics}</ul>` : ''}
    ${conflicts ? `<h3>Existing staff conflicts</h3><ul>${conflicts}</ul>` : ''}
    ${preview.columns ? rosterColumns(preview.columns) : ''}
    ${people ? disclosure('People in this file', `<ul>${people}</ul>`) : ''}${apply}`)
  return body
}
