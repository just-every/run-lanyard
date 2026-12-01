import { test } from 'node:test'
import assert from 'node:assert/strict'
import {createECDH,randomBytes} from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { getPlatformProxy } from 'wrangler'
import { harness } from './harness.mjs'
import { auditLargeQuarter } from './audit-report-journey.mjs'
import { pin } from './workforce-journey.mjs'
import lanyard from '../examples/fernleaf-field-services/customization.json' with {type:'json'}
const exec = promisify(execFile)
const cli = resolve('node_modules/@runeditrun/rer/global/rer.mjs')
const command = async (cwd, args, expected = 0) => {
  let result
  // These commands own a separate checkout, not the parent verify operation.
  const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' }
  delete env.RER_LOCAL_OPERATION
  delete env.RER_LOCAL_STATE_PATH
  try { result = { ...await exec(process.execPath, [cli, ...args], { cwd, env, maxBuffer: 2e6 }), code: 0 } }
  catch (error) { result = error }
  assert.equal(result.code, expected, `${args[0]}: ${result.stdout ?? ''} ${result.stderr ?? ''}`)
}
async function checkout(root) {
  await mkdir(root)
  for (const name of ['package.json','pnpm-lock.yaml','OPERATIONS.json','RUN-LOCALLY.md','ACCEPTANCE.md','SEED-COMMAND-CONTRACT.md','OPERATIONS.md','.node-version','wrangler.jsonc','deploy.json','rer-setup.json','scripts','src','migrations']) await cp(name, join(root,name), { recursive: true })
  await symlink(resolve('node_modules'), join(root,'node_modules'), 'dir')
}
test('PEOPLE-002: public CLI archive retains certificate revisions and private reminder history', { timeout: 120_000 }, async () => {
  const temporary=await mkdtemp(join(tmpdir(),'lanyard-certification-archive-'))
  const source=join(temporary,'source'),restored=join(temporary,'restored')
  let h
  try {
    await checkout(source);await checkout(restored)
    await exec(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),'d1','migrations','apply','foundation','--local'],{cwd:source,env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'},maxBuffer:2e6})
    h=await harness({root:source})
    const employee=await h.person('Alex')
    const certificate={staffId:employee.id,name:'Food handling',expires:new Date(Date.now()+7*86400000).toISOString().slice(0,10)}
    await h.cmd('workforce.certification.record',certificate)
    const profile=(await h.state()).workforce.find(r=>r.staffId===employee.id)
    const reminders=async cookie=>(await h.state(cookie)).notices.filter(n=>n.kind==='certification-expiry')
    const [firstReminder]=await reminders(employee.cookie)
    assert.ok(firstReminder)
    const renewedExpiry=new Date(Date.now()+14*86400000).toISOString().slice(0,10)
    await h.cmd('workforce.certification.renew',{...certificate,expires:renewedExpiry,id:profile.id,revision:profile.revision})
    const currentReminders=await reminders(employee.cookie)
    assert.equal(currentReminders.length,1)
    assert.equal(currentReminders[0].label,`Food handling expires on ${renewedExpiry}`)
    const workforce=(await h.state()).workforce,identity={auth:h.auth,owner:h.owner}
    await h.close();h=null

    const archive=join(temporary,'certifications.rer'),reexport=join(temporary,'restored.rer')
    await command(source,['export','--output',archive,'--no-queue'])
    await command(restored,['import','--input',archive,'--yes','--no-queue'])
    await command(restored,['export','--output',reexport,'--no-queue'])
    const parts=async path=>(await readFile(path,'utf8')).split('\n').filter(Boolean).map(JSON.parse).filter(row=>row.kind==='part')
    assert.deepEqual(await parts(reexport),await parts(archive),'every archived record survives import')

    h=await harness({root:restored,...identity})
    await h.state(identity.owner,401)
    const owner=await h.signIn(h.auth.OWNER_EMAIL)
    assert.deepEqual((await h.state(owner)).workforce,workforce,'current certificates and prior profile revisions survive restore')
    assert.deepEqual(await reminders(owner),[])
    const restoredEmployee=await h.signIn(employee.email)
    assert.deepEqual(await reminders(restoredEmployee),currentReminders,'only the current expiry reminder is visible after restore')
    const withdrawnReminder=await h.db.prepare("SELECT json_extract(data,'$.status') AS status FROM l_records WHERE kind='notices' AND id=?").bind(firstReminder.id).first()
    assert.equal(withdrawnReminder?.status,'withdrawn')
  } finally { if(h)await h.close();await rm(temporary,{recursive:true,force:true}) }
})

test('COVER-003: the public archive round trip retains a call-out shortlist and an accepted offer with its projection and exact shift pin', { timeout: 180_000 }, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'lanyard-cover-archive-'))
  const source = join(temporary, 'source'), destination = join(temporary, 'destination'), archive = join(temporary, 'cover.rer')
  const now = '2026-12-11T18:00:00.000Z', week = '2026-12-07'
  const start = '2026-12-11T19:00:00.000Z', end = '2026-12-11T23:00:00.000Z'
  const pin = row => ({ id: row.id, revision: row.revision })
  let h
  try {
    await checkout(source)
    await checkout(destination)
    await exec(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), 'd1', 'migrations', 'apply', 'foundation', '--local'], {
      cwd: source, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' }, maxBuffer: 2e6,
    })
    h = await harness({ root: source, now })
    const caller = await h.person('Caller'), replacement = await h.person('Replacement')
    for (const person of [caller, replacement]) await h.cmd('availability.save', { staffId: person.id, start, end })
    await h.cmd('time.prepare', {
      staffId: replacement.id, site: 'Second cafe', start: '2026-12-10T19:00:00.000Z', end: '2026-12-10T21:00:00.000Z',
      breakMinutes: 0, reason: 'Recorded hours at the second cafe',
    })
    const draft = await h.cmd('roster.prepare', { week, shifts: [{ staffId: caller.id, start, end, breakMinutes: 0 }] })
    await h.cmd('roster.publish', pin(draft))
    const shift = (await h.state()).shifts.find(x => x.status === 'published')
    const called = await h.cmd('shift.callout', pin(shift))
    const accepted = await h.cmd('cover.respond', { ...pin(called.offers[0]), decision: 'accepted', note: 'Available to cover' }, replacement.cookie)
    assert.deepEqual([accepted.projectionWeek, accepted.before, accepted.after, accepted.shiftRevision], [week, 120, 360, called.shift.revision])
    const original = await h.state(), auth = h.auth
    await h.close(); h = undefined
    await command(source, ['export', '--output', archive, '--no-queue'])
    await command(destination, ['import', '--input', archive, '--yes', '--no-queue'])
    h = await harness({ root: destination, auth, now, owner: 'excluded-source-session' })
    const restored = await h.state(await h.signIn(auth.OWNER_EMAIL))
    assert.deepEqual(restored.offers, original.offers)
    assert.deepEqual(restored.shifts, original.shifts)
  } finally {
    await h?.close()
    await rm(temporary, { recursive: true, force: true })
  }
})
// Pacific Monday Oct 12, 2026, 7:00 am – 3:00 pm PDT; the 45-minute break is a later agreed correction.
const work = staffId => ({ staffId, start: '2026-10-12T14:00:00Z', end: '2026-10-12T22:00:00Z', breakMinutes: 30 })
test('MIGRATE-003: the public CLI archive restores the When I Work journal and original workbook', { timeout: 300_000 }, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'lanyard-vendor-archive-'))
  const source = join(temporary, 'source'), restored = join(temporary, 'restored'), archive = join(temporary, 'import.rer')
  let app
  try {
    await checkout(source)
    await checkout(restored)
    await exec(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), 'd1', 'migrations', 'apply', 'foundation', '--local'], {
      cwd: source, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' }, maxBuffer: 2e6,
    })
    app = await harness({ root: source })
    const exportFile = await readFile('tests/fixtures/when-i-work-users.xlsx', 'base64')
    const input = { format: 'when-i-work', exportFile }
    const { fingerprint } = await app.cmd('import.preview', input)
    const { job } = await app.cmd('import.apply', { ...input, fingerprint })
    assert.equal((await app.cmd('import.resume', { jobId: job.id })).job.state, 'completed')
    const journal = await app.cmd('import.journal', { jobId: job.id })
    assert.equal(journal.originals[0].original.base64, exportFile)
    const identity = { auth: app.auth, owner: app.owner }
    await app.close()
    app = null

    await command(source, ['export', '--output', archive, '--no-queue'])
    await command(restored, ['import', '--input', archive, '--yes', '--no-queue'])
    app = await harness({ root: restored, ...identity })
    await app.cmd('import.journal', { jobId: job.id }, identity.owner, 401)
    const owner = await app.signIn(app.auth.OWNER_EMAIL)
    assert.deepEqual(await app.cmd('import.journal', { jobId: job.id }, owner), journal)
    const replay = await app.cmd('import.apply', { ...input, fingerprint }, owner)
    assert.equal(replay.job.id, job.id)
    assert.equal((await app.state(owner)).staff.length, 12)
  } finally {
    if (app) await app.close()
    await rm(temporary, { recursive: true, force: true })
  }
})

