import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run } from './harness.mjs'
import { sickFixture } from './sick-journey.mjs'
import { local } from './workforce-journey.mjs'

const iso = ms => new Date(ms).toISOString()
const localDate = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
const weekOf = ms => {
  const d = new Date(localDate(ms) + 'T00:00:00Z')
  return iso(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000).slice(0, 10)
}
const pin = row => ({ id: row.id, revision: row.revision })

const sickCalloutNow = '2026-01-09T15:00:00Z'

test('COVERAGE-001: a private call-out request deducts 7.5 hours and joins the replacement’s approved work in payroll', () => run(async h => {
  const { alex, ben, morgan, policy } = await sickFixture(h, 'CA', 15, 48, { now: sickCalloutNow })
  const history = await h.cmd('payroll.prepare', {})
  await h.cmd('payroll.export', pin(history))
  const date = '2026-01-09', start = local(date, '09:00'), end = local(date, '17:00'), week = '2026-01-05'
  for (const person of [alex, ben]) await h.cmd('availability.save', { staffId: person.id, start, end })
  const draft = await h.cmd('roster.prepare', { week, shifts: [{ staffId: alex.id, start, end, breakMinutes: 30, site: policy.site }] })
  await h.cmd('roster.publish', pin(draft))
  const shift = (await h.state()).shifts.find(x => x.rosterId === draft.id && x.status === 'published')
  const input = { calloutShiftId: shift.id, policyId: policy.id, purpose: 'illness' }
  await h.cmd('sick.request', input, alex.cookie, 404)
  await h.cmd('shift.callout', pin(shift), alex.cookie)
  await h.cmd('sick.request', input, ben.cookie, 404)
  await h.cmd('sick.request', { ...input, minutes: 480 }, alex.cookie, 400)
  const anotherCafe = await h.cmd('sickpolicy.save', { site: 'Mission', from: '2025-01-01', preset: 'CA', code: 'MISSION-SICK' })
  await h.cmd('sick.request', { ...input, policyId: anotherCafe.id }, alex.cookie, 409)
  const schedule = await h.send(`/app/schedule?week=${week}`, undefined, alex.cookie)
  assert.equal(schedule.status, 200)
  assert.match(schedule.text, /href="\/app\/time#sick-own">Request paid sick leave for a call-out/)
  const time = await h.send('/app/time', undefined, alex.cookie)
  assert.equal(time.status, 200)
  assert.match(time.text, /Called-out shift[^<]+7\.5 paid hours/)
  assert.match(time.text, /<input type="number" value="450" readonly>/)
  await h.cmd('clocklanguage.save', { language: 'es' }, alex.cookie)
  const spanishTime = await h.send('/app/time', undefined, alex.cookie)
  assert.equal(spanishTime.status, 200)
  assert.match(spanishTime.text, /Minutos pagados<input type="number" value="450" readonly>/)
  await h.cmd('clocklanguage.save', { language: 'en' }, alex.cookie)
  const balance = async () => {
    const report = await h.send('/api/lanyard/sick-balances?asOf=' + date, undefined, h.owner)
    assert.equal(report.status, 200)
    return report.value.find(b => b.staffId === alex.id && b.policyId === policy.id)
  }
  assert.equal((await balance()).balanceMinutes, 1440)

  const action = time.text.match(/action="([^"]+)"[^>]*><input type="hidden" name="calloutShiftId"/)[1].replaceAll('&amp;', '&')
  const submitted = await h.mf.dispatchFetch(h.origin + action, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams(input),
    headers: { origin: h.origin, cookie: alex.cookie, 'x-test-now': String(Date.parse(sickCalloutNow)) },
  })
  assert.ok(submitted.ok || submitted.status === 303, await submitted.text())
  const [use] = (await h.state(alex.cookie)).sickuses
  assert.deepEqual([use.calloutShiftId, use.start, use.end, use.minutes, use.status], [shift.id, start, end, 450, 'pending'])
  assert.equal((await balance()).balanceMinutes, 1440)
  await h.cmd('sick.request', input, alex.cookie, 409)
  for (const person of [ben, morgan]) {
    const state = await h.state(person.cookie)
    assert.deepEqual(state.sickCallouts, [])
    assert.deepEqual(state.sickuses, [])
    assert.ok(!state.leave.some(l => l.id === use.leaveId))
    assert.ok(!state.events.some(e => e.entityId === use.id))
  }
  const review = await h.send('/app/payroll', undefined, h.owner)
  assert.equal(review.status, 200, review.headers.get('location') ?? review.text)
  assert.match(review.text, /7\.5 hrs paid · illness<\/h3><p>From a call-out<\/p>/)
  const decision = { ...pin(use), decision: 'approved', reference: 'Reviewed call-out paid leave' }
  await h.cmd('sick.decide', decision, morgan.cookie, 403)

  const firstOffer = (await h.state(ben.cookie)).offers.find(o => o.shiftId === shift.id)
  assert.ok(firstOffer)
  const accepted = await h.cmd('cover.respond', { ...pin(firstOffer), decision: 'accepted' }, ben.cookie)
  const assigned = await h.cmd('cover.approve', pin(accepted), morgan.cookie)
  assert.equal(assigned.staffId, ben.id)
  assert.equal((await h.state()).sickuses[0].status, 'pending', 'cover approval leaves the request pending')
  const at = stamp => ({ 'x-test-now': String(Date.parse(stamp)) })
  const clock = await h.cmd('clock.in', { commandId: 'coverage-sick-in', capturedAt: start }, ben.cookie, 200, at(start))
  assert.equal(clock.shiftId, assigned.id)
  const { timesheet } = await h.cmd('clock.out', { commandId: 'coverage-sick-out', capturedAt: end, breakMinutes: 30 }, ben.cookie, 200, at(end))
  const work = await h.cmd('time.approve', pin(timesheet), morgan.cookie, 200, at(end))
  const before = await h.cmd('payroll.prepare', { ids: [work.id] }, h.owner, 200, at(end))
  assert.deepEqual(before.lines.map(l => [l.staffId, l.minutes, Boolean(l.sickLine)]), [[ben.id, 450, false]])

  await h.cmd('sick.decide', decision, h.owner, 200, at(end))
  await h.cmd('sick.decide', decision, h.owner, 409, at(end))
  const managerState = await h.state(morgan.cookie)
  assert.equal(managerState.leave.find(l => l.id === use.leaveId).reason, 'Paid leave')
  assert.deepEqual(managerState.sickuses, [])
  const after = await h.send('/api/lanyard/sick-balances?asOf=' + date, undefined, h.owner, at(end))
  assert.equal(after.status, 200)
  const remaining = after.value.find(b => b.staffId === alex.id && b.policyId === policy.id)
  assert.deepEqual([remaining.balanceMinutes, remaining.annualUsed], [990, 450])
  await h.restart()
  const batch = await h.cmd('payroll.prepare', { ids: [work.id] }, h.owner, 200, at(end))
  assert.deepEqual(batch.lines.map(l => [l.staffId, l.minutes, l.payCode ?? 'regular', l.sickUseId ?? l.timeId]).sort(),
    [[alex.id, 450, 'SICK-CA', use.id], [ben.id, 450, 'regular', work.id]].sort())
  await h.cmd('payroll.export', pin(batch), h.owner, 200, at(end))
  await h.cmd('payroll.prepare', {}, h.owner, 409, at(end))

  const nextStart = local('2026-01-12', '09:00'), nextEnd = local('2026-01-12', '17:00')
  const overnight = { staffId: alex.id, start: local('2026-01-13', '23:00'), end: local('2026-01-14', '01:00') }
  for (const person of [alex, ben]) await h.cmd('availability.save', { staffId: person.id, start: nextStart, end: nextEnd })
  await h.cmd('availability.save', overnight)
  const next = await h.cmd('roster.prepare', { week: '2026-01-12', shifts: [
    { staffId: alex.id, start: nextStart, end: nextEnd, breakMinutes: 30, site: policy.site },
    { ...overnight, breakMinutes: 0, site: policy.site },
  ] })
  await h.cmd('roster.publish', pin(next))
  const shifts = (await h.state()).shifts.filter(x => x.rosterId === next.id && x.status === 'published')
  const nightShift = shifts.find(x => x.start === overnight.start)
  await h.cmd('shift.callout', pin(nightShift), alex.cookie)
  const nightRequest = await h.cmd('sick.request', { ...input, calloutShiftId: nightShift.id }, alex.cookie, 400)
  assert.match(nightRequest.error, /one venue date/)
  assert.ok(!(await h.state(alex.cookie)).sickCallouts.some(x => x.shiftId === nightShift.id))
  const nextShift = shifts.find(x => x.start === nextStart)
  await h.cmd('shift.callout', pin(nextShift), alex.cookie)
  const nextUse = await h.cmd('sick.request', { ...input, calloutShiftId: nextShift.id }, alex.cookie)
  const nextApproved = await h.cmd('sick.decide', { ...pin(nextUse), decision: 'approved', reference: 'Reviewed second call-out' })
  const uncovered = await h.state()
  assert.equal(uncovered.shifts.find(x => x.id === nextShift.id).staffId, alex.id, 'leave approval leaves the coverage assignment alone')
  const offer = (await h.state(ben.cookie)).offers.find(o => o.shiftId === nextShift.id)
  assert.ok(offer)
  const acceptedAfterLeave = await h.cmd('cover.respond', { ...pin(offer), decision: 'accepted' }, ben.cookie)
  const coveredAfterLeave = await h.cmd('cover.approve', pin(acceptedAfterLeave), morgan.cookie)
  assert.equal(coveredAfterLeave.staffId, ben.id, 'the original offer stays valid after leave approval')

  const increase = await h.cmd('sick.correct', { ...pin(nextApproved), minutes: 480, reason: 'Test the paid shift limit' }, h.owner, 400)
  assert.match(increase.error, /exceed the called-out shift/)
  const callerWork = await h.cmd('time.prepare', { staffId: alex.id, start: nextStart, end: local('2026-01-12', '10:00'), breakMinutes: 0, reason: 'Caller worked before leaving' }, morgan.cookie, 200, at(nextEnd))
  const blocked = await h.cmd('time.approve', pin(callerWork), morgan.cookie, 409, at(nextEnd))
  assert.match(blocked.error, /Approved leave overlaps this time/)
  const reversed = await h.cmd('sick.correct', { ...pin(nextApproved), minutes: 0, reason: 'Caller worked part of the shift' })
  await h.cmd('time.approve', pin(callerWork), morgan.cookie, 200, at(nextEnd))
  const restore = await h.cmd('sick.correct', { ...pin(reversed), minutes: 450, reason: 'Test approved work overlap' }, h.owner, 409, at(nextEnd))
  assert.match(restore.error, /Approved work overlaps the call-out/)
}, { now: sickCalloutNow }))

