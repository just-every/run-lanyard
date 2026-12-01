import { historyHeaders } from '../movein/history-csv'
import type { HistoryPreview, HistoryReceipt, HistoryReview } from '../movein/history'
import { card, disclosure, empty, field, form, h, hidden, moment, rows, venue } from './shared'

const historyLink = (id: string, label: string) => `<a href="/app/import?history=${encodeURIComponent(id)}#historical-timesheets">${h(label)}</a>`
const time = (minutes: number) => `${(minutes / 60).toFixed(2)} h (${minutes} min)`

function totals(review: HistoryReview, retained: boolean) {
  const labels = { source: 'In source', new: retained ? 'Imported' : 'Ready to import', existing: 'Previously imported', unmatched: 'Unmatched', conflict: 'Conflicts' }
  return `<dl class="counts">${Object.entries(review.totals).map(([key, count]) => {
    return `<div><dt>${h(labels[key as keyof typeof labels])}</dt><dd>${count.rows} rows · ${time(count.minutes)}</dd></div>`
  }).join('')}</dl>`
}

function reviewRows(review: HistoryReview, choice?: (row: HistoryReview['rows'][number]) => string) {
  return `<table class="list stack"><thead><tr><th>CSV row</th><th>Source timesheet</th><th>Payroll ID</th><th>Work date</th><th>Worked time</th><th>Staff match</th></tr></thead><tbody>
    ${review.rows.map(row => `<tr><td>${row.line}</td><td>${h(row.sourceId)}</td><td>${h(row.payrollId || '—')}</td><td>${h(row.workDate)}</td><td>${time(row.minutes)}</td><td>
      ${row.match ? `${h(row.match.name)} <small>${h(row.match.method)}</small>` : ''}
      ${row.reason ? `<p>${h(row.reason)}</p>` : ''}
      ${row.batchId ? historyLink(row.batchId, 'Original import') : ''}
      ${choice?.(row) ?? ''}
    </td></tr>`).join('')}</tbody></table>`
}

function previewCard(s: any, preview: HistoryPreview) {
  const people = rows(s, 'staff').filter(person => !person.erasedAt)
  const sourceFields = hidden('source', preview.source) + hidden('csvBase64', preview.csvBase64)
  const editable = preview.rows.some(row => row.status === 'unmatched' || Object.hasOwn(preview.matches, row.sourceId))
  const choose = (row: HistoryReview['rows'][number]) => {
    if (row.status !== 'unmatched' && !Object.hasOwn(preview.matches, row.sourceId)) return ''
    const select = `<label>Match row ${row.line}<select name="match.${h(row.sourceId)}"><option value="">${row.status === 'unmatched' ? 'Choose a person' : 'Use automatic match'}</option>`
    return select + people.map(person => `<option value="${h(person.id)}"${person.id === preview.matches[row.sourceId] ? ' selected' : ''}>${h(person.name)}${person.payrollId ? ` · ${h(person.payrollId)}` : ''}${person.active ? '' : ' (inactive)'}</option>`).join('') + '</select></label>'
  }
  const rowReview = editable ? form('import.history.preview', 'import', sourceFields + reviewRows(preview, choose), 'Preview matches', '', 'secondary') : reviewRows(preview)
  const unresolved = preview.totals.unmatched.rows || preview.totals.conflict.rows
  const confirmed = Object.entries(preview.matches).map(([id, person]) => hidden('match.' + id, person)).join('')
  const apply = unresolved ? '<p class="note">Resolve every unmatched or conflicting row and preview again before importing.</p>'
    : form('import.history.apply', 'import', sourceFields + confirmed + hidden('fingerprint', preview.fingerprint)
      + '<label class="check"><input type="checkbox" required> I reconciled these totals against the source.</label>', 'Import reviewed history', '', 'primary')
  return card(`Review history from ${preview.source}`, totals(preview, false) + rowReview + apply, '', 'history-review')
}

export function historyImport(s: any, result: { historyPreview?: HistoryPreview; historyReceipt?: HistoryReceipt } | undefined) {
  const upload = field('source', 'Source label', '', 'text', 'required maxlength="80"')
    + field('csv', 'Historical timesheet CSV', '', 'file', 'required accept=".csv,text/csv"')
    + `<p class="note">Use UTF-8 CSV with headers <code>${h(historyHeaders)}</code>. Use the same source label and stable timesheet IDs for every file from that source.</p>`
  const batches = rows(s, 'historyImports')
  const listing = batches.length ? `<ul>${batches.map(batch => `<li>${historyLink(batch.id, batch.source)} · ${moment(batch.importedAt, venue(s))} · ${h(batch.added.rows)} rows imported · ${time(batch.added.minutes)}</li>`).join('')}</ul>`
    : empty('No historical imports yet.')
  const receipt = result?.historyReceipt
  return card('Historical timesheets', '<p>Imported hours are read-only and excluded from payroll.</p>'
    + form('import.history.preview', 'import', upload, 'Preview historical CSV', 'enctype="multipart/form-data"', 'primary'), '', 'historical-timesheets')
    + (result?.historyPreview ? previewCard(s, result.historyPreview) : '')
    + (receipt ? card(`Read-only history from ${receipt.source}`, `<p>Imported ${moment(receipt.importedAt, venue(s))}</p>`
      + totals(receipt, true) + reviewRows(receipt) + disclosure('Original CSV', `<pre>${h(receipt.csv)}</pre>`)) : '')
    + card('Historical imports', listing)
}