test('AUDIT-001: a public CLI archive round trip retains both complete audit quarters', { timeout: 600_000 }, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'lanyard-audit-quarter-archive-'))
  const source = join(temporary, 'source'), restored = join(temporary, 'restored'), archive = join(temporary, 'quarter.rer')
  let h
  try {
    await checkout(source)
    await checkout(restored)
    await exec(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), 'd1', 'migrations', 'apply', 'foundation', '--local'], {
      cwd: source, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' }, maxBuffer: 2e6,
    })
    h = await harness({ root: source })
    const packets = await auditLargeQuarter(h)
    const original = await h.state()
    const identity = { auth: h.auth, owner: h.owner }
    await h.close(); h = undefined

    await command(source, ['export', '--output', archive, '--no-queue'])
    await command(restored, ['import', '--input', archive, '--yes', '--no-queue'])
    h = await harness({ root: restored, ...identity })
    await h.state(identity.owner, 401)
    const owner = await h.signIn(h.auth.OWNER_EMAIL)
    const back = await h.state(owner)
    for (const kind of ['staff', 'timesheets', 'auditpackets']) assert.deepEqual(back[kind], original[kind], kind)
    assert.deepEqual(back.events.map(e => e.id), original.events.map(e => e.id))
    for (const packet of packets) {
      const path = '/api/lanyard/audit-packets/' + packet.id
      const report = await h.send(path, undefined, owner)
      const csv = await h.send(path + '.csv', undefined, owner)
      assert.equal(report.status, 200)
      assert.equal(csv.status, 200)
      assert.deepEqual(report.value, packet, 'complete quarter payload survives supported archive restore')
      assert.equal(csv.text, packet.csv)
    }
  } finally {
    await h?.close()
    await rm(temporary, { recursive: true, force: true })
  }
})

