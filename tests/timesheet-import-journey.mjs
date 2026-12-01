import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { run } from './harness.mjs'

const now = '2026-10-26T12:00:00Z'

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
  const action = async (name, body, expectedError) => {
    const request = new Request(h.origin + '/app/action?returnTo=%2Fapp%2Fimport&name=import.history.' + name, {
      method: 'POST', headers: { origin: h.origin, cookie: h.owner, 'x-test-now': String(Date.parse(now)) }, body,
    })
    const response = await h.mf.dispatchFetch(request.url, { method: 'POST', headers: request.headers, body: await request.arrayBuffer() })
    const text = await response.text()
    assert.equal(response.status, 200, text)
    assert.equal(text.match(/class="notice error" role="alert">([^<]+)/)?.[1], expectedError)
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
  const extra = await h.cmd('import.history.preview', {
    source, csv: csv.replace('worked_minutes', 'worked_minutes,clock_in,unpaid_break_minutes'),
  }, h.owner, 422)
  assert.match(extra.error, /Unsupported columns \(2\): "clock_in", "unpaid_break_minutes"/)

  const opening = await action('preview', upload)
  assert.match(opening, /Alex <small>payroll ID<\/small>/)
  assert.match(opening, /name="match\.old-02"/)
  assert.match(opening, /Former Baker · FORMER \(inactive\)/)
  assert.match(opening, /2 rows · 15\.42 h \(925 min\)/)
  assert.doesNotMatch(opening, /Import reviewed history/)
  const { historyPreview: unmatched } = await h.cmd('import.history.preview', { source, csv })
  assert.deepEqual(unmatched.totals.unmatched, { rows: 1, minutes: 445 })
  await h.cmd('import.history.apply', { source, csv, fingerprint: unmatched.fingerprint, reconciled: true }, h.owner, 409)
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
  await h.cmd('import.history.apply', input, h.owner, 422)
  await h.cmd('import.history.apply', { ...input, csv: csv.replace('445', '446'), reconciled: true }, h.owner, 409)
  await h.cmd('import.history.apply', { ...input, 'match.old-02': alex.id, reconciled: true }, h.owner, 409)
  await h.cmd('import.history.apply', input, manager.cookie, 403)
  const changed = await action('apply', new URLSearchParams({ ...resolved, 'match.old-02': alex.id, csvBase64, fingerprint, reconciled: 'yes' }),
    'Preview the current file and matches again before importing')
  assert.match(changed, /Alex <small>manual<\/small>/)
  assert.deepEqual((await h.cmd('import.history.list', {})).historyImports, [])

  const [finished, retry] = await Promise.all([
    action('apply', new URLSearchParams({ ...resolved, csvBase64, fingerprint, reconciled: 'yes' })),
    h.cmd('import.history.apply', { ...input, reconciled: true }),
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
  await run(async other => {
    await other.finishSetup()
    await other.cmd('import.history.read', { batchId: fingerprint }, other.owner, 404)
    assert.deepEqual((await other.cmd('import.history.list', {})).historyImports, [])
    const { historyPreview: isolated } = await other.cmd('import.history.preview', { source, csv })
    assert.deepEqual(isolated.totals.unmatched, { rows: 2, minutes: 925 })
  }, { now, auth: { OWNER_EMAIL: 'other-owner@venue.example' } })

  // A reordered or overlapping file recognizes stable source IDs without a fresh manual match.
  const unused = await h.cmd('staff.save', { name: 'Archived Baker', email: 'archived-baker@venue.example', payrollId: 'ARCHIVED', role: 'staff', active: false })
  const overlapCsv = csv.split('\r\n').slice(0, -1).reverse()
  const header = overlapCsv.pop()
  const overlap = { source: source.toLowerCase(), csv: [header, ...overlapCsv, 'old-03,ARCHIVED,2026-10-13,60'].join('\r\n') }
  const { historyPreview: repeated } = await h.cmd('import.history.preview', overlap)
  assert.deepEqual(repeated.totals.existing, { rows: 2, minutes: 925 })
  assert.deepEqual(repeated.totals.new, { rows: 1, minutes: 60 })
  const { historyReceipt: added } = await h.cmd('import.history.apply', { ...overlap, fingerprint: repeated.fingerprint, reconciled: true })
  assert.deepEqual(added.totals, repeated.totals)
  assert.deepEqual((await h.cmd('import.history.list', { before: added.id })).historyImports.map(batch => batch.id), [historyReceipt.id])
  const conflicting = { ...overlap, csv: overlap.csv.replace('445', '446') }
  const { historyPreview: conflict } = await h.cmd('import.history.preview', conflicting)
  assert.deepEqual(conflict.totals.conflict, { rows: 1, minutes: 446 })
  await h.cmd('import.history.apply', { ...conflicting, fingerprint: conflict.fingerprint, reconciled: true }, h.owner, 409)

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
  assert.deepEqual((await h.cmd('import.history.apply', { ...input, reconciled: true })).historyReceipt, historyReceipt)
  const retained = await h.send('/app/import?history=' + fingerprint, undefined, h.owner)
  assert.equal(retained.status, 200)
  assert.match(retained.text, /Read-only history from Previous schedule &amp; payroll/)
  assert.match(retained.text, /<summary>Original CSV<\/summary>/)
  assert.match(retained.text, /old-02,&quot;OLD,BAKER&quot;,2026-10-12,445/)
}

export async function historicalTimesheetsBrowser(h) {
  await h.finishSetup()
  const alex = await h.person('Alex'), bea = await h.person('Bea')
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  try {
    for (const width of [390, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, extraHTTPHeaders: { 'x-test-now': String(Date.parse(now)) } })
      try {
        const [name, value] = h.owner.split('=')
        await context.addCookies([{ name, value, url: h.origin }])
        const page = await context.newPage()
        const submit = async label => {
          await Promise.all([page.waitForEvent('domcontentloaded'), page.getByRole('button', { name: label, exact: true }).click()])
        }
        await page.goto(h.origin + '/app/import')
        await page.getByLabel('Source label').fill(`Prior schedule ${width}`)
        await page.getByLabel('Historical timesheet CSV').setInputFiles({
          name: 'history.csv', mimeType: 'text/csv',
          buffer: Buffer.from('timesheet_id,payroll_id,work_date,worked_minutes\nold-01,,2026-10-12,480\n'),
        })
        await submit('Preview historical CSV')
        await page.getByLabel('Match row 2').selectOption(alex.id)
        await submit('Preview matches')
        const confirmation = page.getByRole('checkbox', { name: 'I reconciled these totals against the source.' })
        assert.equal(await confirmation.evaluate(input => input.validity.valueMissing), true)
        await page.getByLabel('Match row 2').selectOption(bea.id)
        await confirmation.check()
        await submit('Import reviewed history')
        assert.match(await page.getByRole('alert').innerText(), /Preview the current file and matches again/)
        assert.equal(await page.getByLabel('Match row 2').inputValue(), bea.id)
        assert.equal(await confirmation.isChecked(), false)
        const { historyImports } = await h.cmd('import.history.list', {})
        assert.ok(!historyImports.some(batch => batch.source === `Prior schedule ${width}`))

        await confirmation.check()
        await submit('Import reviewed history')
        const receipt = page.locator('#history-receipt')
        assert.match(await receipt.innerText(), /1 rows · 8\.00 h \(480 min\)/)
        assert.match(await receipt.getByRole('row').last().innerText(), /Bea manual/)
      } finally { await context.close() }
    }
  } finally { await browser.close() }
}
