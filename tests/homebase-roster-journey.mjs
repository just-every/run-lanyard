import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { harness, run } from './harness.mjs'

export async function homebaseRosterJourney() {
  const csv = await readFile(new URL('./fixtures/homebase-roster.csv', import.meta.url), 'utf8')
  const bytes = Buffer.from('\uFEFF' + csv.replaceAll('\n', '\r\n'), 'utf8')
  const fileData = bytes.toString('base64')
  await run(async company => {
    const other = await harness({ auth: { OWNER_EMAIL: 'owner@other.example' } })
    try {
      await company.finishSetup()
      await other.finishSetup()
      const manager = await company.person('Manager', 'manager')
      const page = await company.send('/app/import', undefined, company.owner)
      assert.match(page.text, /Import from Homebase/)
      assert.doesNotMatch((await company.send('/app/import', undefined, manager.cookie)).text, /Import from Homebase/)
      await company.cmd('import.homebase.preview', { fileData }, manager.cookie, 403)
      await company.cmd('import.homebase.preview', { fileData }, '', 401)
      await other.cmd('import.homebase.preview', { fileData }, company.owner, 401)

      const previewForm = new FormData()
      previewForm.set('fileData', new Blob([bytes], { type: 'text/csv' }), 'Team Roster.csv')
      const submit = async (name, form) => {
        const encoded = new Response(form)
        return company.mf.dispatchFetch(`${company.origin}/app/action?name=${name}&returnTo=%2Fapp%2Fimport`, {
          method: 'POST',
          headers: { origin: company.origin, cookie: company.owner, 'content-type': encoded.headers.get('content-type') },
          body: await encoded.arrayBuffer(),
        })
      }
      const previewPage = await submit('import.homebase.preview', previewForm)
      const html = (await previewPage.text()).split('<main id="main"')[1] ?? ''
      assert.equal(previewPage.status, 200)
      assert.equal(html.match(/role="alert">([^<]+)/)?.[1], undefined)
      assert.match(html, /Warning on line 16.*Duplicate of line 2/)
      assert.match(html, /Anaïs Rivera, Jr\./)
      for (const header of ['Mobile Phone', 'Role(s)', 'Hire Date']) {
        assert.ok(html.includes(`<td>${header}</td><td>Kept in original CSV only</td>`))
      }
      assert.ok(html.includes('<td>Employee ID</td><td>Source identity</td>'))
      const fingerprint = html.match(/name="fingerprint" value="([a-f0-9]+)"/)?.[1]
      assert.ok(fingerprint)
      assert.ok(html.includes(`name="fileData" value="${fileData}"`))
      assert.equal((await company.state()).staff.length, 1)
      assert.deepEqual((await company.state()).importJobs, [])

      const invalidFile = Buffer.from(csv
        + 'Mira,Francis,,415-555-0118,Baker,05/06/2025,1113,00093\n'
        + 'Moe,Singh,moe@example.test,,Barista,05/06/2025,1114,00081\n'
        + 'Truncated,Row,short@example.test\n').toString('base64')
      const invalid = await company.cmd('import.homebase.preview', { fileData: invalidFile })
      assert.deepEqual(invalid.diagnostics.slice(1).map(issue => [issue.location.row, issue.message]), [
        [17, 'Enter a valid email address.'],
        [18, 'Staff ID, email or payroll ID conflicts with line 2.'],
        [19, 'Expected 8 columns and found 3.'],
      ])
      assert.equal(invalid.fingerprint, undefined)
      await company.cmd('import.homebase.apply', { fileData: invalidFile, fingerprint }, company.owner, 422)
      await company.cmd('import.homebase.apply', { fileData: bytes.subarray(3).toString('base64'), fingerprint }, company.owner, 409)
      await other.cmd('import.homebase.apply', { fileData, fingerprint }, other.owner, 409)
      assert.deepEqual((await other.state()).staff, [])
      assert.deepEqual((await company.state()).importJobs, [])

      const mailCount = company.mailbox.length
      const applyForm = new FormData()
      applyForm.set('fileData', fileData)
      applyForm.set('fingerprint', fingerprint)
      const applied = await submit('import.homebase.apply', applyForm)
      assert.equal(applied.status, 200)
      assert.equal((await applied.text()).match(/role="alert">([^<]+)/)?.[1], undefined)
      let [job] = (await company.state()).importJobs
      assert.equal(job.state, 'applying')
      while (job.state === 'applying') ({ job } = await company.cmd('import.resume', { jobId: job.id }))
      assert.equal(job.state, 'completed')

      const state = await company.state()
      const team = state.staff.filter(person => person.id !== manager.id)
      assert.equal(team.length, 12)
      assert.ok(team.every(person => !person.active && person.role === 'staff'))
      assert.equal(company.mailbox.length, mailCount)
      assert.equal(team.find(person => person.email === 'anais@example.test').payrollId, '00081')
      assert.equal(team.find(person => person.email === 'jae@example.test').name, 'Jae "JJ" Park')
      assert.equal(team.find(person => person.email === 'jae@example.test').payrollId, null)
      assert.equal(team.find(person => person.email === 'marisol@example.test').name, 'Marisol')
      assert.equal(team.find(person => person.email === 'mei@example.test').name, 'Mei 陳')
      assert.deepEqual(state.employment.map(record => record.staffId), [manager.id])

      const journal = await company.cmd('import.journal', { jobId: job.id })
      assert.equal(journal.originals[0].name, 'homebase-roster.csv')
      assert.equal(journal.originals[0].original.base64, fileData)
      assert.deepEqual(journal.homebaseColumns.filter(column => !column.target).map(column => column.label), [
        'Mobile Phone', 'Role(s)', 'Hire Date',
      ])
      const journalForm = new FormData()
      journalForm.set('jobId', job.id)
      const journalPage = await submit('import.journal', journalForm)
      assert.equal(journalPage.status, 200)
      assert.match(journalPage.headers.get('cache-control'), /no-store/)
      assert.ok((await journalPage.text()).includes(`download="homebase-roster.csv" href="data:text/csv;base64,${fileData}"`))
      await company.cmd('import.journal', { jobId: job.id }, manager.cookie, 403)
      await other.cmd('import.journal', { jobId: job.id }, other.owner, 404)
      await other.cmd('import.undo', { jobId: job.id }, other.owner, 404)
      const repeatPreview = await company.cmd('import.homebase.preview', { fileData })
      const repeatApply = await company.cmd('import.homebase.apply', { fileData, fingerprint })
      assert.equal(repeatPreview.job.id, job.id)
      assert.equal(repeatApply.job.id, job.id)
      const repeated = await submit('import.homebase.preview', previewForm)
      assert.ok((await repeated.text()).includes('View Homebase journal'))
      assert.equal((await company.state()).staff.length, 13)
      assert.equal((await company.state()).importJobs.length, 1)
      assert.deepEqual((await other.state()).importJobs, [])
      assert.deepEqual((await other.state()).staff, [])

      const changedFile = Buffer.from(csv.replaceAll('Anaïs', 'Anaïs Marie')).toString('base64')
      const changed = await company.cmd('import.homebase.preview', { fileData: changedFile })
      assert.ok(changed.conflicts.length)
      await company.cmd('import.homebase.apply', { fileData: changedFile, fingerprint: changed.fingerprint }, company.owner, 409)
      assert.equal((await company.state()).importJobs.length, 1)
      const edited = team.find(person => person.email === 'anais@example.test')
      await company.cmd('staff.save', {
        id: edited.id, revision: edited.revision, name: 'Reviewed by owner', email: edited.email,
        payrollId: edited.payrollId, role: 'staff', active: false,
      })
      const undo = await company.cmd('import.undo', { jobId: job.id })
      job = undo.job
      while (job.state === 'undoing') ({ job } = await company.cmd('import.resume', { jobId: job.id }))
      assert.equal(job.state, 'undone')
      const after = await company.state()
      assert.deepEqual(after.staff.map(person => person.id).sort(), [manager.id, edited.id].sort())
      assert.equal(after.staff.find(person => person.id === edited.id).name, 'Reviewed by owner')
      const importEvents = actions => after.events.filter(event => actions.includes(event.action) && event.actorRole === 'owner' && event.at)
        .map(event => event.entityId).sort()
      assert.deepEqual(importEvents(['import.homebase.apply', 'import.resume', 'import.undo']),
        [...team.map(person => person.id), ...team.filter(person => person.id !== edited.id).map(person => person.id)].sort())
      const afterUndo = await company.cmd('import.journal', { jobId: job.id })
      assert.deepEqual(afterUndo.originals, journal.originals)

      const secondFile = Buffer.from('Name,Email\nRae,rae@example.test\n').toString('base64')
      const secondPreview = await company.cmd('import.homebase.preview', { fileData: secondFile })
      const applySecondFile = () => company.cmd('import.homebase.apply', { fileData: secondFile, fingerprint: secondPreview.fingerprint })
      const [firstSubmit, secondSubmit] = await Promise.all([applySecondFile(), applySecondFile()])
      assert.equal(firstSubmit.job.id, secondSubmit.job.id)
      assert.equal((await company.state()).staff.filter(person => person.email === 'rae@example.test').length, 1)
    } finally {
      await other.close()
    }
  })
}