test('ARCHIVE-001, AUDIT-001, LOG-001, SCHEDULE-004, PAY-009, PAYRULE-002, PAYRULE-003, CLOCK-005, CLOCK-003, PRIVACY-001, LEAVE-003 and TRADEOFF-001: public CLI archive round trip carries staff, schedules, corrected payroll and import history, excludes authority, refuses damaged or populated stores, keeps activity across restart and restore, and respects erasure', { timeout: 600_000 }, async () => {
  const temporary = await mkdtemp(join(tmpdir(),'lanyard-archive-')), source=join(temporary,'source'), restored=join(temporary,'restored'), erased=join(temporary,'erased'),photoErased=join(temporary,'photo-erased'),locationErased=join(temporary,'location-erased'),noteErased=join(temporary,'note-erased')
  let h
  try {
    for (const path of [source,restored,erased,photoErased,locationErased,noteErased]) await checkout(path)
    await exec(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'),'d1','migrations','apply','foundation','--local'], { cwd:source, env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'}, maxBuffer:2e6 })
    h=await harness({root:source,auth:{INSTALLATION_KEY:randomBytes(32).toString('hex')},pushOutbound:()=>new Response(null,{status:201})})
    const p=await h.cmd('staff.save',{name:'Temporary joiner',email:'temporary@venue.example',payrollId:'TEMP',role:'staff',active:false})
    await h.cmd('staff.save',{name:'Scope cafe',email:'scope-cafe@venue.example',role:'staff',active:false,site:'synthetic-scope-cafe'})
    const agentKey=await h.cmd('agent.create',{label:'Excluded secret',scopes:['comparison.read'],cafes:['synthetic-scope-cafe'],comparisonConsent:true})
    // A working installation: an active employee on a published week, approved and corrected hours exported twice, and a staff CSV import with its journal.
    const alex=await h.person('Alex')
    const personalCalendar=await h.cmd('calendar.issue',{revision:0,consent:'yes'},alex.cookie),calendarPath=new URL(personalCalendar.url).pathname
    await h.cmd('staff.save',{id:alex.id,revision:1,name:alex.name,email:alex.email,payrollId:alex.payrollId,role:'staff',active:true,hourlyRate:'20.00'})
    const pushDevice={endpoint:'https://fcm.googleapis.com/fcm/send/archive-fixture',
      p256dh:createECDH('prime256v1').generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url'),consent:'yes'}
    const originalPushKey=await h.cmd('schedule.push.prepare',{},alex.cookie)
    await h.cmd('schedule.push.subscribe',pushDevice,alex.cookie)
    const quietHours=await h.cmd('notice.quiet.save',{quietStart:'22:00',quietEnd:'06:00'},alex.cookie)
    await h.cmd('availability.save',{staffId:alex.id,start:'2026-10-12T07:00:00Z',end:'2026-10-19T07:00:00Z'})
    const week=await h.cmd('roster.prepare',{week:'2026-10-12',shifts:[{...work(alex.id),label:'Morning service'}]});await h.cmd('roster.publish',{id:week.id,revision:week.revision})
    const dispatched=await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(),cron:'*/15 * * * *'})
    assert.equal(dispatched.outcome,'ok')
    const beforePushArchive=await h.state(alex.cookie),pushNotice=beforePushArchive.schedulenotices[0]
    assert.deepEqual(beforePushArchive.schedulePushOutcomes[pushNotice.id],[{state:'accepted',devices:1}])
    const handoverShift=(await h.state()).shifts.find(x=>x.rosterId===week.id),handover=await h.cmd('shiftwork.save',{shiftId:handoverShift.id,shiftRevision:handoverShift.revision,notes:'Archive closing handover',tasks:['Check closing lock']})
    const answer=await h.cmd('shiftwork.respond',{shiftId:handoverShift.id,shiftRevision:handoverShift.revision,revision:handover.revision,completed:[handover.tasks[0].id],blocker:'Lock needs repair',attachment:{name:'lock.txt',type:'text/plain',data:Buffer.from('Retained blocker file').toString('base64')}},alex.cookie)
    await h.cmd('holiday.seed',{site:'',year:2026})
    await h.cmd('holidayrule.save',{site:'',from:'2026-01-01',mode:'multiplier',value:1.5,nonWorkMinutes:480,beforeAfter:false,code:'HOL'})
    await h.cmd('premiumrule.save',{site:'',from:'2026-01-01',preset:'employer',minimumCents:2000,reportingGuaranteeMinutes:120,splitMinutes:60,spreadMinutes:30,spreadThresholdMinutes:300})
    const approvePremium=async timeId=>{const input=await h.cmd('premium.prepare',{timeId,kind:'spread',reason:'Employer reviewed archive service spread'});return h.cmd('premium.decide',{id:input.id,revision:input.revision,decision:'approve',reason:'Payroll administrator checked source'})}
    const first=await h.cmd('time.approve',{id:(await h.cmd('time.prepare',{...work(alex.id),reason:'Paper sheet'})).id,revision:1})
    await approvePremium(first.id)
    const batch=await h.cmd('payroll.prepare',{}),exported=await h.cmd('payroll.export',{id:batch.id,revision:batch.revision})
    assert.ok(exported.lines.some(l=>l.holidayLine&&l.costCents===7500),'approved holiday premium is archived with the original payroll file')
    await h.cmd('payroll.acknowledge',{id:batch.id,revision:exported.revision,reference:'Payroll-import-101'})
    const fix=await h.cmd('time.prepare',{...work(alex.id),breakMinutes:45,corrects:first.id,reason:'Break correction agreed with Alex'});await h.cmd('time.approve',{id:fix.id,revision:1})
    await approvePremium(fix.id)
    const delta=await h.cmd('payroll.prepare',{});await h.cmd('payroll.export',{id:delta.id,revision:1})
    const files=Object.fromEntries(await Promise.all([batch.id,delta.id].map(async id=>[id,(await h.send(`/api/lanyard/batches/${id}.csv`,undefined,h.owner)).text])))
    assert.match(files[batch.id],/450,7\.5000/);assert.match(files[delta.id],/-15,-0\.2500/)
    const privacyConsent={consent:true,reason:'synthetic-lanyard-60 employee privacy request'}
    const noteDate=new Date(Date.now()-30*86400000).toISOString().slice(0,10)
    const privacyNote=await h.cmd('note.save',{staffId:alex.id,date:noteDate,category:'other',visibility:'employee',text:'synthetic-lanyard-61 erasure candidate',attachment:{name:'privacy.txt',type:'text/plain',data:btoa('synthetic-lanyard-62')}})
    await h.cmd('privacy.retention',{type:'history',days:3650,...privacyConsent})
    const historyHold=await h.cmd('privacy.hold',{staffId:alex.id,type:'history',hold:true,...privacyConsent})
    for(const type of ['notes','attachments'])await h.cmd('privacy.retention',{type,days:1,...privacyConsent})
    const csv=await readFile('tests/fixtures/staff.csv','utf8'),imported=await h.cmd('import.apply',{csv,fingerprint:(await h.cmd('import.preview',{csv})).fingerprint})
    const deputyCsv='\uFEFF'+(await readFile('tests/fixtures/deputy-team-members.csv','utf8')).split('\n').slice(0,2).join('\r\n')+'\r\n'
    const deputyPreview=await h.cmd('import.preview',{csv:deputyCsv})
    const deputyImport=await h.cmd('import.apply',{csv:deputyCsv,fingerprint:deputyPreview.fingerprint})
    assert.equal(deputyImport.job.state,'completed')
    const historicalSource={source:'Prior schedule archive',csv:'timesheet_id,payroll_id,work_date,worked_minutes\r\narchive-01,ALEX,2025-10-10,420\r\n'}
    const {historyPreview}=await h.cmd('import.history.preview',historicalSource)
    const historicalInput={...historicalSource,fingerprint:historyPreview.fingerprint,reconciled:true}
    const historical=await h.cmd('import.history.apply',historicalInput)
    const {customCategories}=JSON.parse(await readFile('src/lanyard/logbook.config.json','utf8'))
    const logCategory=customCategories.find(category=>category.exportable)?.id??'incident'
    const firstLog=await h.cmd('log.save',{site:'',date:'2026-10-12',category:logCategory,text:'Initial floor report',attachments:[{name:'initial.txt',type:'text/plain',data:btoa('historical file')}]})
    const reader=await h.person('Logreader','manager')
    const readLog=await h.cmd('log.read',{id:firstLog.id,revision:firstLog.revision},reader.cookie)
    const logged=await h.cmd('log.save',{id:readLog.id,revision:readLog.revision,date:firstLog.date,category:logCategory,text:'Dish pit floor',attachments:[{name:'floor.txt',type:'text/plain',data:Buffer.from('floor inspection').toString('base64')},{name:'report.txt',type:'text/plain',data:Buffer.from('incident report').toString('base64')}]})
    const logExportPath=`/api/lanyard/logbook/${logged.id}/export`
    const logExport=await h.send(logExportPath,undefined,h.owner)
    assert.equal(logExport.status,200)
    assert.ok(logExport.text.includes(`Attachment: initial.txt (15 bytes, SHA-256 ${firstLog.attachments[0].sha256})`))
    await h.cmd('clockrule.save',{site:'Toronto Office',position:'',early:'any',unscheduled:'pending'})
    // PAY-009: schedules and generated period dates survive the public CLI door.
    const calendarPerson=await h.person('Calendar')
    const paygroup=await h.cmd('paygroup.save',{name:'Archive monthly',cadence:'monthly',from:'2026-10-01',payDays:5,workweekStart:0,staffIds:[calendarPerson.id]})
    await h.cmd('paygroup.period',{groupId:paygroup.id,date:'2026-10-16'})
    await h.cmd('staff.save',{id:calendarPerson.id,revision:1,name:calendarPerson.name,email:calendarPerson.email,payrollId:calendarPerson.payrollId,role:'staff',active:true,hourlyRate:'20.00'})
    const review=(await h.state()).holidayReviews.find(r=>r.staffId===calendarPerson.id&&r.date==='2026-10-12'&&r.kind==='non-work')
    await h.cmd('holidaypay.approve',{staffId:calendarPerson.id,site:'',date:review.date,reference:'archive-holiday-service',digest:review.digest})
    // New product records travel, while kiosk authentication must be re-established.
    const kioskPerson=await h.person('KioskArchive')
    await h.cmd('staff.save',{id:kioskPerson.id,revision:1,name:kioskPerson.name,email:kioskPerson.email,payrollId:kioskPerson.payrollId,role:'staff',active:true,site:'Archive cafe'})
    const level=await h.cmd('access.level.save',{name:'Archive shift lead',site:'Archive cafe',permissions:['draft.edit']})
    await h.cmd('access.grant',{levelId:level.id,site:'Archive cafe',staffId:kioskPerson.id})
    const thread=await h.cmd('chat.create',{kind:'announcement',site:'Archive cafe',title:'Archive operational handover'})
    const message=await h.cmd('chat.send',{threadId:thread.id,text:'synthetic-lanyard-1',attachment:{name:'archive.txt',type:'text/plain',data:btoa('synthetic-lanyard-2')}})
    await h.cmd('chat.acknowledge',{id:message.id,revision:message.revision},kioskPerson.cookie)
    await h.cmd('kiosk.pin',{pin:'123456',language:'es',consent:true},kioskPerson.cookie)
    const enrolled=await h.send('/api/lanyard/command',{name:'kiosk.enroll',input:{site:'Archive cafe',label:'Archive tablet',photo:true,consent:true}},h.owner)
    const login=await h.send('/api/lanyard/kiosk/signin',{email:kioskPerson.email,pin:'123456'},enrolled.cookie),kioskCookie=enrolled.cookie+'; '+login.cookie
    const punch=await h.send('/api/lanyard/kiosk/capture',{name:'clock.in',input:{commandId:crypto.randomUUID(),capturedAt:'2026-10-13T14:00:00Z'},photo:btoa(String.fromCharCode(255,216,255,217)),photoConsent:true},kioskCookie)
    assert.equal(punch.status,200,punch.text);const photoId=punch.value.result.kioskReceipt.photoId
    const kioskOut=await h.send('/api/lanyard/kiosk/capture',{name:'clock.out',input:{commandId:'synthetic-lanyard-50',capturedAt:'2026-10-13T15:00:00Z',breakMinutes:0},photo:btoa(String.fromCharCode(255,216,255,217)),photoConsent:true},kioskCookie)
    assert.equal(kioskOut.status,200,kioskOut.text)
    const photoPolicy=await h.cmd('photo.save',{site:'Archive cafe',native:true,kiosk:true,breaks:true,retentionDays:1,consent:true})
    await h.cmd('geofence.save',{site:'Archive cafe',latitude:37.76,longitude:-122.5,radiusMeters:200,maxAccuracyMeters:50,retentionDays:1,enabled:true,consent:true})
    const locationDevice=await h.send('/api/lanyard/command',{name:'clockbrowser.enroll',input:{site:'Archive cafe',label:'Archive location phone',type:'phone'}},h.owner)
    assert.equal(locationDevice.status,200,locationDevice.text)
    const nativeCookie=kioskPerson.cookie+'; '+locationDevice.cookie,location=observedAt=>({latitude:37.76,longitude:-122.5,accuracyMeters:5,observedAt,consent:true,noticeSeen:true})
    const nativePhoto=await h.cmd('clock.in',{commandId:'synthetic-lanyard-51',capturedAt:'2026-10-14T14:00:00Z',location:location('2026-10-14T14:00:00Z'),photo:btoa(String.fromCharCode(255,216,255,217)),photoConsent:true,photoNoticeSeen:true},nativeCookie)
    const nativeOut=await h.cmd('clock.out',{commandId:'synthetic-lanyard-52',capturedAt:'2026-10-14T15:00:00Z',location:location('2026-10-14T15:00:00Z'),breakMinutes:0,photo:btoa(String.fromCharCode(255,216,255,217)),photoConsent:true,photoNoticeSeen:true},nativeCookie)
    const photoIds=[photoId,kioskOut.value.result.kioskReceipt.photoId,nativePhoto.photoReceipt.photoId,nativeOut.photoReceipt.photoId]
    // Separate grant banks, private paid status and signed leave corrections travel through the CLI.
    const leavePerson=await h.person('LeaveArchive')
    await h.cmd('staff.save',{id:leavePerson.id,revision:leavePerson.revision,name:leavePerson.name,email:leavePerson.email,payrollId:leavePerson.payrollId,role:'staff',active:true,site:'Leave archive cafe',hourlyRate:'20.00',startDate:'2020-01-01'})
    const unpaidPolicy=await h.cmd('sickpolicy.save',{site:'Leave archive cafe',from:'2026-02-22',preset:'NYC_UPFRONT',code:'UNPAID'})
    const prenatalPolicy=await h.cmd('sickpolicy.save',{site:'Leave archive cafe',from:'2025-01-01',preset:'NY_PRENATAL',code:'PRENATAL'})
    const unpaidRequest=await h.cmd('sick.request',{policyId:unpaidPolicy.id,start:'2026-10-15T16:00:00Z',end:'2026-10-15T18:00:00Z',minutes:120,purpose:'childcare'},leavePerson.cookie)
    await h.cmd('sick.decide',{id:unpaidRequest.id,revision:unpaidRequest.revision,decision:'approved',reference:'synthetic-lanyard-120'})
    const prenatalRequest=await h.cmd('sick.request',{policyId:prenatalPolicy.id,start:'2026-10-16T16:00:00Z',end:'2026-10-16T18:00:00Z',minutes:120,purpose:'prenatal care'},leavePerson.cookie)
    const prenatalApproved=await h.cmd('sick.decide',{id:prenatalRequest.id,revision:prenatalRequest.revision,decision:'approved',reference:'synthetic-lanyard-121'})
    const leaveBatch=await h.cmd('payroll.prepare',{});assert.deepEqual(leaveBatch.lines.filter(l=>l.sickLine).map(l=>[l.minutes,l.costCents,l.payCode]),[[120,4000,'PRENATAL']]);await h.cmd('payroll.export',{id:leaveBatch.id,revision:leaveBatch.revision})
    files[leaveBatch.id]=(await h.send(`/api/lanyard/batches/${leaveBatch.id}.csv`,undefined,h.owner)).text
    await h.cmd('sick.correct',{id:prenatalApproved.id,revision:prenatalApproved.revision,minutes:60,reason:'synthetic-lanyard-122 reviewed correction'})
    const leaveAdjustment=await h.cmd('payroll.prepare',{});assert.deepEqual(leaveAdjustment.lines.filter(l=>l.sickLine).map(l=>[l.minutes,l.costCents]),[[-60,-2000]]);await h.cmd('payroll.export',{id:leaveAdjustment.id,revision:leaveAdjustment.revision})
    files[leaveAdjustment.id]=(await h.send(`/api/lanyard/batches/${leaveAdjustment.id}.csv`,undefined,h.owner)).text
    const calloutAt={'x-test-now':String(Date.parse('2026-10-19T14:00:00Z'))}
    const absence={staffId:leavePerson.id,start:'2026-10-19T16:00:00Z',end:'2026-10-19T18:30:00Z'}
    await h.cmd('availability.save',absence)
    const calloutRoster=await h.cmd('roster.prepare',{week:'2026-10-19',shifts:[{...absence,breakMinutes:30}]})
    await h.cmd('roster.publish',{id:calloutRoster.id,revision:calloutRoster.revision})
    const calloutShift=(await h.state()).shifts.find(x=>x.rosterId===calloutRoster.id)
    await h.cmd('shift.callout',{id:calloutShift.id,revision:calloutShift.revision},leavePerson.cookie,200,calloutAt)
    const linkedInput={calloutShiftId:calloutShift.id,policyId:prenatalPolicy.id,purpose:'prenatal care'}
    const linkedLeave=await h.cmd('sick.request',linkedInput,leavePerson.cookie,200,calloutAt)
    const donor=await h.person('DonationArchive'),recipient=await h.person('RecipientArchive')
    for(const worker of [donor,recipient])await h.cmd('staff.save',{id:worker.id,revision:worker.revision,name:worker.name,email:worker.email,payrollId:worker.payrollId,role:'staff',active:true,site:'Oregon archive cafe',hourlyRate:'20.00',startDate:'2020-01-01'})
    const donationPolicy=await h.cmd('sickpolicy.save',{site:'Oregon archive cafe',from:'2025-01-01',preset:'OR',code:'DONATED-SICK',donations:'yes'})
    const donorWork=await h.cmd('time.prepare',{staffId:donor.id,start:'2026-10-01T07:00:00Z',end:'2026-10-03T07:00:00Z',breakMinutes:0,site:'Oregon archive cafe',reason:'Approved donation source'});await h.cmd('time.approve',{id:donorWork.id,revision:donorWork.revision})
    const donationHeaders={'x-test-now':String(Date.parse('2026-10-27T12:00:00Z'))}
    const donation=await h.cmd('sicktransfer.prepare',{policyId:donationPolicy.id,donorId:donor.id,recipientId:recipient.id,date:'2026-10-27',minutes:60},h.owner,200,donationHeaders)
    const consented=await h.cmd('sicktransfer.consent',{id:donation.id,revision:donation.revision,consent:'yes'},donor.cookie,200,donationHeaders)
    await h.cmd('sicktransfer.decide',{id:consented.id,revision:consented.revision,decision:'approved'},h.owner,200,donationHeaders)
    await h.cmd('sickworker.save',{id:donationPolicy.id,revision:donationPolicy.revision,staffId:donor.id,from:'2026-10-28',classification:'unresolved',legalBasis:'Source review remains unresolved; do not infer eligibility',evidenceReference:'synthetic-lanyard-180',reviewReason:'Preserve donated history while reviewing future eligibility'},h.owner,200,{'x-test-now':String(Date.parse('2026-10-28T12:00:00Z'))})
    const retainedAudit=await h.cmd('audit.retain',{site:'',from:'2026-10-01',through:'2026-10-31',jurisdiction:'all',sourceVersion:(await h.state()).version,reason:'Preserve reviewed payroll audit sources',consent:true})
    assert.ok(retainedAudit.report.rows.some(r=>r.sourceId===first.id))
    const retainedDuty=await h.cmd('privacy.recordDuty',{sourceKind:'auditpackets',sourceId:retainedAudit.id,sourceRevision:retainedAudit.revision,preset:'federal-payroll',applicability:'applies',anchor:retainedAudit.createdAt.slice(0,10),reason:'Reviewed archive copy minimum',consent:true})
    const separateHold=await h.cmd('privacy.hold',{staffId:alex.id,type:'history',caseId:'synthetic-lanyard-archive-matter',hold:true,reason:'Independent archive hold',consent:true})
    const archivedAuditor=await h.person('ArchivedAuditor')
    const auditBusiness=await h.cmd('organization.business.save',{name:'Archive audit business'})
    const archiveLocation=await h.cmd('organization.location.save',{name:'Archive audit location',businessId:auditBusiness.id,site:'Archive cafe',timezone:'UTC'})
    const secondLocation=await h.cmd('organization.location.save',{name:'Archive second location',businessId:auditBusiness.id,site:'Archive second cafe',timezone:'UTC'})
    const pair={firstLocationId:archiveLocation.id,secondLocationId:secondLocation.id}
    const travelRule=await h.cmd('organization.travel.save',{...pair,minimumMinutes:15})
    await h.cmd('organization.travel.save',{...pair,id:travelRule.id,revision:travelRule.revision,minimumMinutes:30})
    const auditGrant=await h.cmd('access.audit.grant',{staffId:archivedAuditor.id,businessId:auditBusiness.id,site:'Archive cafe',employeeIds:[kioskPerson.id],jurisdictions:['unassigned'],classes:['breaks'],from:'2026-10-01',through:'2026-10-31',purpose:'Inspect archived punch exceptions',endsAt:'2027-10-27T12:00:00Z',wages:false,consent:true})
    const auditPath='/api/lanyard/audit?'+new URLSearchParams({grantId:auditGrant.id,site:'Archive cafe',from:'2026-10-01',through:'2026-10-31',jurisdiction:'unassigned'})
    const scopedAudit=await h.send(auditPath,undefined,archivedAuditor.cookie)
    assert.equal(scopedAudit.status,200,scopedAudit.text)
    assert.deepEqual(scopedAudit.value.rows.map(r=>r.sourceId).sort(),[kioskOut.value.result.timesheet.id,nativeOut.timesheet.id].sort())
    const homebaseFile=Buffer.from('Name,Email,Mobile Phone\nHomebase Staff,homebase@example.test,415-555-0120\n').toString('base64')
    const homebasePreview=await h.cmd('import.homebase.preview',{fileData:homebaseFile})
    const homebaseImport=await h.cmd('import.homebase.apply',{fileData:homebaseFile,fingerprint:homebasePreview.fingerprint})
    assert.equal(homebaseImport.job.state,'completed')
    const homebaseJournal=await h.cmd('import.journal',{jobId:homebaseImport.job.id})
    const tipEmployee=await h.person('ArchiveTipEmployee'),tipJob=await h.cmd('job.save',{name:'Archive tip service',skills:[],certifications:[]})
    await h.cmd('staff.save',{...pin(tipEmployee),name:tipEmployee.name,email:tipEmployee.email,payrollId:tipEmployee.payrollId,role:'staff',active:true,site:'Archive cafe'})
    await h.cmd('workforce.save',{staffId:tipEmployee.id,jobs:[tipJob.id],skills:[],certifications:[],sites:['Archive cafe'],preferences:[],minHours:0,maxHours:168,classification:'hourly employee',rates:[]})
    const tipTime=await h.cmd('time.prepare',{...work(tipEmployee.id),site:'Archive cafe',job:tipJob.id,reason:'Approved tip service'})
    await h.cmd('time.approve',pin(tipTime))
    const tipDraft=await h.cmd('tip.pool.prepare',{site:'Archive cafe',date:'2026-10-12',jobs:[tipJob.id],participants:[tipEmployee.id],inputs:[{reference:'Archived cash tips',cents:745}],declarationIds:[],reason:'Reviewed eligible employee and cash tips'})
    await h.cmd('tip.pool.approve',{...pin(tipDraft),consent:true})
    const tipShares=(await h.state(tipEmployee.cookie)).ownTipShares
    assert.equal(tipShares.length,1)
    const tipFlag=await h.cmd('tip.discrepancy.flag',{...pin(tipShares[0]),reason:'Please review the cash total.'},tipEmployee.cookie)
    const resolvedTip=await h.cmd('tip.discrepancy.resolve',{...pin(tipFlag),resolution:'The closing count matches the approved share.'})
    const originalChat=(await h.send('/api/lanyard/chat',undefined,h.owner)).value,originalAccess=(await h.send('/api/lanyard/access',undefined,h.owner)).value
    const calendarDigest=(await h.db.prepare('SELECT token_hash FROM l_calendar_feeds WHERE staff_id=?').bind(alex.id).first()).token_hash
    const calendarBefore=await h.send(calendarPath);assert.equal(calendarBefore.status,200);assert.ok(calendarBefore.text.includes('BEGIN:VEVENT'))
    const journal=await h.cmd('import.journal',{jobId:imported.job.id}),original=await h.state()
    const deputyJournal=await h.cmd('import.journal',{jobId:deputyImport.job.id})
    assert.equal(Buffer.from(deputyJournal.originals[0].original.base64,'base64').toString('utf8'),deputyCsv)
    const identity={auth:h.auth,owner:h.owner}
    await h.close();h=null
    const old=join(temporary,'before.rer'),later=join(temporary,'later.rer'),again=join(temporary,'again.rer')
    await command(source,['export','--output',old,'--no-queue'])
    const bytes=await readFile(old,'utf8');assert.ok(!bytes.includes(calendarPath.split('/').at(-1).replace('.ics','')));assert.ok(!bytes.includes(calendarDigest));assert.ok(bytes.includes('Temporary joiner'));assert.ok(!bytes.includes('Excluded secret'));assert.ok(!bytes.includes('token_hash'));assert.ok(!bytes.includes('scopes_json'));assert.ok(!bytes.includes('comparison.read'));for(const table of ['l_calendar_feeds','l_kiosk_devices','l_kiosk_pins','l_kiosk_sessions','l_kiosk_attempts'])assert.equal(bytes.split('\n').filter(Boolean).map(JSON.parse).filter(p=>p.kind==='part').flatMap(p=>p.items).some(i=>i.kind==='row'&&i.table===table),false,table)
    const exportedRows=bytes.split('\n').filter(Boolean).map(JSON.parse).filter(p=>p.kind==='part').flatMap(p=>p.items)
    assert.ok(!exportedRows.some(row=>row.kind==='row'&&row.table.startsWith('l_schedule_push_')))
    await command(restored,['import','--input',old,'--yes','--no-queue'])
    await command(restored,['export','--output',again,'--no-queue'])
    const rows=text=>text.split('\n').filter(Boolean).map(JSON.parse).filter(r=>r.kind==='part')
    assert.ok(rows(bytes).length>0);assert.deepEqual(rows(await readFile(again,'utf8')),rows(bytes))
    // The restored installation holds the same records and files; sessions and agent keys stayed behind, so the archived owner signs in anew.
    h=await harness({root:restored,...identity})
    await h.state(identity.owner,401)
    assert.equal((await h.send('/api/lanyard/agent/context',undefined,'',{authorization:`Bearer ${agentKey.token}`})).status,401)
    const owner=await h.signIn(h.auth.OWNER_EMAIL),back=await h.state(owner)
    assert.deepEqual(back.agentKeys,[])
    assert.deepEqual(await h.cmd('import.journal',{jobId:homebaseImport.job.id},owner),homebaseJournal)
    for(const kind of ['businesses','locations','travelrules'])assert.deepEqual(back[kind],original[kind],kind)
    assert.equal((await h.send(calendarPath)).status,404,'archived calendar credentials grant no restored authority')
    const restoredAlex=await h.signIn(alex.email),freshCalendar=await h.cmd('calendar.issue',{revision:0,consent:'yes'},restoredAlex),restoredCalendar=await h.send(new URL(freshCalendar.url).pathname)
    assert.equal(restoredCalendar.status,200);assert.equal(restoredCalendar.text,calendarBefore.text,'retained event identities, instants and sequences survive restore under new authority')
    const restoredPush=await h.state(restoredAlex)
    assert.deepEqual(restoredPush.schedulenotices.find(n=>n.id===pushNotice.id),pushNotice)
    assert.deepEqual(restoredPush.noticepreferences,[quietHours])
    assert.equal(restoredPush.schedulePushOutcomes,undefined)
    assert.deepEqual(await h.cmd('schedule.push.status',{endpoint:pushDevice.endpoint},restoredAlex),{active:false})
    const restoredPushKey=await h.cmd('schedule.push.prepare',{},restoredAlex)
    assert.ok(restoredPushKey.publicKey!==originalPushKey.publicKey,'the restored installation signs with its own key')
    await h.state(tipEmployee.cookie,401)
    const restoredTips=await h.state(await h.signIn(tipEmployee.email))
    assert.deepEqual(restoredTips.ownTipShares,tipShares)
    assert.deepEqual(restoredTips.tipdiscrepancies,[resolvedTip])
    assert.deepEqual((await h.state(restoredAlex)).tipdiscrepancies,[])
    assert.deepEqual(back.tipdiscrepancies,[resolvedTip])
    for(const kind of ['tippools','payinputs'])assert.deepEqual(back[kind],original[kind],kind)
    assert.deepEqual(back.kiosks,[])
    assert.equal((await h.send('/api/lanyard/kiosk/state',undefined,kioskCookie)).status,403)
    assert.equal((await h.send('/api/lanyard/kiosk/signin',{email:kioskPerson.email,pin:'123456'},enrolled.cookie)).status,403)
    assert.deepEqual((await h.send('/api/lanyard/chat',undefined,owner)).value,originalChat)
    assert.deepEqual((await h.send('/api/lanyard/access',undefined,owner)).value,originalAccess)
    for(const kind of ['kioskreceipts','photoreceipts','photopolicies','photonotices','geofences','georeceipts'])assert.deepEqual(back[kind],original[kind],kind)
    const photo=await h.mf.dispatchFetch(h.origin+'/api/lanyard/kiosk-photos/'+photoId,{headers:{cookie:owner}})
    assert.equal(photo.status,200);assert.deepEqual([...new Uint8Array(await photo.arrayBuffer())],[255,216,255,217])
    for(const id of photoIds){const r=await h.mf.dispatchFetch(h.origin+'/api/lanyard/kiosk-photos/'+id,{headers:{cookie:owner}});assert.equal(r.status,200);assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[255,216,255,217])}
    assert.equal((await h.send('/api/lanyard/agent/fairness/compare?week=2026-10-12&site=synthetic-scope-cafe',undefined,'',{authorization:`Bearer ${agentKey.token}`})).status,401)
    const freshKey=await h.cmd('agent.create',{label:'Restored preparation only'},owner);assert.deepEqual(freshKey.scopes,[]);assert.deepEqual(freshKey.cafes,[])
    assert.equal((await h.send('/api/lanyard/agent/fairness/compare?week=2026-10-12&site=synthetic-scope-cafe',undefined,'',{authorization:`Bearer ${freshKey.token}`})).status,404)
    assert.equal(back.sickpolicies.length,3)
    assert.deepEqual(back.sicktransfers,original.sicktransfers)
    const donationBalances=(await h.send('/api/lanyard/sick-balances?asOf=2026-10-27',undefined,owner)).value.filter(r=>r.policyId===donationPolicy.id)
    assert.deepEqual([donationBalances.find(r=>r.staffId===donor.id).balanceMinutes,donationBalances.find(r=>r.staffId===recipient.id).balanceMinutes],[36,60])
    assert.deepEqual(back.sickpolicies,original.sickpolicies)
    const donorSession=await h.signIn(donor.email)
    const eligibilityRefusal=await h.cmd('sick.request',{policyId:donationPolicy.id,start:'2026-10-29T16:00:00Z',end:'2026-10-29T17:00:00Z',minutes:60,purpose:'illness'},donorSession,409)
    assert.match(eligibilityRefusal.error,/eligibility needs review/,'restored employment review still fences future use')
    assert.deepEqual(back.sickuses,original.sickuses)
    assert.deepEqual(back.sickuses.filter(u=>u.status==='approved').map(u=>[u.paid,u.minutes,u.costCents]).sort((a,b)=>Number(a[0])-Number(b[0])),[[false,120,0],[true,60,2000]])
    assert.deepEqual(back.leave.find(l=>l.id===linkedLeave.leaveId),original.leave.find(l=>l.id===linkedLeave.leaveId))
    assert.deepEqual(back.sickuses.find(u=>u.id===linkedLeave.id),linkedLeave)
    const restoredCaller=await h.signIn(leavePerson.email)
    const duplicate=await h.cmd('sick.request',linkedInput,restoredCaller,409,calloutAt)
    assert.match(duplicate.error,/already has a paid leave request/)
    const leaveBalances=(await h.send('/api/lanyard/sick-balances?asOf=2026-10-16',undefined,owner)).value.filter(r=>r.staffId===leavePerson.id)
    assert.deepEqual(leaveBalances.map(r=>[r.preset,r.balanceMinutes]).sort(),[['NYC_UPFRONT',1800],['NY_PRENATAL',1140]])
    assert.deepEqual(back.auditgrants,original.auditgrants)
    assert.equal((await h.send(auditPath,undefined,archivedAuditor.cookie)).status,401)
    const restoredAuditor=await h.signIn(archivedAuditor.email)
    const restoredAudit=await h.send(auditPath,undefined,restoredAuditor)
    assert.equal(restoredAudit.status,200,restoredAudit.text);assert.deepEqual(restoredAudit.value.rows,scopedAudit.value.rows)
    assert.equal((await h.send('/api/lanyard/state',undefined,restoredAuditor)).status,403)
    assert.deepEqual(back.recordduties,original.recordduties)
    assert.equal(back.recordduties.find(d=>d.id===retainedDuty.id).retainThrough,retainedDuty.retainThrough)
    const restoredReview=await h.cmd('privacy.records.review',{sourceKind:'auditpackets',sourceId:retainedAudit.id},owner)
    assert.ok(restoredReview.holds.some(hold=>hold.id===separateHold.id))
    assert.deepEqual(back.auditpackets,original.auditpackets)
    assert.deepEqual((await h.send('/api/lanyard/audit-packets/'+retainedAudit.id,undefined,owner)).value,retainedAudit)
    assert.deepEqual(back.logbook,original.logbook)
    assert.deepEqual(back.clockrules,original.clockrules)
    const restoredLog=await h.send(logExportPath,undefined,owner)
    assert.equal(restoredLog.status,200)
    assert.equal(restoredLog.text.split('\r\nExported ')[0],logExport.text.split('\r\nExported ')[0])
    assert.equal((await h.send(`/api/lanyard/logbook/${logged.id}/files/${firstLog.attachments[0].id}`,undefined,owner)).text,'historical file')
    assert.deepEqual(back.shiftwork,original.shiftwork);assert.deepEqual(back.taskanswers,original.taskanswers)
    assert.equal((await h.send(`/api/lanyard/handover/${answer.id}/files/${answer.attachment.id}`,undefined,owner)).text,'Retained blocker file')
    for(const [i,file] of logged.attachments.entries())assert.equal((await h.send(`/api/lanyard/logbook/${logged.id}/files/${file.id}`,undefined,owner)).text,['floor inspection','incident report'][i])
    for(const kind of ['staff','rosters','shifts','timesheets','batches','paygroups','periods','holidays','holidayrules','holidaypay','premiumrules','premiuminputs'])assert.deepEqual(back[kind],original[kind],kind)
    assert.deepEqual(back.events.map(e=>e.id),original.events.map(e=>e.id))
    assert.equal((await h.send('/api/lanyard/audit-packets/'+retainedAudit.id+'.csv',undefined,owner)).text,retainedAudit.csv)
    for(const [id,text] of Object.entries(files))assert.equal((await h.send(`/api/lanyard/batches/${id}.csv`,undefined,owner)).text,text)
    assert.deepEqual(await h.cmd('import.journal',{jobId:imported.job.id},owner),journal)
    assert.deepEqual(await h.cmd('import.journal',{jobId:deputyImport.job.id},owner),deputyJournal)
    assert.deepEqual((await h.cmd('import.preview',{csv:deputyCsv},owner)).existingJob,{id:deputyImport.job.id,state:'completed'})
    assert.deepEqual(await h.cmd('import.history.read',{batchId:historyPreview.fingerprint},owner),historical)
    assert.deepEqual(await h.cmd('import.history.apply',historicalInput,owner),historical)
    assert.deepEqual((await h.cmd('import.history.preview',historicalSource,owner)).historyPreview.totals.existing,{rows:1,minutes:420})
    assert.equal((await h.state(await h.signIn(alex.email))).shifts[0].label,'Morning service')
    await h.close();h=null
    await command(restored,['import','--input',old,'--yes','--no-queue'],4)
    const corrupt=join(temporary,'corrupt.rer');await writeFile(corrupt,bytes.replace('Temporary joiner','Changed joiner'),{mode:0o600})
    // Checksum damage is a transfer failure (1); restore policy conflicts remain 4.
    await command(erased,['import','--input',corrupt,'--yes','--no-queue'],1)
    h=await harness({root:source,...identity});const reopened=await h.signIn(h.auth.OWNER_EMAIL)
    // Activity survives a restart of the same installation.
    assert.deepEqual((await h.state(reopened)).events.map(e=>e.id),original.events.map(e=>e.id))
    // Photo erasure alone fences older backups before any identity is erased.
    await h.cmd('photo.hold',{staffId:kioskPerson.id,hold:true,reason:'Archive hold proof'},reopened)
    await h.cmd('photo.erase',{staffId:kioskPerson.id,mode:'retention',consent:true,reason:'Expired photo archive proof'},reopened,409)
    await h.cmd('photo.hold',{staffId:kioskPerson.id,hold:false,reason:'Employer released archive hold'},reopened)
    const employee=(await h.state(reopened)).staff.find(x=>x.id===kioskPerson.id)
    await h.cmd('staff.save',{id:employee.id,revision:employee.revision,name:employee.name,email:employee.email,payrollId:employee.payroll_id,role:employee.role,site:employee.site,active:false},reopened)
    const erasure=await h.cmd('photo.erase',{staffId:kioskPerson.id,mode:'former',consent:true,reason:'Former employee expired photo bytes'},reopened)
    assert.equal(erasure.erased,4)
    const photoLater=join(temporary,'photo-later.rer')
    await h.close();h=null
    await command(source,['export','--output',photoLater,'--no-queue'])
    await command(photoErased,['import','--input',old,'--journal',photoLater,'--yes','--no-queue'],4)
    await command(photoErased,['import','--input',photoLater,'--yes','--no-queue'])
    h=await harness({root:photoErased,...identity});const photoOwner=await h.signIn(h.auth.OWNER_EMAIL),photoBack=await h.state(photoOwner)
    for(const id of photoIds)assert.equal((await h.send('/api/lanyard/kiosk-photos/'+id,undefined,photoOwner)).status,404)
    assert.ok(photoBack.photoreceipts.every(r=>r.photoId===null&&r.erasedAt))
    assert.ok(photoBack.kioskreceipts.every(r=>r.photoId===null&&r.erasedAt))
    for(const id of [kioskOut.value.result.timesheet.id,nativeOut.timesheet.id]){const t=photoBack.timesheets.find(t=>t.id===id);assert.equal(t.minutes,60);assert.equal(t.photoReview.length,2);assert.ok(t.photoReview.every(p=>!p.photoId&&p.erasedAt))}
    await h.close();h=null
    h=await harness({root:source,...identity});const erasedOwner=await h.signIn(h.auth.OWNER_EMAIL)
    // Coordinate erasure independently fences an archive already stripped of photos.
    for(const receipt of (await h.state(erasedOwner)).georeceipts)await h.cmd('location.erase',{id:receipt.id,revision:receipt.revision,reason:'Expired punch coordinates',consent:true},erasedOwner)
    const locationLater=join(temporary,'location-later.rer')
    await h.close();h=null
    await command(source,['export','--output',locationLater,'--no-queue'])
    await command(locationErased,['import','--input',photoLater,'--journal',locationLater,'--yes','--no-queue'],4)
    await command(locationErased,['import','--input',locationLater,'--yes','--no-queue'])
    h=await harness({root:locationErased,...identity});const locationOwner=await h.signIn(h.auth.OWNER_EMAIL),locationBack=await h.state(locationOwner)
    assert.equal(locationBack.georeceipts.length,2);assert.ok(locationBack.georeceipts.every(r=>r.latitude===undefined&&r.longitude===undefined&&r.erasedAt))
    const locatedTime=locationBack.timesheets.find(t=>t.id===nativeOut.timesheet.id);assert.equal(locatedTime.minutes,60);assert.equal(locatedTime.locationReview.length,2)
    await h.close();h=null
    h=await harness({root:source,...identity});const finalOwner=await h.signIn(h.auth.OWNER_EMAIL)
    const former=(await h.state(finalOwner)).staff.find(x=>x.id===alex.id)
    await h.cmd('staff.save',{id:former.id,revision:former.revision,name:former.name,email:former.email,payrollId:former.payrollId,role:former.role,active:false},finalOwner)
    await h.cmd('privacy.erase',{staffId:alex.id,type:'history',...privacyConsent},finalOwner,409)
    const noteResult=await h.cmd('privacy.erase',{staffId:alex.id,type:'notes',...privacyConsent},finalOwner)
    assert.ok(noteResult.erased.includes(privacyNote.id))
    await h.close();h=null
    const noteLater=join(temporary,'note-later.rer')
    await command(source,['export','--output',noteLater,'--no-queue'])
    await command(noteErased,['import','--input',locationLater,'--journal',noteLater,'--yes','--no-queue'],4)
    await command(noteErased,['import','--input',noteLater,'--yes','--no-queue'])
    h=await harness({root:noteErased,...identity});const noteOwner=await h.signIn(h.auth.OWNER_EMAIL)
    const employeeExport=await h.cmd('privacy.export',{staffId:alex.id,...privacyConsent},noteOwner)
    assert.ok(!JSON.stringify(employeeExport).includes('synthetic-lanyard-61'))
    const restoredNotes=JSON.stringify((await h.db.prepare("SELECT data FROM l_records WHERE kind='notes'").all()).results),restoredResults=JSON.stringify((await h.db.prepare('SELECT result FROM l_commands').all()).results)
    for(const retained of [restoredNotes,restoredResults])assert.ok(!retained.includes('synthetic-lanyard-61'),'later archive contains no erased note text or saved result copy')
    assert.equal((await h.db.prepare('SELECT count(*) AS n FROM l_note_files WHERE note_id=?').bind(privacyNote.id).first()).n,0,'later archive contains no erased journal file')
    assert.equal((await h.send(`/api/lanyard/notes/${privacyNote.id}/files/${privacyNote.attachment.id}`,undefined,noteOwner)).status,404)
    assert.ok(employeeExport.timesheets.some(t=>t.id===first.id))
    assert.equal((await h.cmd('privacy.review',{staffId:alex.id},noteOwner)).holds.find(x=>x.id===historyHold.id).hold,true)
    await h.cmd('privacy.erase',{staffId:alex.id,type:'history',...privacyConsent},noteOwner,409)
    await h.close();h=null
    h=await harness({root:source,...identity});const finalAgain=await h.signIn(h.auth.OWNER_EMAIL)
    await h.cmd('staff.erase',{id:p.id,revision:1},finalAgain);await h.close();h=null
    await command(source,['export','--output',later,'--no-queue'])
    await command(erased,['import','--input',old,'--journal',later,'--yes','--no-queue'],4)
    await command(erased,['import','--input',later,'--yes','--no-queue'])
    const proxy=await getPlatformProxy({configPath:join(erased,'wrangler.jsonc'),persist:{path:join(erased,'.wrangler/state/v3')},remoteBindings:false})
    try { assert.equal((await proxy.env.DB.prepare('SELECT name FROM l_staff WHERE id=?').bind(p.id).first()).name,'Erased staff') }
    finally { await proxy.dispose() }
  } finally { if(h)await h.close();await rm(temporary,{recursive:true,force:true}) }
})

