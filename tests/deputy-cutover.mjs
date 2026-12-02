import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {run} from './harness.mjs'

const fixture = JSON.parse(await readFile(new URL('./fixtures/deputy-north-pier.json', import.meta.url)))
const route = '/api/lanyard/import/deputy'
const id = 'deputy-' + fixture.installation + '-timesheet-2010'
function sample() {
  const file = structuredClone(fixture)
  for (const name of Object.keys(file.resources)) file.resources[name] = []
  file.acceptedEmployeeIds = [1]
  const r = file.resources
  for (const name of ['Company','EmployeeRole','Employee','Timesheet']) r[name] = [structuredClone(fixture.resources[name][0])]
  r.OperationalUnit = [fixture.resources.OperationalUnit.find(area => area.Id === r.Timesheet[0].OperationalUnit)]
  r.Timesheet[0].TimeApprover = 1
  return file
}
async function apply(h, file) {
  const preview = await h.send(route, file, h.owner)
  assert.equal(preview.status, 200, preview.value.error)
  const result = await h.send(route, file, h.owner, {'x-lanyard-import-fingerprint': preview.value.fingerprint})
  assert.equal(result.status, 200, result.value.error)
  return result.value
}
const week = '2026-11-16'
const window = {start:'2026-11-17T19:00:00Z', end:'2026-11-17T20:00:00Z', breakMinutes:0}