test('COVER-003 / SCHEDULE-001: preferred in-app offers expire; exact approvals retain assignments and history through a scoped no-show reoffer until a real clock verifies coverage', () => run(async h => {
  const ana = await h.person('Ana'), ben = await h.person('Ben'), zoe = await h.person('Zoe'), cy = await h.person('Cy')
  const priya = await h.person('Priya', 'manager'), omar = await h.person('Omar', 'manager')
  for (const p of [ana, ben, zoe, cy, priya, omar]) {
    await h.cmd('staff.save', { ...pin(p), name: p.name, email: p.email, payrollId: p.payrollId, role: p.role, active: true,
      position: p.role === 'manager' ? 'Manager' : 'Barista', site: p === omar ? 'Mission' : 'Ocean Beach', hourlyRate: p === zoe ? '24.00' : '20.00' })
  }
  const now = Date.now(), nextMonday = Date.parse(weekOf(now) + 'T18:00:00Z') + 7 * 86400000
  for (const p of [ana, ben, zoe]) await h.cmd('availability.save', { staffId: p.id, start: iso(now - 2 * 86400000), end: iso(nextMonday + 8 * 86400000) })
  await h.cmd('pattern.save', { staffId: zoe.id, from: localDate(now - 2 * 86400000), blocks: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `${d} preferred 00:00-24:00`).join('\n') }, priya.cookie)
  const publish = async inputs => {
    const draft = await h.cmd('roster.prepare', { week: weekOf(Date.parse(inputs[0].start)), shifts: inputs }, priya.cookie)
    assert.deepEqual(draft.conflicts, [])
    await h.cmd('roster.publish', pin(draft), priya.cookie)
    return (await h.state()).shifts.filter(x => x.rosterId === draft.id && x.status === 'published')
  }
  const read = async (asOf, cookie = priya.cookie, status = 200, site = '') => {
    const q = new URLSearchParams({ ...(asOf ? { asOf } : {}), ...(site ? { site } : {}) })
    const response = await h.send('/api/lanyard/coverage?' + q, undefined, cookie)
    assert.equal(response.status, status, response.text)
    return response.value.rows
  }
  const future = await publish([0, 1].map(day => ({ staffId: ana.id, start: iso(nextMonday + day * 86400000), end: iso(nextMonday + day * 86400000 + 3 * 3600000), breakMinutes: 0 })))
  const callout = { ...pin(future[0]), note: 'Cannot make this shift' }
  const receipt = await h.cmd('shift.callout', callout, ana.cookie)
  assert.deepEqual(receipt.offers, [])
  assert.deepEqual(receipt.shift.callout, { staffId: ana.id, note: callout.note, at: receipt.shift.callout.at, covered: false })
  const called = {
    shift: (await h.state(priya.cookie)).shifts.find(x => x.id === receipt.shift.id),
    offers: (await read()).find(c => c.shiftId === receipt.shift.id).offers,
  }
  assert.ok(Date.parse(called.shift.start) > Date.now(), 'absence was reported before the shift')
  assert.deepEqual(called.shift.callout.qualified.map(f => f.staffId), [zoe.id, ben.id])
  assert.deepEqual(called.offers.map(o => o.staffId).sort(), [zoe.id, ben.id].sort())
  assert.ok(called.shift.callout.leftOut.some(f => f.staffId === cy.id && f.reason === 'unavailable'))
  assert.ok(called.offers.every(o => o.shiftRevision === called.shift.revision && o.expiresAt === called.shift.end))
  const offered = called.offers.find(o => o.staffId === zoe.id)
  assert.ok((await h.state(zoe.cookie)).offers.some(o => o.id === offered.id), 'the employee received the real in-app offer')
  const yes = await h.cmd('cover.respond', { ...pin(offered), decision: 'accepted' }, zoe.cookie)
  const waiting = (await read()).find(c => c.shiftId === called.shift.id)
  assert.deepEqual([waiting.status, waiting.actionable, waiting.staffId], ['waiting', true, ana.id])
  assert.ok(waiting.exception.managerStaffIds.includes(priya.id))
  assert.equal(waiting.notice.offers.find(o => o.offerId === yes.id).acknowledgedAt, yes.respondedAt)
  assert.ok(waiting.offers.find(o => o.id === yes.id).cost.differenceCents > 0, 'manager sees the replacement wage difference')
  assert.equal(waiting.clock, null)
  const expired = (await read(called.shift.end)).find(c => c.shiftId === called.shift.id)
  assert.deepEqual([expired.status, expired.actionable, expired.clock], ['expired', false, null])
  assert.ok(expired.offers.every(o => o.status === 'expired'), 'both unanswered and accepted but unapproved offers expire')
  await read(undefined, ana.cookie, 403)
  assert.deepEqual(await read(undefined, omar.cookie), [])
  const foreign = await h.state(omar.cookie)
  assert.ok(foreign.offers.every(o => o.shiftId !== called.shift.id))
  for (const shift of foreign.shifts.filter(x => x.id === called.shift.id)) {
    for (const field of ['note', 'qualified', 'leftOut']) assert.equal(shift.callout[field], undefined)
  }
  const foreignSchedule = await h.send(`/app/schedule?week=${weekOf(nextMonday)}&site=Ocean%20Beach`, undefined, omar.cookie)
  assert.doesNotMatch(foreignSchedule.text, /Replacement offers|Cannot make this shift/)
  assert.deepEqual(await read(undefined, priya.cookie, 200, 'Mission'), [])
  assert.ok((await read(undefined, h.owner, 200, 'Ocean Beach')).some(c => c.shiftId === called.shift.id))

  const second = await h.cmd('shift.callout', pin(future[1]), priya.cookie)
  assert.deepEqual(second.offers.map(o => o.staffId), [zoe.id, ben.id])
  const secondOffer = second.offers[0]
  const secondYes = await h.cmd('cover.respond', { ...pin(secondOffer), decision: 'accepted' }, zoe.cookie)
  await h.cmd('cover.approve', pin(secondYes), omar.cookie, 403)
  const assigned = await h.cmd('cover.approve', pin(secondYes), priya.cookie)
  assert.equal(assigned.staffId, zoe.id)
  const confirmation = await h.cmd('shift.confirm', pin(assigned), zoe.cookie)
  assert.deepEqual(confirmation.callout, { at: second.shift.callout.at, covered: true })
  assert.equal((await read()).find(c => c.shiftId === assigned.id).status, 'assigned')

  // An already-running service exercises the actual configured no-show point;
  // asOf is only a reporting input and never changes application command time.
  const start = Math.floor(Date.now() / 60000) * 60000 - 3600000
  const [running] = await publish([{ staffId: ana.id, start: iso(start), end: iso(start + 4 * 3600000), breakMinutes: 0 }])
  await h.cmd('attendrule.save', { site: 'Ocean Beach', graceMinutes: 1, noShowMinutes: 5 })
  const absence = await h.cmd('shift.callout', { ...pin(running) }, ana.cookie)
  const firstOffer = (await h.state(zoe.cookie)).offers.find(o => o.shiftId === absence.shift.id)
  const firstYes = await h.cmd('cover.respond', { ...pin(firstOffer), decision: 'accepted' }, zoe.cookie)
  const firstAssignment = await h.cmd('cover.approve', pin(firstYes), priya.cookie)
  const reopened = (await read()).find(c => c.shiftId === running.id)
  assert.deepEqual([reopened.status, reopened.actionable, reopened.staffId, reopened.clock], ['reopened', true, zoe.id, null])
  assert.equal(reopened.reopenedAt, reopened.noShowAt)
  const reviewInput={week:weekOf(start),shifts:[{staffId:firstAssignment.staffId,start:running.start,end:running.end,breakMinutes:running.breakMinutes,site:'Ocean Beach'}]}
  const review=await h.send('/api/lanyard/schedule/review',reviewInput,priya.cookie)
  assert.equal(review.status,200);assert.ok(review.value.gaps.some(g=>g.id===running.id),'SCHEDULE-001 keeps replacement no-show gaps visible before publication')
  const page = await h.send(`/app/schedule?week=${weekOf(start)}&site=Ocean%20Beach`, undefined, priya.cookie)
  assert.equal(page.status, 200)
  assert.match(page.text, /name=cover.reopen/)
  await h.cmd('cover.reopen', pin(firstAssignment), omar.cookie, 403)
  await h.cmd('cover.reopen', pin(firstAssignment), ana.cookie, 403)
  const reoffer = await h.cmd('cover.reopen', pin(firstAssignment), priya.cookie)
  assert.equal(reoffer.shift.staffId, zoe.id, 'outreach retains the assigned replacement')
  assert.deepEqual(reoffer.offers.map(o => o.staffId), [ben.id], 'the original caller and current replacement are excluded')
  const benYes = await h.cmd('cover.respond', { ...pin(reoffer.offers[0]), decision: 'accepted' }, ben.cookie)
  // A revision change after acceptance invalidates the exact offered assignment.
  const changed = await h.cmd('shift.confirm', pin(reoffer.shift), zoe.cookie)
  await h.cmd('cover.approve', pin(benYes), priya.cookie, 409)
  assert.equal((await h.state()).shifts.find(x => x.id === running.id).staffId, zoe.id)
  const fresh = await h.cmd('cover.reopen', pin(changed), priya.cookie)
  const freshYes = await h.cmd('cover.respond', { ...pin(fresh.offers[0]), decision: 'accepted' }, ben.cookie)
  const finalAssignment = await h.cmd('cover.approve', pin(freshYes), priya.cookie)
  assert.equal(finalAssignment.staffId, ben.id)
  assert.equal((await read()).find(c => c.shiftId === running.id).clock, null)
  const clock = await h.cmd('clock.in', { commandId: 'coverage-ben-clock', capturedAt: iso(Date.now() - 1000) }, ben.cookie)
  const verified = (await read()).find(c => c.shiftId === running.id)
  assert.deepEqual([verified.status, verified.actionable, verified.clock.clockId], ['verified', false, clock.id])
  assert.deepEqual(verified.approvals.map(a => a.staffId), [zoe.id, ben.id])
  const afterClock=await h.send('/api/lanyard/schedule/review',{...reviewInput,shifts:reviewInput.shifts.map(x=>({...x,staffId:ben.id}))},priya.cookie)
  assert.ok(!afterClock.value.gaps.some(g=>g.id===running.id),'SCHEDULE-001 clears that gap only after real coverage evidence')
  assert.equal(verified.offers.find(o => o.id === firstYes.id).status, 'approved', 'the prior approval remains intact')
  const history=(await h.send(`/api/lanyard/shifts/${running.id}/history`,undefined,zoe.cookie)).value
  assert.deepEqual(history.events.filter(e=>e.action==='covered').map(e=>e.staffId),[zoe.id,ben.id])
  assert.ok((await h.state(priya.cookie)).coverageCases.some(c => c.shiftId === running.id && c.status === 'verified'))

  // This short real shift ends while the test waits. Command time stays native,
  // so expiry refusal exercises the same production door as an employee would.
  await h.cmd('availability.save', { staffId: cy.id, start: iso(now - 3600000), end: iso(now + 86400000) })
  const expiryNow = Date.now(), end = iso(expiryNow + 5000)
  const [short] = await publish([{ staffId: ana.id, start: iso(expiryNow - 55000), end, breakMinutes: 0 }])
  const expiring = await h.cmd('shift.callout', pin(short), priya.cookie)
  const acceptedBeforeEnd = await h.cmd('cover.respond', { ...pin(expiring.offers.find(o => o.staffId === zoe.id)), decision: 'accepted' }, zoe.cookie)
  await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(end) - Date.now() + 25)))
  await h.cmd('cover.respond', { ...pin(expiring.offers.find(o => o.staffId === cy.id)), decision: 'accepted' }, cy.cookie, 409)
  await h.cmd('cover.approve', pin(acceptedBeforeEnd), priya.cookie, 409)
  const ended = (await read()).find(c => c.shiftId === short.id)
  assert.deepEqual([ended.status, ended.actionable, ended.clock], ['expired', false, null])
  assert.ok(ended.offers.every(o => o.status === 'expired'))
}))

