import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { run } from '../../tests/harness.mjs'
import branding from './branding.json' with { type: 'json' }
import logbook from './logbook.config.json' with { type: 'json' }

const now = '2026-10-13T17:00:00Z'

test('Juniper Legal uses its brand, exports a hearing coverage entry and reviews unscheduled time', () => run(async h => {
  assert.match((await h.send('/')).text, /Juniper Legal/)
  assert.match((await h.send('/signin')).text, /Juniper Legal/)
  await h.finishSetup()
  const submit = async (name, page, fields, cookie) => {
    const form = new FormData()
    for (const [field, value] of Object.entries(fields)) form.set(field, value)
    const encoded = new Response(form)
    const saved = await h.mf.dispatchFetch(h.origin + '/app/action?' + new URLSearchParams({ name, returnTo: page }), {
      method: 'POST',
      headers: { origin: h.origin, cookie, 'content-type': encoded.headers.get('content-type'), 'x-test-now': String(Date.parse(now)) },
      body: await encoded.arrayBuffer(),
    })
    assert.equal((await saved.text()).match(/role="(?:alert|status)">([^<]*)/)?.[1], 'Saved.')
  }
  const people = (await h.send('/app/people', undefined, h.owner)).text
  assert.match(people, /<option value="America\/Toronto"[^>]*>Eastern \(Toronto\)<\/option>/)
  await submit('settings.save', '/app/people', { timezone: 'America/Toronto' }, h.owner)
  assert.equal((await h.state()).settings.timezone, 'America/Toronto')
  const place = async (name, role, site = 'Toronto Office') => {
    const person = await h.person(name, role)
    await h.cmd('staff.save', {
      id: person.id, revision: person.revision, name: person.name, email: person.email,
      payrollId: person.payrollId, role, active: true, site,
    })
    return person
  }
  const manager = await place('Priya', 'manager')
  const other = await place('Morgan', 'manager', 'Other Office')
  const employee = await place('Nora', 'staff')
  const rule = JSON.parse(await readFile(new URL('./clock-rule.json', import.meta.url), 'utf8'))
  await h.cmd('clockrule.save', rule, manager.cookie, 403)
  await submit('clockrule.save', '/app/people', rule, h.owner)

  const app = await h.send('/app/time', undefined, manager.cookie)
  assert.equal(app.status, 200)
  assert.match(app.text, /<title>Time · Juniper Legal<\/title>/)
  assert.match(app.text, /--rer-brand-accent:#244C43/)
  assert.match(app.text, /Office handover log/)
  assert.match(app.text, /Leave client names and case details/)
  assert.match(app.text, /<select name="site"><option value="Toronto Office" selected>Toronto Office<\/option><\/select>/)
  assert.match(app.text, /<select name="category">[^<]*(?:<option[^>]*>[^<]*<\/option>)*<option value="hearing-coverage"[^>]*>Hearing coverage<\/option>/)

  const date = '2026-10-13'
  const entry = { site: rule.site, date, category: 'hearing-coverage', text: 'Litigation team confirmed afternoon intake coverage.' }
  await h.cmd('log.save', { ...entry, category: 'unknown' }, manager.cookie, 400)
  await h.cmd('log.save', { ...entry, category: 'staffing', text: 'Reviewed desk roster.' }, manager.cookie)
  await submit('log.save', '/app/time', entry, manager.cookie)
  const listed = (await h.state(manager.cookie)).logbook.find(row => row.category === entry.category)
  assert.equal(listed.text, entry.text)
  const searchPath = '/api/lanyard/logbook?category=hearing-coverage&month=2026-10'
  const exportPath = '/api/lanyard/logbook/' + listed.id + '/export'
  await h.restart()
  assert.deepEqual((await h.send(searchPath, undefined, manager.cookie)).value.map(row => row.id), [listed.id])
  assert.deepEqual((await h.send(searchPath, undefined, other.cookie)).value, [])
  assert.equal((await h.send(exportPath, undefined, other.cookie)).status, 404)
  assert.equal((await h.send(exportPath, undefined, employee.cookie)).status, 404)
  const filtered = (await h.send('/app/time?logcat=hearing-coverage&logmonth=2026-10', undefined, manager.cookie)).text
  assert.match(filtered, /Toronto Office · Hearing coverage/)
  assert.match(filtered, /Export entry/)
  assert.doesNotMatch(filtered, /Reviewed desk roster/)
  const exported = await h.send(exportPath, undefined, manager.cookie)
  assert.equal(exported.status, 200)
  assert.match(exported.headers.get('content-disposition'), /lanyard-hearing-coverage-/)
  assert.match(exported.text, /Juniper Legal · Office handover log\r\nCategory: Hearing coverage\r\nOffice: Toronto Office/)
  assert.ok(exported.text.includes(entry.text))

  await h.cmd('clock.in', { commandId: 'juniper-in', capturedAt: date + 'T13:00:00Z' }, employee.cookie)
  const { timesheet } = await h.cmd('clock.out', { commandId: 'juniper-out', capturedAt: date + 'T16:00:00Z', breakMinutes: 0 }, employee.cookie)
  assert.deepEqual(timesheet.exceptions, ['unscheduled punch'])
  const approval = { id: timesheet.id, revision: timesheet.revision }
  const bulk = await h.cmd('time.approveMany', { items: [approval] }, manager.cookie)
  assert.deepEqual(bulk.approved, [])
  assert.equal(bulk.skipped[0].reason, 'Exception: unscheduled punch')
  assert.equal((await h.cmd('time.approve', approval, manager.cookie)).exportMinutes, 180)
}, { now, customization: { branding, logbook } }))