test('COST-001 and ARCHIVE-001: a public CLI archive preserves labor overrun review receipts and audit history', {timeout:120_000}, async()=>{
 const temporary=await mkdtemp(join(tmpdir(),'lanyard-cost-archive-')),source=join(temporary,'source'),restored=join(temporary,'restored')
 const week='2026-10-12',costPath=`/api/lanyard/cost?week=${week}&site=`
 let h
 try{
  await checkout(source);await checkout(restored)
  await exec(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),'d1','migrations','apply','foundation','--local'],{cwd:source,env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'},maxBuffer:2e6})
  h=await harness({root:source})
  const alex=await h.cmd('staff.save',{name:'Alex',email:'alex@venue.example',payrollId:'ALEX',role:'staff',active:true,hourlyRate:'20.00'})
  const time=await h.cmd('time.prepare',{...work(alex.id),reason:'Recorded service time'})
  await h.cmd('time.approve',{id:time.id,revision:time.revision})
  await h.cmd('forecast.save',{week,site:'',days:Array(7).fill(0),revision:0,jobBudgets:[{job:'',weeklyCents:100,days:Array(7).fill(null)}]})
  const costBefore=await h.send(costPath,undefined,h.owner)
  assert.equal(costBefore.status,200)
  assert.equal(costBefore.value.overruns.length,1)
  const review=await h.cmd('cost.overrun.review',{week,site:'',basis:costBefore.value.overruns[0].basis,reason:'Covered additional service'})
  const identity={auth:h.auth,owner:h.owner}
  await h.close();h=null
  const archive=join(temporary,'before.rer'),roundTrip=join(temporary,'after.rer')
  await command(source,['export','--output',archive,'--no-queue'])
  await command(restored,['import','--input',archive,'--yes','--no-queue'])
  await command(restored,['export','--output',roundTrip,'--no-queue'])
  const parts=async file=>(await readFile(file,'utf8')).trim().split('\n').map(JSON.parse).filter(row=>row.kind==='part')
  assert.deepEqual(await parts(roundTrip),await parts(archive),'the archive preserves every stored overrun review field')
  h=await harness({root:restored,...identity})
  await h.state(identity.owner,401)
  const owner=await h.signIn(h.auth.OWNER_EMAIL),costAfter=await h.send(costPath,undefined,owner)
  assert.equal(costAfter.status,200)
  assert.deepEqual(costAfter.value.overruns[0].review,review)
  assert.deepEqual(costAfter.value.actual,costBefore.value.actual)
  assert.ok((await h.state(owner)).events.some(e=>e.action==='cost.overrun.review'&&e.entityId===review.id))
 }finally{if(h)await h.close();await rm(temporary,{recursive:true,force:true})}
})

