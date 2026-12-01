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
  const { offers } = await h.cmd('shift.callout', pin(shift), alex.cookie)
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

  const accepted = await h.cmd('cover.respond', { ...pin(offers.find(o => o.staffId === ben.id)), decision: 'accepted' }, ben.cookie)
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
  const waiting = await h.cmd('shift.callout', pin(nextShift), alex.cookie)
  const nextUse = await h.cmd('sick.request', { ...input, calloutShiftId: nextShift.id }, alex.cookie)
  const nextApproved = await h.cmd('sick.decide', { ...pin(nextUse), decision: 'approved', reference: 'Reviewed second call-out' })
  const uncovered = await h.state()
  assert.equal(uncovered.shifts.find(x => x.id === nextShift.id).staffId, alex.id, 'leave approval leaves the coverage assignment alone')
  const offer = waiting.offers.find(o => o.staffId === ben.id)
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
  const called = await h.cmd('shift.callout', { ...pin(future[0]), note: 'Cannot make this shift' }, ana.cookie)
  assert.ok(Date.parse(called.shift.start) > Date.now(), 'absence was reported before the shift')
  assert.deepEqual(called.shift.callout.qualified.map(f => f.staffId), [zoe.id, ben.id])
  assert.deepEqual(called.offers.map(o => o.staffId), [zoe.id, ben.id])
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
  assert.deepEqual(await read(undefined, priya.cookie, 200, 'Mission'), [])
  assert.ok((await read(undefined, h.owner, 200, 'Ocean Beach')).some(c => c.shiftId === called.shift.id))

  const second = await h.cmd('shift.callout', { ...pin(future[1]) }, ana.cookie)
  const secondYes = await h.cmd('cover.respond', { ...pin(second.offers.find(o => o.staffId === zoe.id)), decision: 'accepted' }, zoe.cookie)
  await h.cmd('cover.approve', pin(secondYes), omar.cookie, 403)
  const assigned = await h.cmd('cover.approve', pin(secondYes), priya.cookie)
  assert.equal(assigned.staffId, zoe.id)
  assert.equal((await read()).find(c => c.shiftId === assigned.id).status, 'assigned')

  // An already-running service exercises the actual configured no-show point;
  // asOf is only a reporting input and never changes application command time.
  const start = Math.floor(Date.now() / 60000) * 60000 - 3600000
  const [running] = await publish([{ staffId: ana.id, start: iso(start), end: iso(start + 4 * 3600000), breakMinutes: 0 }])
  await h.cmd('attendrule.save', { site: 'Ocean Beach', graceMinutes: 1, noShowMinutes: 5 })
  const absence = await h.cmd('shift.callout', { ...pin(running) }, ana.cookie)
  const firstYes = await h.cmd('cover.respond', { ...pin(absence.offers.find(o => o.staffId === zoe.id)), decision: 'accepted' }, zoe.cookie)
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
  const expiryNow = Date.now(), end = iso(expiryNow + 5000)
  const [short] = await publish([{ staffId: ana.id, start: iso(expiryNow - 55000), end, breakMinutes: 0 }])
  const expiring = await h.cmd('shift.callout', pin(short), ana.cookie)
  const acceptedBeforeEnd = await h.cmd('cover.respond', { ...pin(expiring.offers.find(o => o.staffId === zoe.id)), decision: 'accepted' }, zoe.cookie)
  await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(end) - Date.now() + 25)))
  await h.cmd('cover.respond', { ...pin(expiring.offers.find(o => o.staffId === ben.id)), decision: 'accepted' }, ben.cookie, 409)
  await h.cmd('cover.approve', pin(acceptedBeforeEnd), priya.cookie, 409)
  const ended = (await read()).find(c => c.shiftId === short.id)
  assert.deepEqual([ended.status, ended.actionable, ended.clock], ['expired', false, null])
  assert.ok(ended.offers.every(o => o.status === 'expired'))
}))
