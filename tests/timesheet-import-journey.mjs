import assert from 'node:assert/strict'

export async function historicalTimesheets(h) {
  await h.finishSetup()
  const alex = await h.person('Alex'), manager = await h.person('Priya', 'manager')
  const staffCsv = 'staff_id,name,email,payroll_id\nformer,Former Baker,former@venue.example,FORMER\n'
  const staffReview = await h.cmd('import.preview', { csv: staffCsv })
  const { job } = await h.cmd('import.apply', { csv: staffCsv, fingerprint: staffReview.fingerprint })
  const source = 'Previous schedule & payroll'
  const csv = '\uFEFFtimesheet_id,payroll_id,work_date,worked_minutes\r\nold-01,ALEX,2026-10-12,480\r\nold-02,"OLD,BAKER",2026-10-12,445\r\n'
  const upload = new FormData()
  upload.set('source', source)
  upload.set('csv', new Blob([csv], { type: 'text/csv' }), 'history.csv')
  const action = async (name, body) => {
    const request = new Request(h.origin + '/app/action?returnTo=%2Fapp%2Fimport&name=import.history.' + name, {
      method: 'POST', headers: { origin: h.origin, cookie: h.owner, 'x-test-now': String(Date.parse('2026-10-26T12:00:00Z')) }, body,
    })
    const response = await h.mf.dispatchFetch(request.url, { method: 'POST', headers: request.headers, body: await request.arrayBuffer() })
    const text = await response.text()
    assert.equal(response.status, 200, text)
    assert.equal(text.match(/class="notice error" role="alert">([^<]+)/)?.[1], undefined)
    return text
  }
  const page = await h.send('/app/import', undefined, h.owner)
  assert.equal(page.status, 200, page.headers.get('location') ?? page.text)
  assert.match(page.text, /enctype="multipart\/form-data"/)
  assert.match(page.text, /Historical timesheets/)
  assert.equal((await h.send('/app/import', undefined, manager.cookie)).status, 403)
  await h.cmd('import.history.preview', { source, csv }, manager.cookie, 403)
  await h.cmd('import.history.preview', { source, csv }, '', 401)
  await h.cmd('import.history.apply', { source, csv }, h.owner, 403, { origin: 'https://outside.example' })
  await h.cmd('import.history.preview', { source, csv: csv.replace('2026-10-12', '2026-02-30') }, h.owner, 422)
  await h.cmd('import.history.preview', { source, csv: csv.replace('old-02', 'old-01') }, h.owner, 422)

  const opening = await action('preview', upload)
  assert.match(opening, /Alex <small>payroll ID<\/small>/)
  assert.match(opening, /name="match\.old-02"/)
  assert.match(opening, /Former Baker · FORMER \(inactive\)/)
  assert.match(opening, /2 rows · 15\.42 h \(925 min\)/)
  assert.doesNotMatch(opening, /Import reviewed history/)
  const { historyPreview: unmatched } = await h.cmd('import.history.preview', { source, csv })
  assert.deepEqual(unmatched.totals.unmatched, { rows: 1, minutes: 445 })
  await h.cmd('import.history.apply', { source, csv, fingerprint: unmatched.fingerprint }, h.owner, 409)
  assert.deepEqual((await h.cmd('import.history.list', {})).historyImports, [])
  assert.deepEqual((await h.state()).timesheets, [])

  const csvBase64 = opening.match(/name="csvBase64" value="([^"]+)"/)[1]
  const resolved = { source, 'match.old-02': 'former' }
  const second = await action('preview', new URLSearchParams({ ...resolved, csvBase64 }))
  assert.match(second, /Former Baker <small>manual<\/small>/)
  assert.match(second, /Import reviewed history/)
  const fingerprint = second.match(/name="fingerprint" value="([^"]+)"/)[1]
  const input = { ...resolved, csv, fingerprint }
  const { historyPreview: reviewed } = await h.cmd('import.history.preview', { ...resolved, csv })
  assert.equal(reviewed.fingerprint, fingerprint)
  await h.cmd('import.history.apply', { ...input, csv: csv.replace('445', '446') }, h.owner, 409)
  await h.cmd('import.history.apply', { ...input, 'match.old-02': alex.id }, h.owner, 409)
  await h.cmd('import.history.apply', input, manager.cookie, 403)

  const [finished, retry] = await Promise.all([
    action('apply', new URLSearchParams({ ...resolved, csvBase64, fingerprint })),
    h.cmd('import.history.apply', input),
  ])
  assert.match(finished, /Read-only history from Previous schedule &amp; payroll/)
  assert.match(finished, /<dt>Imported<\/dt><dd>2 rows · 15\.42 h \(925 min\)/)
  const { historyReceipt } = await h.cmd('import.history.read', { batchId: fingerprint })
  assert.deepEqual(historyReceipt, retry.historyReceipt)
  assert.deepEqual(historyReceipt.totals, reviewed.totals)
  assert.deepEqual(historyReceipt.rows, reviewed.rows)
  assert.equal(historyReceipt.csv, csv)
  assert.equal(historyReceipt.actorId, (await h.state()).actor.id)
  assert.deepEqual((await h.cmd('import.history.list', {})).historyImports.map(r => [r.id, r.added]), [[fingerprint, { rows: 2, minutes: 925 }]])
  assert.equal((await h.state()).events.filter(e => e.action === 'import.history.apply').length, 1)
  assert.deepEqual((await h.state()).timesheets, [])
  await h.cmd('import.history.read', { batchId: fingerprint }, alex.cookie, 403)
  assert.equal((await h.send('/app/import?history=' + fingerprint, undefined, alex.cookie)).status, 403)

  // A reordered or overlapping file recognizes stable source IDs without a fresh manual match.
  const unused = await h.cmd('staff.save', { name: 'Archived Baker', email: 'archived-baker@venue.example', payrollId: 'ARCHIVED', role: 'staff', active: false })
  const overlapCsv = csv.split('\r\n').slice(0, -1).reverse()
  const header = overlapCsv.pop()
  const overlap = { source: source.toLowerCase(), csv: [header, ...overlapCsv, 'old-03,ARCHIVED,2026-10-13,60'].join('\r\n') }
  const { historyPreview: repeated } = await h.cmd('import.history.preview', overlap)
  assert.deepEqual(repeated.totals.existing, { rows: 2, minutes: 925 })
  assert.deepEqual(repeated.totals.new, { rows: 1, minutes: 60 })
  const { historyReceipt: added } = await h.cmd('import.history.apply', { ...overlap, fingerprint: repeated.fingerprint })
  assert.deepEqual(added.totals, repeated.totals)
  assert.deepEqual((await h.cmd('import.history.list', { before: added.id })).historyImports.map(batch => batch.id), [historyReceipt.id])
  const conflicting = { ...overlap, csv: overlap.csv.replace('445', '446') }
  const { historyPreview: conflict } = await h.cmd('import.history.preview', conflicting)
  assert.deepEqual(conflict.totals.conflict, { rows: 1, minutes: 446 })
  await h.cmd('import.history.apply', { ...conflicting, fingerprint: conflict.fingerprint }, h.owner, 409)

  await h.cmd('import.undo', { jobId: job.id })
  assert.ok((await h.state()).staff.some(p => p.id === 'former'), 'staff undo preserves the history link')
  await h.cmd('staff.erase', { id: unused.id, revision: unused.revision }, h.owner, 409)
  await h.cmd('payroll.prepare', {}, h.owner, 409)
  const live = await h.cmd('time.prepare', {
    staffId: alex.id, start: '2026-10-12T14:00:00Z', end: '2026-10-12T22:00:00Z', breakMinutes: 30, reason: 'First Lanyard timesheet',
  })
  await h.cmd('time.approve', { id: live.id, revision: live.revision }, manager.cookie)
  const payroll = await h.cmd('payroll.prepare', {})
  assert.deepEqual(payroll.lines.map(line => [line.staffId, line.timeId, line.minutes]), [[alex.id, live.id, 450]])
  await h.cmd('payroll.export', { id: payroll.id, revision: payroll.revision })
  const output = await h.send(`/api/lanyard/batches/${payroll.id}.csv`, undefined, h.owner)
  assert.equal(output.status, 200)
  assert.equal(output.text.trim().split('\r\n').length, 2)
  assert.match(output.text, /450,7\.5000/)
  assert.doesNotMatch(output.text, /old-0[123]|Previous schedule/)

  await h.restart()
  assert.deepEqual((await h.cmd('import.history.apply', input)).historyReceipt, historyReceipt)
  const retained = await h.send('/app/import?history=' + fingerprint, undefined, h.owner)
  assert.equal(retained.status, 200)
  assert.match(retained.text, /Read-only history from Previous schedule &amp; payroll/)
  assert.match(retained.text, /<summary>Original CSV<\/summary>/)
  assert.match(retained.text, /old-02,&quot;OLD,BAKER&quot;,2026-10-12,445/)
}