test('ARCHIVE-001 LOG-001: custom logbook entries retain their category, versions, receipts and files without the edition configuration', {timeout:300_000}, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'lanyard-custom-log-'))
  const source = join(temporary, 'source'), restored = join(temporary, 'restored'), archive = join(temporary, 'data.rer')
  let h
  try {
    await checkout(source)
    await checkout(restored)
    await exec(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), 'd1', 'migrations', 'apply', 'foundation', '--local'],
      {cwd:source, env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'}, maxBuffer:2e6})
    h = await harness({root:source, customization:{lanyard}})
    const lead = await h.person('OpeningLead', 'manager')
    const input = {site:'', date:'2026-10-12', category:'site-access', text:'Gate locked', mentions:[lead.id], staffId:lead.id,
      attachments:[{name:'gate.txt', type:'text/plain', data:btoa('Gate inspection')}]}
    const entry = await h.cmd('log.save', input)
    const read = await h.cmd('log.read', {id:entry.id, revision:entry.revision}, lead.cookie)
    const corrected = await h.cmd('log.save', {...input, id:read.id, revision:read.revision, text:'Gate opened', attachments:[]})
    const before = (await h.state()).logbook
    assert.deepEqual(before, [corrected])
    const identity = {auth:h.auth, owner:h.owner}
    await h.close(); h = null

    await command(source, ['export', '--output', archive, '--no-queue'])
    await command(restored, ['import', '--input', archive, '--yes', '--no-queue'])
    h = await harness({root:restored, ...identity, customization:{lanyard:{}}})
    const owner = await h.signIn(h.auth.OWNER_EMAIL)
    const search = '/api/lanyard/logbook?category=site-access'
    assert.deepEqual((await h.send(search, undefined, owner)).value, before)
    const path = `/api/lanyard/logbook/${entry.id}`
    const file = await h.send(`${path}/files/${entry.attachments[0].id}`, undefined, owner)
    assert.equal(file.status, 200)
    assert.equal(file.text, 'Gate inspection')
    assert.equal((await h.send(`${path}/export`, undefined, owner)).status, 409)
    await h.cmd('log.save', input, owner, 400)
    await h.cmd('log.save', {...input, id:corrected.id, revision:corrected.revision, text:'Gate issue closed', attachments:[]}, owner)
  } finally {
    await h?.close()
    await rm(temporary, {recursive:true, force:true})
  }
})