test('COVER-003: work recorded at another cafe excludes candidates and invalidates an accepted offer before approval', () => run(async h => {
  const week = '2026-12-07', east = 'Ocean Beach', west = 'North Park'
  const caller = await h.person('Caller'), andrea = await h.person('Andrea'), zoe = await h.person('Zoe')
  const ben = await h.person('Ben'), kai = await h.person('Kai'), mia = await h.person('Mia'), ren = await h.person('Ren')
  const priya = await h.person('Priya', 'manager')
  const at = (day, time) => `2026-12-${String(day).padStart(2, '0')}T${time}:00.000Z`
  await h.cmd('settings.save', { timezone: 'UTC' })
  for (const p of [caller, andrea, zoe, ben, kai, mia, ren, priya]) {
    await h.cmd('staff.save', { ...pin(p), name: p.name, email: p.email, payrollId: p.payrollId, role: p.role, active: true,
      position: p === priya ? 'Manager' : 'Barista', site: p === ren ? west : east, hourlyRate: '20.00' })
    if (p !== priya) await h.cmd('availability.save', { staffId: p.id, start: at(7, '00:00'), end: at(14, '00:00') })
  }
  for (const [site, minimumRestMinutes] of [[east, 0], [west, 600]]) {
    await h.cmd('policy.save', { site, preset: 'federal', from: week, minimumRestMinutes, reviewReason: 'Reviewed cafe hours and minimum rest' })
  }
  const location = async (name, site) => {
    const business = await h.cmd('organization.business.save', { name })
    return h.cmd('organization.location.save', { name: site, site, timezone: 'UTC', businessId: business.id })
  }
  await location('East business', east)
  const westLocation = await location('West business', west)
  await h.cmd('organization.member.save', { staffId: ren.id, locationIds: [westLocation.id], departmentIds: [] })
  const shift = (p, site, day, start, end) => ({ staffId: p.id, site, start: at(day, start), end: at(day, end), breakMinutes: 0 })
  const record = (p, day, start, end) => h.cmd('time.prepare', { ...shift(p, west, day, start, end), reason: 'Recorded work at North Park' })
  const draft = await h.cmd('roster.prepare', { week, shifts: [
    shift(caller, east, 11, '19:00', '23:00'), shift(andrea, west, 13, '08:00', '13:00'), shift(zoe, west, 13, '08:00', '15:00'),
  ] })
  assert.deepEqual(draft.conflicts, [])
  await h.cmd('roster.publish', pin(draft))
  for (const day of [7, 8, 9, 10]) {
    await h.cmd('time.approve', pin(await record(andrea, day, '08:00', '16:00')))
    await h.cmd('time.approve', pin(await record(zoe, day, '08:00', '15:00')))
    await record(mia, day, '08:00', '16:00')
  }
  await h.cmd('time.approve', pin(await record(ben, 9, '08:00', '17:00')))
  await record(kai, 11, '15:00', '17:00')
  await h.cmd('clock.in', { commandId: 'net-work-start', capturedAt: at(11, '13:30') }, mia.cookie)
  await h.cmd('clock.breakStart', { commandId: 'net-work-meal-start', kind: 'meal', capturedAt: at(11, '16:00') }, mia.cookie)
  await h.cmd('clock.breakEnd', { commandId: 'net-work-meal-end', capturedAt: at(11, '16:30') }, mia.cookie)

  const target = (await h.state()).shifts.find(x => x.staffId === caller.id && x.status === 'published')
  const called = await h.cmd('shift.callout', pin(target), priya.cookie)
  assert.deepEqual(called.offers.map(o => [o.staffId, o.before, o.after]), [
    [ben.id, 9 * 60, 13 * 60], [zoe.id, 35 * 60, 39 * 60], [mia.id, 36 * 60, 40 * 60],
  ])
  assert.deepEqual(called.shift.callout.leftOut.map(f => [f.staffId, f.reason, f.before, f.after]), [
    [andrea.id, 'overtime', 37 * 60, 41 * 60], [kai.id, 'minimum rest', 2 * 60, 6 * 60],
  ])
  assert.equal((await h.state(andrea.cookie)).offers.length, 0)
  assert.equal((await h.state(ren.cookie)).offers.length, 0)
  const schedule = cookie => h.send(`/app/schedule?week=${week}&site=Ocean%20Beach`, undefined, cookie)
  const employeePage = await schedule(zoe.cookie)
  assert.equal(employeePage.status, 200)
  assert.match(employeePage.text, /Projected weekly hours at offer: 35\.0 → 39\.0/)
  const accepted = await h.cmd('cover.respond', { ...pin(called.offers[1]), decision: 'accepted' }, zoe.cookie)
  const initialPage = await schedule(priya.cookie)
  assert.equal(initialPage.status, 200)
  assert.match(initialPage.text, /Andrea<\/strong> · overtime · 41\.0 projected hrs/)
  assert.match(initialPage.text, /Kai<\/strong> · minimum rest/)
  assert.match(initialPage.text, /Approve Zoe/)

  const later = await record(zoe, 11, '07:00', '09:00')
  assert.equal(later.status, 'submitted', 'newly submitted work already counts in the projection')
  const before = await h.state()
  const refusal = await h.cmd('cover.approve', pin(accepted), priya.cookie, 409)
  assert.match(refusal.error, /No longer qualified: overtime/)
  const after = await h.state()
  for (const key of ['version', 'shifts', 'offers', 'events']) assert.deepEqual(after[key], before[key])
  const coverage = await h.send('/api/lanyard/coverage', undefined, priya.cookie)
  assert.equal(coverage.status, 200)
  const review = coverage.value.rows.find(c => c.shiftId === target.id).offers.find(o => o.id === accepted.id)
  assert.equal(review.status, 'accepted')
  assert.deepEqual([review.eligibility.before, review.eligibility.after, review.eligibility.reason, review.cost.overtimeMinutes], [37 * 60, 41 * 60, 'overtime', 60])
  const changedPage = await schedule(priya.cookie)
  assert.equal(changedPage.status, 200)
  assert.match(changedPage.text, /37\.0 → 41\.0/)
  assert.match(changedPage.text, /No longer qualified: overtime/)
  assert.doesNotMatch(changedPage.text, /Approve Zoe/)

  const other = await h.cmd('cover.respond', { ...pin(called.offers[0]), decision: 'accepted' }, ben.cookie)
  assert.equal((await h.cmd('cover.approve', pin(other), priya.cookie)).staffId, ben.id)
  const level = await h.cmd('access.level.save', { name: 'Draft editor', permissions: ['draft.edit'], site: east })
  await h.cmd('access.grant', { staffId: priya.id, levelId: level.id, site: east })
  assert.equal((await h.send('/api/lanyard/coverage', undefined, priya.cookie)).status, 403)
  assert.deepEqual((await h.state(priya.cookie)).coverageCases, [])
}, { now: '2026-12-11T18:00:00.000Z' }))

