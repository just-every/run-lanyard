import { historyHeaders } from '../movein/history-csv'
import type { HistoryPreview, HistoryReceipt, HistoryReview } from '../movein/history'
import { actionUrl, card, disclosure, empty, field, form, h, hidden, moment, rows, venue } from './shared'

const historyLink = (id: string, label: string) => `<a href="/app/import?history=${encodeURIComponent(id)}#history-receipt">${h(label)}</a>`
const time = (minutes: number) => `${(minutes / 60).toFixed(2)} h (${minutes} min)`

function totals(review: HistoryReview, retained: boolean) {
  const labels = { source: 'In source', new: retained ? 'Imported' : 'Ready to import', existing: 'Previously imported', unmatched: 'Unmatched', conflict: 'Conflicts' }
  return `<dl class="counts">${Object.entries(review.totals).map(([key, count]) => {
    return `<div><dt>${h(labels[key as keyof typeof labels])}</dt><dd>${count.rows} rows · ${time(count.minutes)}</dd></div>`
  }).join('')}</dl>`
}

function reviewRows(review: HistoryReview, choice?: (row: HistoryReview['rows'][number]) => string) {
  const columns = ['CSV row', 'Source timesheet', 'Payroll ID', 'Work date', 'Worked time', 'Staff match']
  const body = review.rows.map(row => {
    const match = `${row.match ? `${h(row.match.name)} <small>${h(row.match.method)}</small>` : ''}
      ${row.reason ? `<p>${h(row.reason)}</p>` : ''}
      ${row.batchId ? historyLink(row.batchId, 'Original import') : ''}
      ${choice?.(row) ?? ''}`
    const cells = [row.line, h(row.sourceId), h(row.payrollId || '—'), h(row.workDate), time(row.minutes), match]
    return `<tr>${cells.map((cell, i) => `<td data-label="${columns[i]}">${cell}</td>`).join('')}</tr>`
  }).join('')
  return `<table class="list stack"><thead><tr>${columns.map(label => `<th>${label}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`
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
  const unresolved = preview.totals.unmatched.rows || preview.totals.conflict.rows
  const applyUrl = actionUrl('import.history.apply', 'import', 'history-review')
  const previewUrl = actionUrl('import.history.preview', 'import', 'history-review')
  const reviewButton = editable ? '<button type="submit" class="secondary" formnovalidate>Preview matches</button>' : ''
  const apply = unresolved ? '<p class="note">Resolve every unmatched or conflicting row and preview again before importing.</p>'
    : hidden('fingerprint', preview.fingerprint)
      + '<label class="check"><input type="checkbox" name="reconciled" value="yes" required> I reconciled these totals against the source.</label>'
      + `<button type="submit" class="primary" formaction="${applyUrl}">Import reviewed history</button>`
  const table = reviewRows(preview, choose)
  const reviewForm = editable || !unresolved
    ? `<form method="post" action="${editable ? previewUrl : applyUrl}">${sourceFields}${table}${reviewButton}${apply}</form>`
    : table + apply
  return card(`Review history from ${preview.source}`, totals(preview, false) + reviewForm)
}

export function historyImport(s: any, result: { historyPreview?: HistoryPreview; historyReceipt?: HistoryReceipt } | undefined) {
  const upload = field('source', 'Source label', '', 'text', 'required maxlength="80"')
    + field('csv', 'Historical timesheet CSV', '', 'file', 'required accept=".csv,text/csv"')
    + `<p class="note">Use UTF-8 CSV with headers <code>${h(historyHeaders)}</code>. Use the same source label and stable timesheet IDs for every file from that source. Additional columns, such as punches, breaks or pay rates, must be kept in your source records.</p>`
  const batches = rows(s, 'historyImports')
  const listing = batches.length ? `<ul>${batches.map(batch => `<li>${historyLink(batch.id, batch.source)} · ${moment(batch.importedAt, venue(s))} · ${h(batch.added.rows)} rows imported · ${time(batch.added.minutes)}</li>`).join('')}</ul>`
    : empty(s.historyCursor ? 'No older historical imports.' : 'No historical imports yet.')
  const older = s.historyBefore ? `<p><a href="/app/import?historyBefore=${encodeURIComponent(s.historyBefore)}#history-imports">Older imports</a></p>` : ''
  const latest = s.historyCursor ? '<a href="/app/import#history-imports">Latest imports</a>' : ''
  const receipt = result?.historyReceipt
  const review = receipt ? card(`Read-only history from ${receipt.source}`, `<p>Imported ${moment(receipt.importedAt, venue(s))}</p>`
    + totals(receipt, true) + reviewRows(receipt) + disclosure('Original CSV', `<pre>${h(receipt.csv)}</pre>`), '', 'history-receipt')
    : (result?.historyPreview ? previewCard(s, result.historyPreview) : '')
  return card('Historical timesheets', '<p>Imported hours are read-only and excluded from payroll.</p>'
    + form('import.history.preview', 'import', upload, 'Preview historical CSV', 'enctype="multipart/form-data"', 'primary', 'history-review'), '', 'historical-timesheets')
    + (review ? `<div id="history-review">${review}</div>` : '')
    + card('Historical imports', listing + older, latest, 'history-imports')
}