test('LINK-001: public CLI archive round trip preserves a partner draft and replay data while excluding partner credential authority', {timeout:300_000}, async()=>{
 const temporary=await mkdtemp(join(tmpdir(),'lanyard-partner-archive-')),source=join(temporary,'source'),restored=join(temporary,'restored')
 let h
 try{
  for(const root of [source,restored])await checkout(root)
  await exec(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),'d1','migrations','apply','foundation','--local'],{cwd:source,env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'},maxBuffer:2e6})
  h=await harness({root:source})
  const person=await h.person('synthetic-lanyard-90'),site='synthetic-lanyard-91'
  await h.cmd('staff.save',{id:person.id,revision:person.revision,name:person.name,email:person.email,payrollId:person.payrollId,role:'staff',active:true,site})
  await h.cmd('availability.save',{staffId:person.id,start:'2026-10-12T00:00:00Z',end:'2026-10-19T23:00:00Z'})
  const create={label:'synthetic-lanyard-92',site,requestId:crypto.randomUUID()},key=await h.cmd('partner.create',create)
  const headers={authorization:`Bearer ${key.token}`,'idempotency-key':'synthetic-lanyard-93'},context=(await h.send('/api/lanyard/partner/v1/context',undefined,'',headers)).value
  const input={contextVersion:context.contextVersion,week:'2026-10-12',shifts:[{...work(person.id),site}]}
  const draft=await h.send('/api/lanyard/partner/v1/roster-drafts',input,'',headers)
  assert.equal(draft.status,200,draft.text);assert.equal(draft.value.result.status,'draft')
  assert.deepEqual((await h.send('/api/lanyard/partner/v1/roster-drafts',input,'',headers)).value,draft.value)
  const receiverUrl='http://127.0.0.1:9999/archive-receiver',webhook=await h.cmd('partner.webhook.create',{label:'Archive receiver',site,url:receiverUrl,requestId:crypto.randomUUID()})
  const publication=await h.cmd('roster.prepare',{week:'2026-10-19',shifts:[{...work(person.id),start:'2026-10-19T14:00:00Z',end:'2026-10-19T22:00:00Z',site}]})
  await h.cmd('roster.publish',{id:publication.id,revision:publication.revision})
  const original=await h.state(),identity={auth:h.auth,owner:h.owner}
  assert.equal(original.partnerWebhooks.deliveries[0].status,'pending')
  await h.close();h=null
  const archive=join(temporary,'partner.rer')
  await command(source,['export','--output',archive,'--no-queue'])
  const bytes=await readFile(archive,'utf8'),rows=bytes.split('\n').filter(Boolean).map(JSON.parse).filter(p=>p.kind==='part').flatMap(p=>p.items)
  assert.ok(rows.some(r=>r.kind==='row'&&r.table==='l_records'),'real installation records are exported')
  assert.ok(!rows.some(r=>r.kind==='row'&&['l_partner_keys','l_partner_webhooks','l_partner_webhook_deliveries'].includes(r.table)),'populated partner credentials and webhook outbox never travel')
  for(const value of [key.token,'token_hash','synthetic-lanyard-92',webhook.webhookSecret,receiverUrl])assert.ok(!bytes.includes(value),'private partner configuration is excluded')
  await command(restored,['import','--input',archive,'--yes','--no-queue'])
  h=await harness({root:restored,...identity});await h.state(identity.owner,401)
  const owner=await h.signIn(h.auth.OWNER_EMAIL),back=await h.state(owner)
  assert.deepEqual(back.partnerKeys,[]);assert.deepEqual(back.rosters,original.rosters);assert.deepEqual(back.shifts,original.shifts)
  assert.deepEqual(back.partnerWebhooks,{subscriptions:[],deliveries:[]})
  assert.deepEqual(back.events.filter(e=>e.action.startsWith('partner.webhook.')),original.events.filter(e=>e.action.startsWith('partner.webhook.')))
  assert.equal((await h.send('/api/lanyard/partner/v1/context',undefined,'',headers)).status,401)
  assert.equal((await h.send('/api/lanyard/partner/v1/roster-drafts',input,'',headers)).status,401)
  const fresh=await h.cmd('partner.create',{...create,requestId:crypto.randomUUID()},owner),freshHeaders={...headers,authorization:`Bearer ${fresh.token}`}
  assert.equal((await h.send('/api/lanyard/partner/v1/roster-drafts',input,'',freshHeaders)).status,409,'another credential cannot inherit an archived replay identity')
  const after=await h.state(owner);assert.deepEqual(after.rosters,back.rosters);assert.deepEqual(after.shifts,back.shifts)
 }finally{if(h)await h.close();await rm(temporary,{recursive:true,force:true})}
})