export const cutoverCases = {
  async 'documented export timestamp carries worked time and only its correction delta exports'(h, file) {
    const t = file.resources.Timesheet[0]
    t.Exported = t.EndTime + 86400
    t.PayStaged = false
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.Timesheet.carried, 1)
    assert.equal(receipt.totals.alreadyExportedMinutes, 450)
    const state = await h.state(), time = state.timesheets[0]
    await h.cmd('payroll.prepare', {ids:[id]}, h.owner, 409)
    const correction = await h.cmd('time.prepare', {corrects:id,staffId:time.staffId,start:time.start,end:time.end,breakMinutes:45,reason:'Correct unpaid break'})
    const approved = await h.cmd('time.approve', {id:correction.id,revision:correction.revision})
    const batch = await h.cmd('payroll.prepare', {ids:[approved.id]})
    assert.equal(batch.lines[0].minutes, -15)
    await h.cmd('payroll.export', {id:batch.id,revision:batch.revision})
  },
  async 'classified payroll cannot resend previously paid work through a correction'(h, file) {
    await apply(h, file)
    const state = await h.state(), time = state.timesheets[0], person = state.staff[0]
    await h.cmd('staff.save', {id:person.id,revision:person.revision,name:person.name,email:person.email,payrollId:person.payrollId,site:person.site,role:'staff',active:true,hourlyRate:'22.00'})
    const correction = await h.cmd('time.prepare', {corrects:id,staffId:person.id,start:time.start,end:time.end,breakMinutes:45,reason:'Correct break'})
    const approved = await h.cmd('time.approve', {id:correction.id,revision:correction.revision})
    const template = await h.cmd('payroll.template.save', {
      name:'Classified payroll',approved:true,classification:'policy',header:true,
      columns:[{field:'employee',header:'Worker'},{field:'code',header:'Earning'},{field:'minutes',header:'Minutes'}],
      employees:{[person.id]:{id:person.payrollId,workflow:'W-2'}},codes:{regular:'REG',overtime:'OT','double time':'DT'},
      groupBy:[],jobs:{[time.job]:'COUNTER'},locations:{[person.site]:'HOME'},
    })
    const response = await h.send('/api/lanyard/command', {name:'payroll.prepare',input:{ids:[approved.id],templateId:template.id}}, h.owner)
    assert.equal(response.status, 409, 'Classified hours require the historical earning-code ledger')
    assert.match(response.value.error, /reconcil/i)
  },
  async 'a corrected unpaid source releases its weekly overtime'(h, file) {
    const monday = Date.parse('2026-11-02T18:00:00Z') / 1000
    const t = file.resources.Timesheet[0]
    file.resources.Timesheet = Array.from({length:6}, (_,day) => ({
      ...t, Id:t.Id+day, StartTime:monday+day*86400, EndTime:monday+day*86400+28800,
      Exported:null, PayStaged:false, PayRuleApproved:day!==0, Slots:[],
    }))
    await apply(h, file)
    const state = await h.state(), person = state.staff[0], held = state.timesheets.find(row => row.sourcePayrollHold)
    const correction = await h.cmd('time.prepare', {corrects:held.id,staffId:person.id,start:held.start,end:held.end,breakMinutes:30,reason:'Verified unpaid hours'})
    await h.cmd('time.approve', {id:correction.id,revision:correction.revision})
    const group = await h.cmd('paygroup.save', {name:'Weekly',cadence:'weekly',from:'2026-11-02',workweekStart:1,payDays:2,staffIds:[person.id]})
    const period = await h.cmd('paygroup.period', {groupId:group.id,date:'2026-11-02'})
    const session = await h.signIn(person.email)
    const signed = await h.cmd('period.signoff', {id:period.id,revision:period.revision},session)
    const reviewed = await h.cmd('period.signoff', {id:period.id,revision:signed.revision})
    await h.cmd('period.lock', {id:period.id,revision:reviewed.revision})
    const batch = await h.cmd('payroll.prepare', {})
    assert.equal(batch.lines.find(line => line.overtimeKey)?.minutes, 300)
  },
  async 'a refreshed source marked paid stops an outstanding native payroll handoff'(h, file) {
    const t = file.resources.Timesheet[0]
    Object.assign(t, {Exported:null,PayStaged:false})
    await apply(h, file)
    const batch = await h.cmd('payroll.prepare', {ids:[id]})
    assert.equal(batch.lines[0].minutes, 450)
    t.PayStaged = true
    file.resources.Timesheet.push({...t,Id:9001,PayStaged:false,StartTime:t.StartTime+86400,EndTime:t.EndTime+86400})
    const changed = await apply(h, file)
    assert.equal(changed.counts.Timesheet.notCarried, 1)
    await h.cmd('payroll.export', {id:batch.id,revision:batch.revision}, h.owner, 409)
    assert.ok(changed.findings.some(f => f.id === t.Id && f.reason.includes('Payroll')))
    const other = await h.cmd('payroll.prepare', {})
    assert.deepEqual(other.lines.map(line => line.timeId), [id.replace('2010','9001')])
    await h.cmd('payroll.prepare', {ids:[id]}, h.owner, 409)
    const time = (await h.state()).timesheets.find(row => row.id === id)
    const correction = await h.cmd('time.prepare', {corrects:id,staffId:time.staffId,start:time.start,end:time.end,breakMinutes:45,reason:'Corrected break'})
    const approved = await h.cmd('time.approve', {id:correction.id,revision:correction.revision})
    await h.cmd('payroll.prepare', {ids:[approved.id]}, h.owner, 409)
  },
  async 'unknown paid status cannot enter payroll'(h, file) {
    const t = file.resources.Timesheet[0]
    t.Exported = null
    delete t.PayStaged
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.Timesheet.notCarried, 1)
    assert.equal(receipt.findings.find(f => f.resource === 'Timesheet').id, t.Id)
    await h.cmd('payroll.prepare', {ids:[id]}, h.owner, 409)
  },
  async 'employee acknowledgement retains the paid fence'(h, file) {
    await apply(h, file)
    const cookie = await h.signIn(file.resources.Employee[0].Email)
    await h.cmd('time.acknowledge', {id,revision:1}, cookie)
    await h.cmd('payroll.prepare', {ids:[id]}, h.owner, 409)
  },
  async 'paid time can close after employee acknowledgement'(h, file) {
    await apply(h, file)
    const cookie = await h.signIn(file.resources.Employee[0].Email)
    await h.cmd('time.acknowledge', {id,revision:1}, cookie)
    const period = await h.cmd('period.save', {start:'2026-10-30', end:'2026-11-05'})
    const employeeSignoff = await h.cmd('period.signoff', {id:period.id,revision:period.revision}, cookie)
    const managerSignoff = await h.cmd('period.signoff', {id:period.id,revision:employeeSignoff.revision})
    const locked = await h.cmd('period.lock', {id:period.id,revision:managerSignoff.revision})
    const closed = await h.cmd('period.close', {id:period.id,revision:locked.revision,reference:'Paid in Deputy'})
    assert.equal(closed.status, 'closed')
  },
  async 'employee command receipts keep supervisor comments private'(h, file) {
    await apply(h, file)
    const state = await h.state()
    assert.equal(state.timesheets[0].sourceSupervisorComment, file.resources.Timesheet[0].SupervisorComment)
    const cookie = await h.signIn(file.resources.Employee[0].Email)
    const result = await h.cmd('time.acknowledge', {id,revision:1}, cookie)
    assert.equal(result.sourceSupervisorComment, undefined)
    assert.equal((await h.state()).timesheets[0].sourceSupervisorComment, file.resources.Timesheet[0].SupervisorComment)
  },
  async 'sealed payroll periods keep the signed time set'(h, file) {
    const period = await h.cmd('period.save', {start:'2026-10-30', end:'2026-11-05'})
    const signed = await h.cmd('period.signoff', {id:period.id,revision:period.revision})
    await h.cmd('period.lock', {id:signed.id,revision:signed.revision})
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.Timesheet.notCarried, 1)
    assert.equal((await h.state()).timesheets.length, 0)
    const closed = await h.cmd('period.close', {id:period.id,revision:signed.revision+1,reference:'Existing payroll'})
    const again = await apply(h, {...file, businessName:'Rechecked payroll'})
    assert.equal(closed.status, 'closed')
    assert.equal(again.counts.Timesheet.notCarried, 1)
  },
  async 'existing cafe access cannot merge into a new source location by name'(h, file) {
    const site = file.resources.Company[0].CompanyName
    await h.cmd('staff.save', {name:'Existing manager', email:'manager@venue.example', role:'manager', active:true,site})
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.Company.notCarried, 1)
    assert.equal((await h.state()).timesheets.length, 0)
  },
  async 'existing payroll dates keep the installation timezone'(h, file) {
    await h.cmd('settings.save', {timezone:'Europe/London'})
    await h.cmd('period.save', {start:'2026-08-01', end:'2026-08-15'})
    const receipt = await apply(h, file)
    assert.equal(receipt.venueTimezone, 'Europe/London')
    assert.equal((await h.state()).settings.timezone, 'Europe/London')
  },
  async 'a later unsupported absence disables inferred availability for existing employees'(h, file) {
    await apply(h, file)
    const who = (await h.state()).staff[0]
    const shifts = [{...window,staffId:who.id,site:who.site}]
    assert.deepEqual((await h.cmd('roster.prepare', {week,shifts})).conflicts, [])
    file.resources.EmployeeAvailability = [{Id:123,Employee:1,Type:1,Schedule:2}]
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.EmployeeAvailability.notCarried, 1)
    assert.equal((await h.cmd('roster.prepare', {week,shifts})).conflicts.length, 1)
  },
  async 'a later import cannot change a roster under its reviewed revision'(h, file) {
    file.resources.Roster = [{...fixture.resources.Roster[0],Published:false,ConfirmStatus:0}]
    await apply(h, file)
    const roster = (await h.state()).rosters[0]
    const shift = file.resources.Roster[0]
    file.resources.Roster.push({...shift,Id:6060,StartTime:shift.StartTime-86400,EndTime:shift.EndTime-86400})
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.Roster.notCarried, 1)
    assert.equal(receipt.counts.Roster.alreadyCarried, 1)
    assert.equal((await h.state()).shifts.filter(s => s.rosterId === roster.id).length, 1)
  },
  async 'fractional payable minutes are disclosed and reconcile to exported minutes'(h, file) {
    Object.assign(file.resources.Timesheet[0], {TotalTime:7.504,Exported:null,PayStaged:false})
    const receipt = await apply(h, file)
    assert.equal(receipt.totals.workedMinutes, 450)
    assert.ok(receipt.differences.some(d => d.resource === 'Timesheet' && d.fields?.includes('TotalTime')))
    const batch = await h.cmd('payroll.prepare', {ids:[id]})
    assert.equal(batch.lines[0].minutes, 450)
  },
  async 'unexpected decision values stay out of the native schedule'(h, file) {
    file.resources.Roster = [{...fixture.resources.Roster[0],ConfirmStatus:4}]
    file.resources.Leave = [{...fixture.resources.Leave[0], LeaveRule:null, Status:'constructor'}]
    const receipt = await apply(h, file)
    for (const kind of ['Roster','Leave']) assert.equal(receipt.counts[kind].notCarried, 1)
    const state = await h.state()
    assert.equal(state.shifts.length + state.leave.length, 0)
  },
  async 'future intervals cannot be approved as worked payroll hours'(h, file) {
    const future = Math.floor(Date.now()/1000) + 7*86400
    Object.assign(file.resources.Timesheet[0], {StartTime:future,EndTime:future+28800,Exported:null,PayStaged:false})
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.Timesheet.notCarried, 1)
    await h.cmd('payroll.prepare', {ids:[id]}, h.owner, 409)
  },
  async 'published imported shifts appear in the employee calendar'(h, file) {
    file.resources.Roster = [fixture.resources.Roster[0]]
    await apply(h, file)
    const session = await h.signIn(file.resources.Employee[0].Email)
    const issued = await h.cmd('calendar.issue', {revision:0,consent:'yes'}, session)
    const feed = await h.send(new URL(issued.url).pathname)
    assert.equal(feed.status, 200)
    assert.equal(feed.text.split('BEGIN:VEVENT').length - 1, 1)
    assert.ok(feed.text.includes('DTSTART:' + new Date(file.resources.Roster[0].StartTime*1000).toISOString().replace(/[-:]/g,'').replace('.000','')))
  },
  async 'malformed employee references never attach work to another person'(h, file) {
    file.resources.Timesheet[0].Employee = [1]
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.Timesheet.notCarried, 1)
    assert.equal(receipt.findings.find(f => f.resource === 'Timesheet').id, file.resources.Timesheet[0].Id)
    assert.equal((await h.state()).timesheets.length, 0)
  },
  async 'an unattributed absence disables default availability for the imported people'(h, file) {
    file.resources.EmployeeAvailability = [{Id:800,Employee:null,Type:0}]
    const receipt = await apply(h, file)
    assert.equal(receipt.counts.EmployeeAvailability.notCarried, 1)
    const who = (await h.state()).staff[0]
    const draft = await h.cmd('roster.prepare', {week,shifts:[{...window,staffId:who.id,site:who.site}]})
    assert.equal(draft.conflicts.length, 1)
  },
  async 'duplicate resource keys cannot silently discard pages'(h, file) {
    const body = JSON.stringify(file).replace('"Timesheet":[', '"Timesheet":[{"Id":9876}],"Timesheet":[')
    const res = await h.mf.dispatchFetch(h.origin+route, {method:'POST',headers:{origin:h.origin,cookie:h.owner,'content-type':'application/json'},body})
    assert.equal(res.status, 400)
    assert.equal((await h.state()).events.some(e => e.action === 'import.deputy'), false)
  },
}

export const runCutoverCase = scenario => run(async h => {
  await h.finishSetup()
  await scenario(h, sample())
})
