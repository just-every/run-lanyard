import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {run} from './harness.mjs'

const raw = await readFile(new URL('./fixtures/deputy-north-pier.json',import.meta.url),'utf8')
const fixture = JSON.parse(raw)
const route = '/api/lanyard/import/deputy'
const k = (resource,id) => `deputy-${fixture.installation}-${resource.toLowerCase()}-${id}`
const utc = timestamp => new Date(timestamp*1000).toISOString()
const beforeRun = () => performance.now()
const elapsed = start => Math.round(performance.now()-start)

export async function deputyJourney() {
  const devKey = randomBytes(32).toString('base64url')
  let outbound = 0
  await run(async h => {
    const call = async ({body=raw,cookie=h.owner,fingerprint,origin=h.origin,expected=200}={}) => {
      const response = await h.mf.dispatchFetch(h.origin+route,{
        method:'POST',headers:{origin,cookie,'content-type':'application/json',...(fingerprint?{'x-lanyard-import-fingerprint':fingerprint}:{})},body,
      })
      const payload = await response.json()
      assert.equal(response.status,expected,payload.error ?? 'Deputy import response')
      return payload
    }
    const localSignIn = async (id, expected=303) => {
      const response = await h.send(`/auth/dev/enter?as=${encodeURIComponent(fixture.resources.Employee.find(p=>p.Id===id).Email)}`,undefined,'',{'x-rer-dev-key':devKey})
      assert.equal(response.status,expected)
      return response.headers.getSetCookie().map(item=>item.split(';')[0]).join('; ')
    }
    await h.finishSetup()
    const original = await h.state()
    await call({cookie:'',expected:401})
    await call({origin:'https://elsewhere.example.com',expected:403})
    await call({body:'{"format":"deputy-api-v1"}',expected:400})
    const started = beforeRun()
    const preview = await call()
    const previewMs = elapsed(started)
    assert.equal(preview.state,'preview')
    for (const [type,rows] of Object.entries(fixture.resources)) {
      const count = preview.counts[type]
      assert.equal(count.in,rows.length)
      assert.equal(count.carried+count.notCarried,count.in)
      assert.equal(preview.findings.filter(row=>row.resource===type).length,count.notCarried)
    }
    const counts = {Company:[3,0],OperationalUnit:[5,0],EmployeeRole:[2,0],Employee:[52,2],EmployeeAvailability:[26,1],LeaveRules:[2,0],Leave:[8,1],Roster:[207,2],Timesheet:[156,6]}
    for (const [type,[carried,skipped]] of Object.entries(counts)) {
      assert.equal(preview.counts[type].carried,carried)
      assert.equal(preview.counts[type].notCarried,skipped)
    }
    assert.ok(preview.differences.some(row=>row.resource==='Timesheet'&&row.id===2010&&row.fields?.includes('File')))
    assert.ok(preview.findings.some(row=>row.id===2995&&row.reason.includes('Discarded')))
    assert.ok(preview.findings.some(row=>row.id===199&&row.reason.includes('Recurring')))
    assert.equal((await h.state()).version,original.version)
    assert.equal((await h.state()).staff.length,0)
    await call({body:raw+' ',fingerprint:preview.fingerprint,expected:409})
    await h.cmd('settings.save',{timezone:'America/Denver'})
    await call({fingerprint:preview.fingerprint,expected:409})
    const current = await call()
    const startApply = beforeRun()
    const [applied,concurrent] = await Promise.all([call({fingerprint:current.fingerprint}),call({fingerprint:current.fingerprint})])
    const applyMs = elapsed(startApply)
    assert.equal(applied.state,'completed')
    assert.deepEqual(concurrent,applied)
    assert.equal(outbound,0,'preview and apply send nothing, even through configured mail')
    assert.equal(h.mailbox.length,0)
    const state = await h.state()
    const correspondence = {Company:'locations',OperationalUnit:'departments',Employee:'staff',EmployeeAvailability:'availability',Leave:'leave',Roster:'shifts',Timesheet:'timesheets'}
    for (const [type,kind] of Object.entries(correspondence)) assert.equal(state[kind].length,applied.counts[type].carried,type)
    assert.equal(state.events.filter(e=>e.action==='import.deputy').length,1)
    assert.equal(state.settings.timezone,'America/Los_Angeles')
    const receipt = route+'?receipt='+applied.fingerprint
    assert.deepEqual((await h.send(receipt,undefined,h.owner)).value,applied)
    assert.equal((await h.send(receipt+'&original=1',undefined,h.owner)).text,raw)

    // Field checks on five source IDs from separate resources, through native
    // views and role-scoped state. The local sign-in issues no mail or invitation.
    const person = fixture.resources.Employee[0]
    const employee = state.staff.find(p=>p.id===k('Employee',person.Id))
    assert.deepEqual([employee.name,employee.email,employee.payrollId,employee.active,employee.site,employee.position,employee.role],
      [person.DisplayName,person.Email,person.PayrollId,true,'Harbor Café',person.Position,'staff'])
    const cookie = await localSignIn(1), dev = {'x-rer-dev-key':devKey}
    const response = await h.send('/api/lanyard/state',undefined,cookie,dev)
    assert.equal(response.status,200,response.value.error)
    const crew = response.value
    assert.equal(crew.actor.staffId,employee.id)
    await localSignIn(50,404)
    await localSignIn(51,404)
    await localSignIn(52,404)
    const archived = state.staff.find(p=>p.id===k('Employee',52))
    assert.equal(archived.active,false)
    assert.equal((await h.send(receipt,undefined,cookie,dev)).status,403)

    const availability = fixture.resources.EmployeeAvailability[0]
    const leave = fixture.resources.Leave[0]
    const shift = fixture.resources.Roster[0]
    const time = fixture.resources.Timesheet[0]
    for (const view of [state,crew]) {
      const a = view.availability.find(row=>row.id===k('EmployeeAvailability',availability.Id))
      assert.deepEqual([a.staffId,a.start,a.end,a.unavailable,a.comment],[employee.id,utc(availability.StartTime),utc(availability.EndTime),true,availability.Comment])
      const l = view.leave.find(row=>row.id===k('Leave',leave.Id))
      assert.deepEqual([l.staffId,l.start,l.end,l.status,l.reason,l.leaveType,l.decidedBy],[employee.id,utc(leave.Start),utc(leave.End),'approved',leave.Comment,'Annual Leave',k('Employee',51)])
      const s = view.shifts.find(row=>row.id===k('Roster',shift.Id))
      assert.deepEqual([s.staffId,s.start,s.end,s.status,s.breakMinutes,s.label,s.site,s.job,s.confirmedAt,s.confirmedBy],
        [employee.id,utc(shift.StartTime),utc(shift.EndTime),'published',30,shift.Comment,'Harbor Café','Counter',utc(shift.ConfirmTime),employee.id])
      const t = view.timesheets.find(row=>row.id===k('Timesheet',time.Id))
      assert.deepEqual(t.breaks,[{kind:'meal',start:utc(time.Slots[0].intUnixStart),end:utc(time.Slots[0].intUnixEnd)}])
      assert.deepEqual([t.staffId,t.start,t.end,t.status,t.minutes,t.breakMinutes,t.reason,t.sourceShiftId,t.sourcePayApproved,t.sourcePayrollExported],
        [employee.id,utc(time.StartTime),utc(time.EndTime),'approved',450,30,time.EmployeeComment,s.id,true,true])
    }
    assert.equal(crew.staff.length,1)
    assert.equal(crew.timesheets[0].sourceSupervisorComment,undefined)
    for (const [session,headers] of [[h.owner,{}],[cookie,dev]]) {
      const schedule = await h.send('/app/schedule?week=2026-10-26&site=Harbor%20Caf%C3%A9',undefined,session,headers)
      assert.equal(schedule.status,200)
      for (const phrase of [person.DisplayName,availability.Comment,'Annual Leave',shift.Comment,'Confirmed']) assert.ok(schedule.text.includes(phrase),phrase)
      const timesheet = await h.send('/app/time?week=2026-10-26',undefined,session,headers)
      assert.equal(timesheet.status,200,timesheet.value?.error)
      assert.ok(timesheet.text.includes(time.EmployeeComment))
      assert.ok(timesheet.text.includes('previously exported or marked paid'))
    }
    assert.equal(outbound,0)
    const repeat = beforeRun()
    assert.deepEqual(await call({fingerprint:current.fingerprint}),applied)
    const repeatMs = elapsed(repeat)
    const replayed = await h.state()
    for (const kind of [...Object.values(correspondence),'events','version']) assert.deepEqual(replayed[kind],state[kind],kind)
    await h.restart()
    assert.deepEqual(await call({fingerprint:current.fingerprint}),applied)
    assert.equal((await h.state()).staff.length,52)

    await h.cmd('staff.erase',{id:archived.id,revision:1},h.owner,409)
    await h.cmd('payroll.prepare',{ids:[k('Timesheet',2010)]},h.owner,409)
    await h.cmd('payroll.prepare',{ids:[k('Timesheet',2012)]},h.owner,409)
    const batch = await h.cmd('payroll.prepare',{ids:[k('Timesheet',2011)]})
    assert.equal(batch.lines.length,1)
    const handoff = await h.cmd('payroll.export',{id:batch.id,revision:batch.revision})
    const file = `/api/lanyard/batches/${handoff.id}.csv`
    const first = await h.send(file,undefined,h.owner)
    assert.equal(first.status,200)
    assert.equal((await h.send(file,undefined,h.owner)).text,first.text)
    await h.cmd('payroll.prepare',{ids:[k('Timesheet',2011)]},h.owner,409)

    const candidate={staffId:employee.id,breakMinutes:0,site:employee.site,start:'2026-11-18T19:00:00Z',end:'2026-11-18T20:00:00Z'}
    const blocked=await h.cmd('roster.prepare',{week:'2026-11-16',shifts:[candidate]})
    assert.match(blocked.conflicts[0].reason,/availability/i)
    const free=await h.cmd('roster.prepare',{week:'2026-11-16',shifts:[{...candidate,start:'2026-11-17T19:00:00Z',end:'2026-11-17T20:00:00Z'}]})
    assert.deepEqual(free.conflicts,[])
    const now = new Date(Date.now()-60_000).toISOString()
    const punch = await h.cmd('clock.in',{commandId:'deputy-first-phone-punch',capturedAt:now},cookie,200,dev)
    assert.equal(punch.staffId,employee.id)
    assert.equal(outbound,0)
    console.log('Deputy fixture HTTP timing (ms)',{preview:previewMs,applyWithConcurrentRetry:applyMs,exactReplay:repeatMs})
  },{auth:{RER_DEV_KEY:devKey},observeOutbound:()=>outbound++})
}