test('POLICY-002: public CLI archive round trip preserves the exact employee consent decision', {timeout:300_000}, async()=>{
  const temporary=await mkdtemp(join(tmpdir(),'lanyard-consent-archive-'))
  const source=join(temporary,'source'),restored=join(temporary,'restored'),archive=join(temporary,'consent.rer')
  const now='2026-10-27T12:00:00Z',week='2026-11-02',site='Archive cafe'
  const start=week+'T14:00:00Z',end=week+'T22:00:00Z',pin=r=>({id:r.id,revision:r.revision})
  let h
  try {
    for(const root of [source,restored])await checkout(root)
    await exec(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),'d1','migrations','apply','foundation','--local'],{cwd:source,env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'},maxBuffer:2e6})
    h=await harness({root:source,now})
    const employee=await h.person('ConsentArchive'),coworker=await h.person('ConsentCoworker')
    await h.cmd('availability.save',{start,end},employee.cookie)
    const roster=await h.cmd('roster.prepare',{week,shifts:[{staffId:employee.id,site,start,end,breakMinutes:30}]})
    await h.cmd('roster.publish',pin(roster))
    const shift=(await h.state()).shifts.find(r=>r.rosterId===roster.id)
    await h.cmd('schedule.post',{week,site})
    await h.cmd('fairwork.save',{site,preset:'Seattle',industry:'food-service',employees:500,locations:40,localEmployees:18,reason:'Reviewed coverage for the archive cafe'})
    const review=await h.cmd('fairwork.preview',{shiftId:shift.id,shiftRevision:shift.revision,action:'change',start:week+'T15:00:00Z',end,reason:'Later opening for the delivery'})
    const request=await h.cmd('fairwork.consent.request',pin(review))
    const decision=await h.cmd('fairwork.consent.respond',{...pin(request),decision:'accepted'},employee.cookie)
    const original=await h.state(),identity={auth:h.auth,owner:h.owner}
    assert.deepEqual(original.fairworkconsents,[decision])
    assert.equal(decision.status,'accepted')
    assert.equal(decision.proposed.breakMinutes,30)
    await h.close();h=null

    await command(source,['export','--output',archive,'--no-queue'])
    await command(restored,['import','--input',archive,'--yes','--no-queue'])
    const exportedRows=async file=>(await readFile(file,'utf8')).split('\n').filter(Boolean).map(JSON.parse).filter(part=>part.kind==='part')
    const reexport=join(temporary,'restored.rer')
    await command(restored,['export','--output',reexport,'--no-queue'])
    assert.deepEqual(await exportedRows(reexport),await exportedRows(archive))

    h=await harness({root:restored,now,...identity})
    await h.state(employee.cookie,401)
    const owner=await h.signIn(h.auth.OWNER_EMAIL),back=await h.state(owner)
    for(const kind of ['fairworkpolicies','fairworkreviews','fairworkconsents','shifts','events'])assert.deepEqual(back[kind],original[kind],kind)
    assert.deepEqual((await h.state(await h.signIn(employee.email))).fairworkconsents,[decision])
    assert.deepEqual((await h.state(await h.signIn(coworker.email))).fairworkconsents,[])
  }finally{if(h)await h.close();await rm(temporary,{recursive:true,force:true})}
})