test('COVER-003: a Sunday replacement cannot create a seventh workday at another cafe on Monday', () => run(async h => {
  const caller = await h.person('Caller'), replacement = await h.person('Replacement')
  const east = 'East cafe', west = 'West cafe'
  const at = (day, hour) => `2026-12-${String(day).padStart(2, '0')}T${hour}:00:00.000Z`
  await h.cmd('settings.save', { timezone: 'UTC' })
  for (const p of [caller, replacement]) await h.cmd('availability.save', { staffId: p.id, start: at(7, '00'), end: at(15, '00') })
  await h.cmd('policy.save', { site: west, preset: 'IL', from: '2026-12-07', reviewReason: 'Reviewed weekly day of rest at West cafe' })
  const shift = (p, site, day) => ({ staffId: p.id, site, start: at(day, '16'), end: at(day, '17'), breakMinutes: 0 })
  const publish = async (week, shifts) => {
    const draft = await h.cmd('roster.prepare', { week, shifts })
    assert.deepEqual(draft.conflicts, [])
    await h.cmd('roster.publish', pin(draft))
  }
  await publish('2026-12-07', [...[8, 9, 10, 11, 12].map(day => shift(replacement, west, day)), shift(caller, east, 13)])
  await publish('2026-12-14', [shift(replacement, west, 14)])
  const target = (await h.state()).shifts.find(x => x.staffId === caller.id && x.status === 'published')
  const called = await h.cmd('shift.callout', pin(target))
  assert.deepEqual(called.shift.callout.leftOut.map(f => [f.staffId, f.reason, f.after]), [[replacement.id, 'minimum rest', 360]])
  assert.deepEqual(called.offers, [])
}, { now: '2026-12-07T12:00:00.000Z' }))
