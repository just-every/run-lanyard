import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { run } from './harness.mjs'

const format = 'when-i-work'
const action = name => `/app/action?name=${name}&returnTo=%2Fapp%2Fimport`

function workbookWithNumericIds(workbook) {
  const files = unzipSync(workbook), styles = 'xl/styles.xml', sheet = 'xl/worksheets/sheet1.xml'
  files[styles] = strToU8(strFromU8(files[styles]).replace('m/d/yyyy', '00000'))
  files[sheet] = strToU8(strFromU8(files[sheet])
    .replace('<c r="H2" t="s"><v>18</v></c>', '<c r="H2" s="1"><v>41</v></c>')
    .replace('<c r="H3" t="s"><v>25</v></c>', '<c r="H3"><v>1.23456789012346E+15</v></c>'))
  return Buffer.from(zipSync(files)).toString('base64')
}

export async function whenIWorkImportJourney() {
  const fixture = await readFile(new URL('./fixtures/when-i-work-users.csv', import.meta.url), 'utf8')
  const workbook = await readFile(new URL('./fixtures/when-i-work-users.xlsx', import.meta.url))
  await run(async owner => {
    await owner.finishSetup()
    const newImport = csv => ({ format, csv })
    const submit = async (name, fields, install = owner, cookie = install.owner, origin = install.origin) => {
      const body = new FormData()
      for (const [key, value] of Object.entries(fields)) body.set(key, value)
      const request = new Request(install.origin + action(name), { method: 'POST', body })
      return install.mf.dispatchFetch(request.url, {
        method: 'POST', headers: { origin, cookie, 'content-type': request.headers.get('content-type') },
        body: await request.arrayBuffer(),
      })
    }
    const browserForm = async (name, fields, install = owner) => {
      const response = await submit(name, fields, install)
      assert.equal(response.status, 200)
      const html = await response.text()
      assert.equal(html.match(/role="alert"[^>]*>([^<]+)/)?.[1], undefined)
      return html
    }
    const page = await owner.send('/app/import', undefined, owner.owner)
    assert.match(page.text, /Import from When I Work/)
    assert.match(page.text, /type="file" name="exportFile"/)

    const preview = await owner.cmd('import.preview', newImport(fixture))
    assert.equal(preview.sourceRows, 16)
    assert.equal(preview.staff.length, 12)
    assert.deepEqual(preview.unmappedColumns, [
      { column: 4, name: 'Mobile Phone Number' }, { column: 5, name: 'Positions' },
      { column: 6, name: 'Tags' }, { column: 7, name: 'Schedules' },
      { column: 9, name: 'Maximum Hours per Week' }, { column: 10, name: 'Base Hourly Rate' },
      { column: 11, name: 'Start Date' },
    ])
    assert.deepEqual(preview.diagnostics.map(d => [d.location.row, d.severity, d.code]), [
      [14, 'warning', 'duplicate_row'], [15, 'error', 'invalid_email'],
      [16, 'error', 'duplicate_employee_id'], [17, 'error', 'duplicate_email'],
    ])
    assert.match(preview.diagnostics[0].message, /Line 14.*line 4/)
    await owner.cmd('import.apply', { ...newImport(fixture), fingerprint: preview.fingerprint }, owner.owner, 422)
    assert.deepEqual((await owner.state()).staff, [])
    assert.deepEqual((await owner.state()).importJobs, [])

    const fixed = '\uFEFF' + fixture.split('\n').slice(0, 14).join('\r\n') + '\r\n'
    const next = await browserForm('import.preview', { format, exportFile: new File([fixed], 'Users.csv', { type: 'text/csv' }) })
    assert.match(next, /Review the When I Work import/)
    assert.match(next, /Maya Rivera, Jr\./)
    assert.match(next, /Line 14.*line 4/)
    assert.match(next, /Columns kept only in the original file/)
    assert.match(next, /Column 4 · Mobile Phone Number/)
    assert.match(next, /Column 10 · Base Hourly Rate/)
    assert.doesNotMatch(next, /2025550112/)
    const fingerprint = next.match(/name="fingerprint" value="([a-f0-9]+)"/)?.[1]
    const exportFile = next.match(/name="exportFile" value="([A-Za-z0-9+/=]+)"/)?.[1]
    assert.ok(fingerprint && exportFile)
    assert.equal(Buffer.from(exportFile, 'base64').toString('utf8'), fixed)
    const reviewed = { format, fingerprint, exportFile }
    await owner.cmd('import.apply', { ...newImport(fixed.replace('Maya', 'Mia')), fingerprint }, owner.owner, 409)
    await owner.cmd('import.apply', { ...newImport(fixed.replace('Opening', 'Weekend')), fingerprint }, owner.owner, 409)
    const manager = await owner.person('Manager', 'manager')
    await owner.cmd('import.preview', newImport(fixed), manager.cookie, 403)
    await owner.cmd('import.apply', reviewed, manager.cookie, 403)
    const conflictingCsv = `First Name,Last Name,Email Address,Employee ID,New Vendor Field\nOther,Manager,${manager.email.toUpperCase()},00099,extra\nOther,Employee,other@crew.example.test,MANAGER,extra`
    const conflict = await owner.cmd('import.preview', newImport(conflictingCsv))
    assert.deepEqual(conflict.unmappedColumns, [{ column: 5, name: 'New Vendor Field' }])
    assert.deepEqual(conflict.conflicts.map(({ line, email, reason }) => ({ line, email, reason })), [
      { line: 2, email: manager.email, reason: 'existing_staff_requires_review' },
      { line: 3, email: 'other@crew.example.test', reason: 'existing_staff_requires_review' },
    ])
    const rejected = await owner.cmd('import.apply', { ...newImport(conflictingCsv), fingerprint: conflict.fingerprint }, owner.owner, 409)
    assert.match(rejected.error, /Resolve the listed staff conflicts/)
    assert.deepEqual((await owner.state()).importJobs, [])
    const mailCount = owner.mailbox.length
    const appliedPage = await browserForm('import.apply', reviewed)
    assert.match(appliedPage, /Checkpoint 10 of 12/)
    const [job] = (await owner.state()).importJobs
    assert.equal(job.fingerprint, fingerprint)
    await owner.cmd('import.resume', { jobId: job.id }, manager.cookie, 403)
    assert.equal((await owner.cmd('import.resume', { jobId: job.id })).job.state, 'completed')
    const staff = (await owner.state()).staff.filter(person => person.id !== manager.id)
    assert.equal(staff.length, 12)
    assert.ok(staff.every(person => !person.active && person.role === 'staff'))
    assert.equal(owner.mailbox.length, mailCount)
    const people = Object.fromEntries(staff.map(person => [person.email, [person.name, person.payrollId ?? null]]))
    assert.deepEqual(people['maya.rivera@crew.example.test'], ['Maya Rivera, Jr.', '00041'])
    assert.deepEqual(people['renee.diaz@crew.example.test'], ['Renée Díaz "Luz"', '00042'])
    assert.deepEqual(people['theo.bennett@crew.example.test'], ['Theo Bennett', null])
    assert.deepEqual(people['chloe.kim@crew.example.test'], ['Chloé Kim', '00052'])

    const replay = await owner.cmd('import.apply', reviewed)
    assert.equal(replay.job.id, job.id)
    const replayPreview = await browserForm('import.preview', { format, exportFile: new File([fixed], 'Users.csv') })
    assert.match(replayPreview, /View the existing job/)
    assert.doesNotMatch(replayPreview, /Apply reviewed import/)
    assert.deepEqual((await owner.state()).staff.filter(person => person.id !== manager.id), staff)
    const journal = await owner.cmd('import.journal', { jobId: job.id })
    assert.equal(journal.originals[0].name, 'when-i-work-users.csv')
    assert.equal(journal.originals[0].original.base64, exportFile)
    await owner.cmd('import.journal', { jobId: job.id }, manager.cookie, 403)
    const originalInput = { jobId: job.id, downloadOriginal: journal.originals[0].key }
    const journalPage = await browserForm('import.journal', { jobId: job.id })
    assert.match(journalPage, /Download when-i-work-users\.csv/)
    assert.ok(!journalPage.includes(exportFile))
    const download = await submit('import.journal', originalInput)
    assert.equal(download.headers.get('content-disposition'), 'attachment; filename="when-i-work-users.csv"')
    assert.equal(download.headers.get('cache-control'), 'no-store')
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(fixed))
    for (const [cookie, origin] of [[manager.cookie, owner.origin], [owner.owner, 'https://elsewhere.example']]) {
      const denied = await submit('import.journal', originalInput, owner, cookie, origin)
      assert.equal(denied.headers.get('content-disposition'), null)
      assert.doesNotMatch(await denied.text(), /Mobile Phone Number/)
    }

    await run(async other => {
      await other.finishSetup()
      assert.deepEqual((await other.state()).staff, [])
      assert.deepEqual((await other.state()).importJobs, [])
      await other.cmd('import.journal', { jobId: job.id }, other.owner, 404)
      await other.cmd('import.resume', { jobId: job.id }, other.owner, 404)
      await other.cmd('import.apply', reviewed, owner.owner, 401)
      await other.cmd('import.apply', reviewed, other.owner, 409)
      const numeric = await other.cmd('import.preview', { format, exportFile: workbookWithNumericIds(workbook) })
      assert.equal(numeric.staff.find(person => person.email === 'maya.rivera@crew.example.test').payroll_id, '00041')
      assert.deepEqual(numeric.diagnostics.map(d => [d.location.row, d.code]), [
        [3, 'invalid_employee_id'], [14, 'duplicate_row'],
      ])
      const workbookInput = { format, exportFile: workbook.toString('base64') }
      const ownPreview = await other.cmd('import.preview', workbookInput)
      assert.deepEqual(ownPreview.staff.map(({ name, email, payroll_id }) => [name, email, payroll_id]),
        preview.staff.map(({ name, email, payroll_id }) => [name, email, payroll_id]))
      assert.deepEqual(ownPreview.diagnostics.map(d => [d.location.row, d.code]), [[14, 'duplicate_row']])
      const workbookPage = await browserForm('import.preview', { format, exportFile: new File([workbook], 'Users.xlsx') }, other)
      assert.ok(workbookPage.includes(ownPreview.fingerprint))
      assert.ok(workbookPage.includes(workbookInput.exportFile))
      const appliedWorkbook = await browserForm('import.apply', { ...workbookInput, fingerprint: ownPreview.fingerprint }, other)
      assert.match(appliedWorkbook, /Checkpoint 10 of 12/)
      const [ownJob] = (await other.state()).importJobs
      assert.notEqual(ownJob.id, job.id)
      assert.equal((await other.cmd('import.resume', { jobId: ownJob.id })).job.state, 'completed')
      assert.equal((await other.state()).staff.length, 12)
      const workbookJournal = await other.cmd('import.journal', { jobId: ownJob.id })
      assert.equal(workbookJournal.originals[0].name, 'when-i-work-users.xlsx')
      assert.equal(workbookJournal.originals[0].original.base64, workbookInput.exportFile)
      const workbookDownload = await submit('import.journal', { jobId: ownJob.id, downloadOriginal: workbookJournal.originals[0].key }, other)
      assert.deepEqual(Buffer.from(await workbookDownload.arrayBuffer()), workbook)
      await owner.cmd('import.journal', { jobId: ownJob.id }, owner.owner, 404)
      const foreignDownload = await submit('import.journal', originalInput, other)
      assert.equal(foreignDownload.headers.get('content-disposition'), null)

      const large = newImport(['First Name,Last Name,Email Address,Employee ID,Positions,Schedules',
        ...Array.from({ length: 100 }, (_, index) => `Crew,Member ${index},crew-${index}@archive.example.test,CREW-${index},Barista,"North Cafe, South Cafe"`),
      ].join('\n'))
      const largePreview = await other.cmd('import.preview', large)
      assert.equal(largePreview.sourceRows, 100)
      let largeJob = (await other.cmd('import.apply', { ...large, fingerprint: largePreview.fingerprint })).job
      while (largeJob.state !== 'completed') {
        const previous = largeJob.checkpoint
        largeJob = (await other.cmd('import.resume', { jobId: largeJob.id })).job
        assert.ok(largeJob.checkpoint > previous)
      }
      assert.equal(largeJob.checkpoint, 100)
      assert.equal((await other.state()).staff.filter(person => person.email.endsWith('@archive.example.test')).length, 100)
    }, { auth: { OWNER_EMAIL: 'other-owner@venue.example' } })

    await owner.cmd('import.undo', { jobId: job.id })
    assert.equal((await owner.cmd('import.resume', { jobId: job.id })).job.state, 'undone')
    assert.deepEqual((await owner.state()).staff.map(person => person.id), [manager.id])
    assert.equal((await owner.cmd('import.journal', { jobId: job.id })).originals[0].original.base64, exportFile)
    assert.equal((await owner.cmd('import.apply', reviewed)).job.state, 'undone')
    const undonePreview = await browserForm('import.preview', { format, exportFile: new File([fixed], 'Users.csv') })
    assert.match(undonePreview, /View the existing job/)
    assert.doesNotMatch(undonePreview, /Apply reviewed import/)
  })
}