test('CUTOFF-001: public CLI archive preserves the pending private follow-up and its attested reply for manager approval', {timeout:300_000}, async()=>{
 const temporary=await mkdtemp(join(tmpdir(),'lanyard-cutoff-archive-')),source=join(temporary,'source'),restored=join(temporary,'restored')
 let h
 try{
  await checkout(source);await checkout(restored)
  await exec(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),'d1','migrations','apply','foundation','--local'],{cwd:source,env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'},maxBuffer:2e6})
  h=await harness({root:source})
  const employee=await h.person('ArchiveCutoff'),manager=await h.person('ArchiveReviewer','manager')
  const start='2026-09-29T16:00:00Z',end='2026-09-30T00:00:00Z'
  const period=await h.cmd('period.save',{start:'2026-09-29',end:'2026-09-29'})
  const template=await h.cmd('payroll.template.save',{name:'Archive hours',approved:true,header:true,columns:[{field:'employee',header:'Employee'},{field:'minutes',header:'Minutes'}],groupBy:[],employees:{},codes:{},jobs:{},locations:{}})
  const now=Date.now()
  await h.cmd('cutoff.save',{periodId:period.id,periodRevision:period.revision,templateId:template.id,templateRevision:template.revision,revision:0,cutoffAt:new Date(now+3600000).toISOString(),reason:'Reviewed payroll cutoff for archive',reviewed:true})
  await h.cmd('clock.in',{commandId:crypto.randomUUID(),capturedAt:start},employee.cookie)
  const cron=await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(now),cron:'*/15 * * * *'})
  assert.equal(cron.outcome,'ok')
  const [prompt]=(await h.state(employee.cookie)).cutoffcases
  const {timesheet}=await h.cmd('time.cutoff.reply',{id:prompt.id,revision:prompt.revision,end,breakMinutes:27,attest:true},employee.cookie)
  const before=await h.state(employee.cookie)
  assert.equal(before.cutoffcases[0].status,'awaiting_approval')
  const identity={auth:h.auth,owner:h.owner}
  await h.close();h=null

  const archive=join(temporary,'cutoff.rer'),exportedAgain=join(temporary,'restored.rer')
  await command(source,['export','--output',archive,'--no-queue'])
  await command(restored,['import','--input',archive,'--yes','--no-queue'])
  await command(restored,['export','--output',exportedAgain,'--no-queue'])
  const parts=async path=>(await readFile(path,'utf8')).split('\n').filter(Boolean).map(JSON.parse).filter(row=>row.kind==='part')
  assert.deepEqual(await parts(exportedAgain),await parts(archive))

  h=await harness({root:restored,...identity})
  await h.state(employee.cookie,401)
  const employeeSession=await h.signIn(employee.email),managerSession=await h.signIn(manager.email)
  const after=await h.state(employeeSession)
  assert.deepEqual(after.cutoffcases,before.cutoffcases)
  assert.deepEqual(after.timesheets,before.timesheets)
  assert.deepEqual((await h.state(managerSession)).cutoffcases,[])
  await h.cmd('time.approve',{id:timesheet.id,revision:timesheet.revision},managerSession)
  assert.equal((await h.state(employeeSession)).cutoffcases[0].status,'approved')
 }finally{await h?.close();await rm(temporary,{recursive:true,force:true})}
})
