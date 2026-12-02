import assert from 'node:assert/strict'
import {readFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from '@playwright/test'
import {harness} from './harness.mjs'
import {tipFixture} from './tipcredit-journey.mjs'
import {pin} from './workforce-journey.mjs'

// Report fixtures record earlier qualifying employment through the same owner
// review door as an installation bringing its existing staff history into Lanyard.
const reviewedLeaveService=(h,policy,staffId,from)=>h.cmd('sickworker.save',{
 ...pin(policy),staffId,from,classification:'covered',qualifiedFrom:'2024-03-31',
 legalBasis:'Employer-reviewed prior qualifying service in continuous employment',
 evidenceReference:'synthetic-lanyard-audit-eligibility',reviewReason:'Record prior service before the reported leave without changing worked sources',
},h.owner,200,{'x-test-now':String(Date.parse(from+'T12:00:00Z'))})

export async function auditFixture(h){
 const f=await tipFixture(h,'2026-10-27')
 await h.cmd('tipcredit.save',{site:'Austin',state:'TX',minimumWage:'7.25',from:'2020-01-01',tippedJobs:[f.server.id]})
 const alex=await h.person('Alex'),foreign=await h.person('Foreign')
 await h.cmd('minor.save',{staffId:alex.id,birthDate:'2011-01-01',state:'CA',permit:'synthetic-lanyard-permit',permitThrough:'2026-12-31',calendarFrom:'2026-10-01',calendarThrough:'2026-10-31',schoolDays:['2026-10-09'],schoolStart:'08:00',schoolEnd:'15:00'})
 const manual=await h.cmd('time.prepare',{staffId:alex.id,site:'Austin',start:'2026-10-10T08:00:00Z',end:'2026-10-10T16:00:00Z',breakMinutes:30,reason:'Missed phone punch'})
 await h.cmd('time.edit',{...pin(manual),start:manual.start,end:'2026-10-10T15:30:00Z',breakMinutes:30,reason:'Checked closing record'})
 await h.cmd('time.prepare',{staffId:foreign.id,site:'Mission',start:'2026-10-10T08:00:00Z',end:'2026-10-10T16:00:00Z',breakMinutes:0,reason:'Foreign private reason'})
 await h.cmd('roundrule.save',{site:'Austin',from:'2020-01-01',method:'nearest',increment:15,apply:'capture'})
 await h.cmd('breakrule.save',{site:'Austin',mealAfterMinutes:300,mealMinutes:30,waiveUpTo:0,restEveryMinutes:240,restMinutes:10,premium:true})
 await h.cmd('clock.in',{commandId:'synthetic-lanyard-audit-in',capturedAt:'2026-10-22T15:07:00Z'},f.riley.cookie)
 const {timesheet}=await h.cmd('clock.out',{commandId:'synthetic-lanyard-audit-out',capturedAt:'2026-10-22T23:08:00Z',breakMinutes:0},f.riley.cookie)
 const future=await h.cmd('roster.prepare',{week:'2026-11-02',shifts:[{staffId:f.riley.id,site:'Austin',job:f.server.id,start:'2026-11-02T17:00:00Z',end:'2026-11-03T01:00:00Z',breakMinutes:0}]})
 await h.cmd('availability.save',{staffId:f.riley.id,start:'2026-11-01T00:00:00Z',end:'2026-11-04T00:00:00Z'})
 await h.cmd('roster.publish',pin(future))
 await h.cmd('fairwork.save',{site:'Austin',preset:'San-Jose',industry:'all',employees:100,locations:1,localEmployees:10,subjectToBusinessTax:true,reason:'Reviewed source coverage'})
 const published=(await h.state()).shifts.find(x=>x.rosterId===future.id)
 const preview=await h.cmd('fairwork.preview',{shiftId:published.id,shiftRevision:published.revision,action:'cancel',reason:'Review closing change'})
 let policy=await h.cmd('sickpolicy.save',{site:'Austin',from:'2020-01-01',preset:'CA',code:'synthetic-lanyard-leave'})
 policy=await reviewedLeaveService(h,policy,f.riley.id,'2026-10-23')
 const use=await h.cmd('sick.request',{policyId:policy.id,start:'2026-10-25T15:00:00Z',end:'2026-10-25T16:00:00Z',minutes:60,purpose:'illness'},f.riley.cookie)
 await h.cmd('sick.decide',{...pin(use),decision:'approved',reference:'synthetic-lanyard-service'})
 return {...f,alex,foreign,manual,timesheet,policy,use,preview}
}
const query='site=Austin&from=2026-10-01&through=2026-12-31&jurisdiction=all'
export async function auditApi(h){
 const f=await auditFixture(h),before=await h.state()
 const read=async(q=query,cookie=h.owner,status=200)=>{const r=await h.send('/api/lanyard/audit?'+q,undefined,cookie);assert.equal(r.status,status,r.text);return r.value}
 const r=await read(),by=category=>r.rows.filter(x=>x.category===category)
 assert.equal(r.sourceVersion,before.version)
 assert.deepEqual(by('schedule').map(x=>x.sourceId).sort(),before.shifts.filter(x=>x.site==='Austin'&&x.status==='published').map(x=>x.id).sort())
 assert.deepEqual(by('breaks').map(x=>x.sourceId).sort(),[...f.approved.map(x=>x.id),f.manual.id,f.timesheet.id].sort())
 assert.deepEqual(by('rounding').map(x=>[x.sourceId,x.sourceRevision,x.facts.capturedMinutes,x.facts.minutes,x.facts.netMinutes]),[[f.timesheet.id,f.timesheet.revision,481,495,14]])
 assert.deepEqual(by('breaks').find(x=>x.sourceId===f.timesheet.id).facts.premiums,[{code:'meal premium',minutes:60},{code:'rest premium',minutes:60}])
 assert.deepEqual(by('breaks').find(x=>x.sourceId===f.manual.id).facts.restEvidence,'unknown')
 assert.deepEqual(by('punch-edit').map(x=>[x.sourceId,x.sourceRevision,x.facts.reason,x.facts.captured.minutes,x.facts.minutes]),[[f.manual.id,2,'Checked closing record',450,420]])
 assert.deepEqual(by('tip-credit').map(x=>[x.date,x.facts.tippedMinutes,x.facts.requiredCents,x.facts.cashWageCents,x.facts.tipsCents,x.facts.makeUpCents]),[[f.first,960,11600,3408,2000,6192],[f.second,900,10875,3195,11000,0]])
 assert.deepEqual(by('tip-credit').flatMap(x=>x.facts.sources).map(x=>[x.id,x.revision]).sort(),f.approved.map(x=>[x.id,x.revision]).sort())
 for(const c of r.coverage){assert.equal(c.count,by(c.category).length);assert.equal(c.status,'partial');assert.ok(c.limitation.length)}
 assert.deepEqual(by('minor-exception').map(x=>[x.sourceId,x.sourceRevision,x.jurisdiction]),[[f.manual.id,2,'CA']]);assert.ok(by('minor-exception')[0].facts.exceptions.length>0);assert.deepEqual(by('policy-preview').map(x=>[x.sourceId,x.sourceRevision,x.jurisdiction,x.facts.status,x.facts.reason]),[[f.preview.id,1,'CA','review-only','Review closing change']])
 assert.deepEqual(by('sick-leave').map(x=>[x.sourceId,x.sourceRevision,x.facts.kind,x.facts.creditedMinutes,x.facts.minutes]).sort(),[...f.approved.filter((t,i)=>i!==2).map(t=>[t.id,t.revision,'work',16,480]),[f.approved[2].id,2,'work',14,420],[f.approved[2].id,2,'work',2,60],[f.use.id,2,'use',null,60]].sort())
 assert.ok(!JSON.stringify(r.rows).includes('illness'))
 assert.match(r.retention,/not enforced/)
 for(const privateValue of [f.foreign.id,...before.staff.map(p=>p.email),'Foreign private reason','hourlyRate','payrollId','birthDate','synthetic-lanyard-permit','Cash tips received'])assert.ok(!JSON.stringify(r.rows).includes(privateValue),privateValue)
 const narrow=await read('site=Austin&from=2026-10-22&through=2026-10-22&jurisdiction=CA')
 assert.deepEqual(narrow.rows.map(x=>x.sourceId),[f.timesheet.id,f.timesheet.id]);assert.equal(narrow.rows.filter(x=>x.category==='tip-credit').length,0)
 const empty=await read('site=Austin&from=2025-01-01&through=2025-03-31&jurisdiction=all');assert.deepEqual(empty.rows,[]);assert.equal(empty.coverage.length,8)
 await read(query,f.riley.cookie,403);await read(query,f.taylor.cookie,404)
 const manager=await read(query,f.morgan.cookie);assert.ok(manager.rows.length);assert.ok(manager.rows.every(x=>x.sourceId!==f.manual.id));assert.deepEqual(manager.rows.filter(x=>['sick-leave','policy-preview'].includes(x.category)),[])
 await read('site=Austin&from=2026-02-30&through=2026-03-01',h.owner,400)
 await read('site=Austin&from=2024-01-01&through=2026-03-01',h.owner,400)
 const file=await h.send('/api/lanyard/audit.csv?'+query,undefined,h.owner);assert.equal(file.status,200);assert.match(file.headers.get('content-disposition'),/lanyard-audit.csv/)
 assert.equal(file.text.split('\r\n').filter(x=>x.startsWith('"source"')).length,r.rows.length)
 assert.equal(file.text.split('\r\n').filter(x=>x.startsWith('"coverage"')).length,8)
 assert.ok(file.text.includes('Checked closing record')&&file.text.includes(f.timesheet.id)&&file.text.includes('6192'))
 assert.ok(!file.text.includes('Foreign private reason')&&!file.text.includes(f.foreign.id))
 assert.equal((await h.send('/api/lanyard/audit.csv?'+query,undefined,f.taylor.cookie)).status,404)
 const after=await h.state();assert.equal(after.version,before.version)
 for(const k of ['timesheets','shifts','rosters','clocks','sickuses','sickpolicies','tipcredits','roundrules','breakrules'])assert.deepEqual(after[k],before[k],k+' unchanged')
 assert.equal(after.events.filter(e=>e.action==='audit.download').length,1)
 const retained=await retainAuditProof(h,f,r,file.text)
 const updated=await h.cmd('time.edit',{id:f.manual.id,revision:2,start:f.manual.start,end:'2026-10-10T15:00:00Z',breakMinutes:30,reason:'Second reviewed correction'})
 const latest=(await read()).rows.find(x=>x.category==='punch-edit');assert.equal(latest.sourceRevision,updated.revision);assert.equal(latest.facts.reason,'Second reviewed correction');assert.equal(latest.facts.minutes,390)
 assert.equal(latest.facts.editHistoryComplete,true)
 assert.deepEqual(latest.facts.editHistory.map(e=>[e.priorRevision,e.revision,e.before.minutes,e.after.minutes,e.reason]),[[1,2,450,420,'Checked closing record'],[2,3,420,390,'Second reviewed correction']])
 assert.ok(latest.facts.editHistory.every(e=>e.by===updated.edited.by&&e.at==='2026-10-27T12:00:00.000Z'))
 const key=await h.cmd('agent.create',{label:'Synthetic audit boundary'})
 const context=await h.send('/api/lanyard/agent/context',undefined,'',{authorization:`Bearer ${key.token}`})
 assert.equal(context.status,200)
 assert.equal(Object.hasOwn(context.value.timesheets.find(t=>t.id===f.manual.id),'editHistory'),false)
 assert.equal((await h.send('/api/lanyard/audit?'+query,undefined,'',{authorization:`Bearer ${key.token}`})).status,401)
 await h.cmd('time.edit',{id:f.manual.id,revision:2,start:f.manual.start,end:f.manual.end,breakMinutes:30,reason:'Stale history overwrite'},h.owner,409)
 await h.cmd('time.edit',{...pin(updated),start:updated.start,end:updated.end,breakMinutes:30,reason:'Unauthorized overwrite'},f.riley.cookie,403)
 const approvedEdit=await h.cmd('time.approve',pin(updated))
 await h.cmd('time.edit',{...pin(approvedEdit),start:updated.start,end:updated.end,breakMinutes:30,reason:'Wrong state overwrite'},h.owner,409)
 await h.restart()
 const retainedEdit=(await read()).rows.find(x=>x.category==='punch-edit');assert.deepEqual(retainedEdit.facts.editHistory,latest.facts.editHistory)
 const oldPacket=await h.send('/api/lanyard/audit-packets/'+retained.id,undefined,h.owner)
 assert.equal(oldPacket.status,200,oldPacket.text);assert.deepEqual(oldPacket.value,retained)
 assert.equal(oldPacket.value.report.rows.find(x=>x.category==='punch-edit').facts.minutes,420)
 const retainedFile=await h.send('/api/lanyard/audit-packets/'+retained.id+'.csv',undefined,h.owner)
 assert.equal(retainedFile.status,200);assert.equal(retainedFile.text,retained.csv)
 assert.ok(!retainedFile.text.includes('Second reviewed correction'))
 assert.equal((await h.state()).events.filter(e=>e.action==='audit.retained.download'&&e.entityId===retained.id).length,1)
 const historyCsv=await h.send('/api/lanyard/audit.csv?'+query,undefined,h.owner);assert.ok(historyCsv.text.includes('Checked closing record')&&historyCsv.text.includes('Second reviewed correction'))
 await auditResubmissions(h,f.alex)
 const returnedRound=await h.cmd('time.return',{...pin(f.timesheet),reason:'Confirm captured time'})
 const confirmedRound=await h.cmd('time.resubmit',{...pin(returnedRound),start:returnedRound.start,end:returnedRound.end,breakMinutes:returnedRound.breakMinutes,note:'Captured times confirmed'},f.riley.cookie)
 assert.deepEqual([confirmedRound.minutes,confirmedRound.rounding,confirmedRound.payable],[495,f.timesheet.rounding,f.timesheet.payable])
 const roundingRow=(await read()).rows.find(x=>x.category==='rounding'&&x.sourceId===f.timesheet.id)
 assert.deepEqual([roundingRow.facts.capturedMinutes,roundingRow.facts.minutes,roundingRow.facts.netMinutes],[481,495,14])
 await auditBoundary(h,f)
 await auditQuarter(h)
 await auditMinorChecks(h)
 await auditScheduleChanges(h)
 await auditDelegation(h,f)
 const level=await h.cmd('access.level.save',{name:'Synthetic report reader',site:'Austin',permissions:['reports.view']})
 await h.cmd('access.grant',{staffId:f.morgan.id,levelId:level.id,site:'Austin'})
 await read(query,f.morgan.cookie,403)
 // Revoking the native manager is immediate too.
 await h.cmd('staff.save',{id:f.morgan.id,revision:before.staff.find(p=>p.id===f.morgan.id).revision,name:f.morgan.name,email:f.morgan.email,payrollId:f.morgan.payrollId,role:'manager',active:false,site:'Austin'})
 await read(query,f.morgan.cookie,403)
 return r
}
async function auditResubmissions(h,person){
 const read=async id=>{
  const r=await h.send('/api/lanyard/audit?'+query,undefined,h.owner);assert.equal(r.status,200,r.text)
  const row=r.value.rows.find(x=>x.category==='punch-edit'&&x.sourceId===id)
  assert.ok(row,'changed employee time is included in the audit report');return row
 }
 const original=await h.cmd('time.prepare',{staffId:person.id,site:'Austin',start:'2026-10-11T08:00:00Z',end:'2026-10-11T16:00:00Z',breakMinutes:30,reason:'Missing closing punch'})
 const edited=await h.cmd('time.edit',{...pin(original),start:original.start,end:'2026-10-11T15:30:00Z',breakMinutes:30,reason:'Reviewed closing log'})
 const back=await h.cmd('time.return',{...pin(edited),reason:'Please confirm your departure'})
 const payload={...pin(back),start:back.start,end:'2026-10-11T15:00:00Z',breakMinutes:30,note:'I left after the register closed'}
 await h.cmd('time.resubmit',payload,h.owner,403)
 const resubmitted=await h.cmd('time.resubmit',payload,person.cookie)
 const row=await read(original.id)
 assert.equal(row.facts.minutes,390)
 assert.equal(row.facts.editHistoryComplete,true)
 assert.deepEqual(row.facts.editHistory.map(e=>[e.priorRevision,e.revision,e.before.minutes,e.after.minutes,e.reason]),[[1,2,450,420,'Reviewed closing log'],[3,4,420,390,payload.note]])
 assert.notEqual(row.facts.editHistory.at(-1).by,edited.edited.by)
 assert.equal(row.facts.editHistory.at(-1).by,(await h.state(person.cookie)).actor.id)
 assert.equal(row.facts.editedBy,(await h.state(person.cookie)).actor.id)
 assert.equal(row.facts.editHistory.at(-1).at,'2026-10-27T12:00:00.000Z')
 assert.equal(row.facts.reason,payload.note)
 assert.deepEqual(row.facts.captured,{start:original.start,end:original.end,breakMinutes:30,minutes:450})
 await h.cmd('time.resubmit',payload,person.cookie,409)
 const again=await h.cmd('time.return',{...pin(resubmitted),reason:'Confirm the unchanged record'})
 const unchanged=await h.cmd('time.resubmit',{...pin(again),note:'Confirmed unchanged'},person.cookie)
 assert.deepEqual((await read(original.id)).facts.editHistory,row.facts.editHistory)
 const secondReturn=await h.cmd('time.return',{...pin(unchanged),reason:'Check meal length'})
 const second=await h.cmd('time.resubmit',{...pin(secondReturn),start:secondReturn.start,end:secondReturn.end,breakMinutes:60,note:'Meal lasted one hour'},person.cookie)
 const final=await h.cmd('time.edit',{...pin(second),start:second.start,end:'2026-10-11T14:30:00Z',breakMinutes:60,reason:'Reviewed final register time'})
 const expected=await read(original.id)
 assert.deepEqual(expected.facts.editHistory.map(e=>[e.priorRevision,e.revision,e.before.minutes,e.after.minutes,e.reason]),[[1,2,450,420,'Reviewed closing log'],[3,4,420,390,payload.note],[7,8,390,360,'Meal lasted one hour'],[8,9,360,330,'Reviewed final register time']])
 assert.equal(expected.facts.editHistory.at(-1).after.minutes,expected.facts.minutes)
 assert.equal(expected.facts.editHistoryComplete,true)
 const approved=await h.cmd('time.approve',pin(final))
 await h.cmd('time.resubmit',{...pin(approved),note:'Wrong state'},person.cookie,409)
 await h.restart()
 assert.deepEqual((await read(original.id)).facts.editHistory,expected.facts.editHistory)
 const file=await h.send('/api/lanyard/audit.csv?'+query,undefined,h.owner)
 assert.equal(file.status,200);assert.ok(file.text.includes(payload.note)&&file.text.includes('Meal lasted one hour')&&file.text.includes('Reviewed final register time'))
 // An employee correction also appears when no manager has ever edited it.
 const requested=await h.cmd('time.prepare',{staffId:person.id,site:'Austin',start:'2026-10-12T08:00:00Z',end:'2026-10-12T12:00:00Z',breakMinutes:0,reason:'Missing employee punch'})
 const returned=await h.cmd('time.return',{...pin(requested),reason:'Check departure'})
 await h.cmd('time.resubmit',{...pin(returned),start:returned.start,end:'2026-10-12T11:00:00Z',breakMinutes:0,note:'Departed before lunch'},person.cookie)
 const first=await read(requested.id)
 assert.deepEqual(first.facts.editHistory.map(e=>[e.before.minutes,e.after.minutes,e.reason]),[[240,180,'Departed before lunch']])
 assert.equal(first.facts.editHistoryComplete,true)
}
async function retainAuditProof(h,f,report,originalCsv){
 const input={site:'Austin',from:'2026-10-01',through:'2026-12-31',jurisdiction:'all',sourceVersion:report.sourceVersion,reason:'Quarter evidence preservation',consent:true}
 const before=await h.state()
 for(const cookie of [f.riley.cookie,f.morgan.cookie,f.taylor.cookie])await h.cmd('audit.retain',input,cookie,403)
 await h.cmd('audit.retain',{...input,consent:false},h.owner,403)
 await h.cmd('audit.retain',{...input,reason:''},h.owner,400)
 await h.cmd('audit.retain',{...input,sourceVersion:report.sourceVersion-1},h.owner,409)
 await h.cmd('audit.retain',{...input,id:'synthetic-lanyard-overwrite'},h.owner,400)
 assert.deepEqual(await h.state(),before,'refused retention never changes sources or audit')
 const packet=await h.cmd('audit.retain',input)
 assert.deepEqual(packet.report,report)
 assert.equal(packet.csv,originalCsv,'preservation keeps the reviewed original CSV bytes')
 assert.equal(packet.sourceVersion,report.sourceVersion)
 assert.deepEqual(packet.authorization,{ownerId:before.actor.id,at:'2026-10-27T12:00:00.000Z',reason:input.reason,affirmative:true,sourceVersion:report.sourceVersion})
 assert.deepEqual([packet.createdAt,packet.createdBy,packet.reason,packet.revision],['2026-10-27T12:00:00.000Z',before.actor.id,'Quarter evidence preservation',1])
 assert.deepEqual([packet.retention.mode,packet.retention.expiresAt],['indefinite',null])
 assert.equal(packet.csvSha256,createHash('sha256').update(packet.csv).digest('hex'))
 const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v)
 assert.equal(packet.reportSha256,createHash('sha256').update(canonical(report)).digest('hex'))
 const after=await h.state()
 for(const k of ['timesheets','shifts','rosters','clocks','sickuses','sickpolicies','tipcredits','roundrules','breakrules'])assert.deepEqual(after[k],before[k],k+' unchanged by retention')
 const {report:storedReport,csv:storedCsv,...summary}=packet
 assert.deepEqual(after.auditpackets,[summary]);assert.equal(after.version,before.version+1)
 assert.equal(after.events.filter(e=>e.action==='audit.retain'&&e.entityId===packet.id&&e.actorId===before.actor.id).length,1)
 for(const cookie of [f.riley.cookie,f.morgan.cookie,f.taylor.cookie]){
  for(const suffix of ['', '.csv'])assert.equal((await h.send('/api/lanyard/audit-packets/'+packet.id+suffix,undefined,cookie)).status,403)
  assert.deepEqual((await h.state(cookie)).auditpackets,[])
 }
 const key=await h.cmd('agent.create',{label:'Retained audit boundary'})
 for(const path of ['/api/lanyard/audit-packets/'+packet.id,'/api/lanyard/audit-packets/'+packet.id+'.csv']){
  assert.equal((await h.send(path,undefined,'')).status,401)
  assert.equal((await h.send(path,undefined,'',{authorization:`Bearer ${key.token}`})).status,401)
 }
 assert.deepEqual((await h.send('/api/lanyard/agent/context',undefined,'',{authorization:`Bearer ${key.token}`})).value.auditpackets,[])
 assert.equal((await h.send('/api/lanyard/audit-packets/synthetic-lanyard-missing',undefined,h.owner)).status,404)
 await h.cmd('audit.retain',input,h.owner,409)
 const headers={'x-test-now':String(Date.parse('2026-10-28T12:00:00Z'))}
 assert.deepEqual((await h.send('/api/lanyard/audit-packets/'+packet.id,undefined,h.owner,headers)).value,packet,'retained copies never expire automatically')
 for(const mutate of [p=>{p.csv+='tampered'},p=>{p.report.rows[0].sourceRevision=999},p=>{p.authorization.ownerId='synthetic-lanyard-untrusted'}]){
  const damaged=structuredClone(packet);mutate(damaged)
  await h.db.prepare("UPDATE l_records SET data=? WHERE kind='auditpackets' AND id=?").bind(JSON.stringify(damaged),packet.id).run()
  for(const suffix of ['', '.csv'])assert.equal((await h.send('/api/lanyard/audit-packets/'+packet.id+suffix,undefined,h.owner)).status,409)
  await h.db.prepare("UPDATE l_records SET data=? WHERE kind='auditpackets' AND id=?").bind(JSON.stringify(packet),packet.id).run()
 }
 return packet
}
async function auditDelegation(h,f){
 const reader=await h.person('AuditReader','manager'),subject=await h.person('AuditSubject'),excluded=await h.person('AuditExcluded')
 await h.cmd('staff.save',{...pin(reader),name:reader.name,email:reader.email,payrollId:reader.payrollId,role:'manager',active:true,site:'Austin'})
 await h.cmd('kiosk.pin',{pin:'123456',language:'en',consent:true},reader.cookie)
 const kiosk=await h.send('/api/lanyard/command',{name:'kiosk.enroll',input:{site:'Austin',label:'Audit refusal proof',photo:false,consent:true}},h.owner)
 assert.equal(kiosk.status,200,kiosk.text)
 for(const p of [subject,excluded])await h.cmd('staff.save',{...pin(p),name:p.name,email:p.email,payrollId:p.payrollId,role:'staff',active:true,site:'Austin',hourlyRate:'21.00'})
 const business=await h.cmd('organization.business.save',{name:'Audit business'})
 await h.cmd('organization.location.save',{name:'Audit cafe',businessId:business.id,site:'Austin',timezone:'UTC'})
 const record=await h.cmd('time.prepare',{staffId:subject.id,site:'Austin',start:'2026-10-20T08:00:00Z',end:'2026-10-20T12:00:00Z',breakMinutes:0,reason:'Reviewed audit source'})
 const edited=await h.cmd('time.edit',{...pin(record),start:record.start,end:'2026-10-20T11:00:00Z',breakMinutes:0,reason:'Verified departure'})
 await h.cmd('time.prepare',{staffId:excluded.id,site:'Austin',start:record.start,end:record.end,breakMinutes:0,reason:'Excluded private reason'})
 const input={staffId:reader.id,businessId:business.id,site:'Austin',employeeIds:[subject.id],jurisdictions:['unassigned'],classes:['breaks','punch-edit'],from:'2026-10-01',through:'2026-10-31',purpose:'Review October punch corrections',endsAt:'2026-10-28T12:00:00Z',wages:false,consent:true}
 const before=await h.state()
 await h.cmd('access.audit.grant',input,f.morgan.cookie,403)
 await h.cmd('access.audit.grant',{...input,consent:false},h.owner,403)
 await h.cmd('access.audit.grant',{...input,site:'Mission'},h.owner,403)
 await h.cmd('access.audit.grant',{...input,employeeIds:[subject.id,' '+subject.id+' ']},h.owner,400)
 await h.cmd('access.audit.grant',{...input,jurisdictions:['CA',' CA ']},h.owner,400)
 await h.cmd('access.audit.grant',{...input,classes:['sick-leave']},h.owner,403)
 await h.cmd('access.audit.grant',{...input,classes:['tip-credit']},h.owner,403)
 await h.cmd('access.audit.grant',{...input,classes:['tip-credit'],wages:true,sensitivePurpose:''},h.owner,400)
 await h.cmd('access.audit.grant',{...input,endsAt:'2026-10-26T00:00:00Z'},h.owner,400)
 assert.deepEqual(await h.state(),before,'refused audit grants are atomic')
 const grant=await h.cmd('access.audit.grant',input)
 assert.deepEqual([grant.createdBy,grant.ownerAuthorized,grant.purpose,grant.sensitivePurpose],[before.actor.id,true,input.purpose,''])
 const params={grantId:grant.id,site:'Austin',from:'2026-10-01',through:'2026-10-31',jurisdiction:'unassigned'}
 const read=async(extra={},csv=false,cookie=reader.cookie,status=200,headers={})=>{
  const r=await h.send('/api/lanyard/audit'+(csv?'.csv':'')+'?'+new URLSearchParams({...params,...extra}),undefined,cookie,{'x-test-now':String(Date.parse('2026-10-27T12:10:00Z')),...headers})
  assert.equal(r.status,status,r.text);return r
 }
 const report=(await read()).value
 assert.deepEqual(report.rows.map(x=>[x.category,x.sourceId,x.sourceRevision,x.staffId,x.date,x.jurisdiction]),[['breaks',edited.id,2,subject.id,'2026-10-20','unassigned'],['punch-edit',edited.id,2,subject.id,'2026-10-20','unassigned']])
 assert.deepEqual(report.coverage.map(c=>[c.category,c.count]),[['breaks',1],['punch-edit',1]])
 assert.equal(report.rows[1].facts.minutes,180);assert.equal(report.rows[1].facts.reason,'Verified departure')
 for(const secret of [excluded.id,excluded.email,subject.email,'Excluded private reason','hourlyRate','payrollId','wage','birthDate'])assert.ok(!JSON.stringify(report.rows).includes(secret),secret)
 const csv=await read({},true);assert.equal(csv.text.split('\r\n').filter(l=>l.startsWith('"source"')).length,2)
 assert.ok(csv.text.includes(edited.id)&&!csv.text.includes(excluded.id)&&!csv.text.includes('Excluded private reason'))
 assert.deepEqual((await read({staffId:subject.id,reportClass:'punch-edit'})).value.rows.map(x=>x.sourceId),[edited.id])
 for(const extra of [{site:'Mission'},{from:'2026-09-30'},{through:'2026-11-01'},{jurisdiction:'CA'},{jurisdiction:'all'},{staffId:excluded.id},{reportClass:'tip-credit'},{grantId:'synthetic-lanyard-absent'}])for(const csv of [false,true])await read(extra,csv,reader.cookie,403)
 for(const path of ['/api/lanyard/state','/app','/app/settings','/api/lanyard/access','/api/lanyard/sick-balances','/api/lanyard/audit-packets/'+(await h.state()).auditpackets[0].id])assert.equal((await h.send(path,undefined,reader.cookie)).status,403,path)
 const action=await h.send('/app/action?name=time.edit&returnTo=/app/time',{...pin(edited),start:edited.start,end:edited.end,breakMinutes:0,reason:'Forbidden form'},reader.cookie)
 assert.equal(action.status,403);assert.ok(!action.text.includes(subject.email)&&!action.text.includes(edited.id))
 const login=await h.send('/api/lanyard/kiosk/signin',{email:reader.email,pin:'123456'},kiosk.cookie)
 assert.equal(login.status,200,login.text)
 const kioskCapture=await h.send('/api/lanyard/kiosk/capture',{name:'clock.in',input:{commandId:'synthetic-lanyard-audit-kiosk',capturedAt:'2026-10-27T12:00:00Z'}},kiosk.cookie+'; '+login.cookie)
 assert.equal(kioskCapture.status,403,kioskCapture.text)
 const unchanged=await h.state()
 for(const [name,payload] of [['time.edit',{...pin(edited),start:edited.start,end:edited.end,breakMinutes:0,reason:'Forbidden audit edit'}],['access.audit.grant',input],['privacy.export',{staffId:subject.id,consent:true,reason:'Forbidden privacy action'}],['staff.invite',{id:subject.id}],['agent.create',{label:'Forbidden preparation key'}],['clock.in',{commandId:'synthetic-lanyard-auditor-clock',capturedAt:'2026-10-27T12:00:00Z'}]])await h.cmd(name,payload,reader.cookie,403)
 assert.deepEqual(await h.state(),unchanged,'audit readers cannot mutate through operational or credential doors')
 const actorId=(await h.db.prepare('SELECT id FROM oa_operators WHERE email=?').bind(reader.email).first()).id
 const events=(await h.state()).events.filter(e=>e.actorId===actorId&&['audit.read','audit.download'].includes(e.action))
 assert.equal(events.filter(e=>e.action==='audit.read').length,2)
 assert.equal(events.filter(e=>e.action==='audit.download').length,1)
 assert.ok(events.every(e=>JSON.parse(e.entityId).grantId===grant.id))
 const wageReader=await h.person('AuditWageReader')
 const wageGrant=await h.cmd('access.audit.grant',{...input,staffId:wageReader.id,employeeIds:[f.riley.id],jurisdictions:['TX'],classes:['tip-credit'],wages:true,sensitivePurpose:'Reconcile the permitted employee tip-credit inputs'})
 const wageReport=(await read({grantId:wageGrant.id,jurisdiction:'TX'},false,wageReader.cookie)).value
 assert.deepEqual(wageReport.rows.map(row=>[row.category,row.staffId,row.date,row.facts.tippedMinutes,row.facts.makeUpCents]),[['tip-credit',f.riley.id,f.first,960,6192],['tip-credit',f.riley.id,f.second,900,0]])
 assert.ok(!(await read({grantId:wageGrant.id,jurisdiction:'TX'},true,wageReader.cookie)).text.includes(subject.id))
 await read({grantId:wageGrant.id,jurisdiction:'TX'},false,reader.cookie,403)
 await h.cmd('access.audit.revoke',{...pin(wageGrant),reason:'Wage review complete'})
 await read({grantId:wageGrant.id,jurisdiction:'TX'},true,wageReader.cookie,403)
 await auditRetentionMatrix(h,edited,subject)
 await h.restart()
 assert.deepEqual((await read()).value.rows,report.rows,'scoped delegation survives restart')
 const headers={'x-test-now':String(Date.parse('2026-10-28T12:00:00Z'))}
 for(const csv of [false,true])await read({},csv,reader.cookie,403,headers)
 const prior=await h.state()
 await h.cmd('access.audit.revoke',{...pin(grant),reason:'Review complete'},f.morgan.cookie,403)
 await h.cmd('access.audit.revoke',{...pin(grant),revision:2,reason:'Stale revocation'},h.owner,409)
 assert.deepEqual(await h.state(),prior)
 const revoked=await h.cmd('access.audit.revoke',{...pin(grant),reason:'Review complete'})
 assert.deepEqual([revoked.revokedBy,revoked.revocationReason],[before.actor.id,'Review complete'])
 for(const csv of [false,true])await read({},csv,reader.cookie,403)
 await h.cmd('time.edit',{...pin(edited),start:edited.start,end:edited.end,breakMinutes:0,reason:'No fallback after revocation'},reader.cookie,403)
}

async function auditRetentionMatrix(h,record,person){
 const base={sourceKind:'timesheets',sourceId:record.id,sourceRevision:record.revision,anchor:'2026-10-20',reason:'Reviewed source duties and applicability',consent:true}
 const cases=[['federal-payroll','2029-10-20'],['federal-wage-computation','2028-10-20'],['chicago-fair-workweek','2029-10-20'],['chicago-paid-leave','2031-10-20'],['california-hours-wages','2030-01-01'],['california-sick-leave','2029-10-20']]
 const duties=[]
 for(const [preset,expected] of cases){
  const duty=await h.cmd('privacy.recordDuty',{...base,preset,applicability:'applies',...(preset==='california-hours-wages'?{employmentThrough:'2027-01-01'}:{})})
  assert.equal(duty.retainThrough,expected,preset)
  assert.equal(duty.anchor,'2026-10-20');assert.equal(duty.ownerAuthorized,true)

  duties.push(duty)
 }
 const review=()=>h.cmd('privacy.records.review',{sourceKind:'timesheets',sourceId:record.id})
 const overlap=await review();assert.equal(overlap.retainThrough,'2031-10-20');assert.deepEqual(overlap.unresolved,[]);assert.equal(overlap.reviewDue,false);assert.equal(overlap.dispositionSupported,false)
 await h.cmd('privacy.recordDuty',{...base,preset:'federal-payroll',applicability:'applies',anchor:'2026-10-19',...pin(duties[0])},h.owner,409)
 await h.cmd('privacy.recordDuty',{...base,preset:'federal-payroll',applicability:'applies',sourceRevision:1,...pin(duties[0])},h.owner,409)
 const unknown=await h.cmd('privacy.recordDuty',{...base,preset:'federal-payroll',applicability:'unknown',...pin(duties[0])})
 assert.equal((await review()).unresolved.length,1)
 const far={'x-test-now':String(Date.parse('2035-01-01T00:00:00Z'))},futureOwner=await h.signIn(h.auth.OWNER_EMAIL,far)
 assert.equal((await h.cmd('privacy.records.review',{sourceKind:'timesheets',sourceId:record.id},futureOwner,200,far)).reviewDue,false)
 await h.cmd('privacy.recordDuty',{...base,preset:'federal-payroll',applicability:'applies',...pin(unknown)})
 const consent={staffId:person.id,type:'history',hold:true,reason:'Independent pending matter',consent:true}
 const first=await h.cmd('privacy.hold',{...consent,caseId:'synthetic-lanyard-claim'})
 const second=await h.cmd('privacy.hold',{...consent,caseId:'synthetic-lanyard-investigation'})
 assert.deepEqual((await review()).holds.map(x=>x.id).sort(),[first.id,second.id].sort())
 const report=(await h.send('/api/lanyard/audit?site=Austin&from=2026-10-20&through=2026-10-20&jurisdiction=all',undefined,h.owner)).value
 const copy=await h.cmd('audit.retain',{site:'Austin',from:report.from,through:report.through,jurisdiction:'all',sourceVersion:report.sourceVersion,consent:true,reason:'Held evidence copy'})
 await h.cmd('privacy.recordDuty',{sourceKind:'auditpackets',sourceId:copy.id,sourceRevision:copy.revision,preset:'federal-wage-computation',applicability:'applies',anchor:'2026-10-27',reason:'Copy must not shorten its source obligations',consent:true})
 const copyReview=()=>h.cmd('privacy.records.review',{sourceKind:'auditpackets',sourceId:copy.id})
 assert.equal((await copyReview()).retainThrough,'2031-10-20')
 assert.ok((await copyReview()).unresolved.length>0,'unreviewed copied sources remain explicit')
 assert.deepEqual((await copyReview()).holds.map(x=>x.id).sort(),[first.id,second.id].sort())
 await h.cmd('privacy.hold',{...consent,caseId:'synthetic-lanyard-claim',hold:false,revision:first.revision})
 assert.deepEqual((await review()).holds.map(x=>x.id),[second.id])
 assert.deepEqual((await copyReview()).holds.map(x=>x.id),[second.id])
 assert.equal((await h.cmd('privacy.records.review',{sourceKind:'timesheets',sourceId:record.id},futureOwner,200,far)).reviewDue,false)
 await h.cmd('privacy.hold',{...consent,caseId:'synthetic-lanyard-investigation',hold:false,revision:second.revision})
 const future=await h.cmd('privacy.records.review',{sourceKind:'timesheets',sourceId:record.id},futureOwner,200,far)
 assert.equal(future.reviewDue,true);assert.equal(future.dispositionSupported,false)
 assert.deepEqual((await h.send('/api/lanyard/audit-packets/'+copy.id,undefined,h.owner)).value,copy,'hold release never initiates deletion')
 await h.restart();assert.equal((await review()).retainThrough,'2031-10-20')
}

async function auditBoundary(h,f){
 const person=await h.person('Boundary')
 await h.cmd('staff.save',{...pin(person),name:person.name,email:person.email,payrollId:person.payrollId,role:'staff',active:true,site:'Austin',hourlyRate:'2.13'})
 await h.cmd('workforce.save',{staffId:person.id,jobs:[f.server.id],skills:[],certifications:[],sites:['Austin','Mission'],preferences:[],minHours:0,maxHours:40,classification:'hourly employee',employmentType:'part-time',startDate:'2024-01-01',rates:[{job:'',from:'2020-01-01',cents:213}]})
 await h.cmd('tipcredit.save',{site:'Mission',state:'IL',minimumWage:'8.00',from:'2020-01-01',tippedJobs:[f.server.id]})
 const sources=[]
 for(const [site,on,hours] of [['Austin','2026-09-30',2],['Mission','2026-10-01',3]]){
  const t=await h.cmd('time.prepare',{staffId:person.id,site,job:f.server.id,start:on+'T08:00:00Z',end:on+`T${8+hours}:00:00Z`,breakMinutes:0,reason:'Reviewed boundary work'})
  sources.push(await h.cmd('time.approve',pin(t)))
 }
 const before=await h.state(),q='from=2026-10-01&through=2026-10-01&jurisdiction=all'
 const read=async(site,cookie=h.owner)=>(await h.send('/api/lanyard/audit?site='+site+'&'+q,undefined,cookie)).value
 const report=await read('Austin'),row=report.rows.find(x=>x.category==='tip-credit'&&x.staffId===person.id)
 assert.ok(row,'boundary workweek is retained even when this cafe worked before the filter')
 assert.equal(row.jurisdiction,'IL and TX')
 assert.deepEqual((await h.send('/api/lanyard/audit?site=Austin&from=2026-10-01&through=2026-10-01&jurisdiction=CA',undefined,h.owner)).value.rows.filter(x=>x.category==='tip-credit'&&x.staffId===person.id),[])
 assert.deepEqual([row.date,row.facts.week,row.facts.weekThrough,row.facts.boundaryWeek,row.facts.tippedMinutes,row.facts.requiredCents,row.facts.cashWageCents,row.facts.tipsCents,row.facts.makeUpCents],['2026-10-01','2026-09-28','2026-10-04',true,300,3850,1065,0,2785])
 assert.deepEqual(row.facts.sources.map(x=>[x.id,x.revision]).sort(),sources.map(x=>[x.id,x.revision]).sort())
 assert.deepEqual(row.facts.sites.map(x=>[x.site,x.state,x.minimumWageCents]).sort(),[['Austin','TX',725],['Mission','IL',800]])
 assert.deepEqual((await read('Mission')).rows.find(x=>x.category==='tip-credit'&&x.staffId===person.id).facts,row.facts)
 assert.deepEqual((await read('Austin',f.morgan.cookie)).rows.filter(x=>x.category==='tip-credit'&&x.staffId===person.id),[])
 assert.ok(!JSON.stringify(await read('Austin',f.morgan.cookie)).includes(sources[1].id))
 assert.deepEqual((await h.state()).timesheets,before.timesheets)
 const file=await h.send('/api/lanyard/audit.csv?site=Austin&'+q,undefined,h.owner)
 assert.equal(file.status,200);assert.ok(file.text.includes('2785')&&file.text.includes('2026-09-28')&&file.text.includes(sources[1].id))
 const draft=await h.cmd('time.prepare',{staffId:person.id,site:'Mission',job:f.server.id,start:'2026-10-01T08:00:00Z',end:'2026-10-01T12:00:00Z',breakMinutes:0,reason:'Corrected boundary closing record',corrects:sources[1].id})
 const correction=await h.cmd('time.approve',pin(draft))
 const updated=(await read('Austin')).rows.find(x=>x.category==='tip-credit'&&x.staffId===person.id)
 assert.deepEqual([updated.facts.tippedMinutes,updated.facts.requiredCents,updated.facts.cashWageCents,updated.facts.makeUpCents],[360,4650,1278,3372])
 assert.deepEqual(updated.facts.sources.map(x=>[x.id,x.revision]).sort(),[sources[0],correction].map(x=>[x.id,x.revision]).sort())
 assert.equal((await h.state()).timesheets.find(x=>x.id===sources[1].id).status,'superseded')
 const transfer=await h.person('Transfer')
 await h.cmd('staff.save',{...pin(transfer),name:transfer.name,email:transfer.email,payrollId:transfer.payrollId,role:'staff',active:true,site:'Austin',hourlyRate:'2.13'})
 await h.cmd('workforce.save',{staffId:transfer.id,jobs:[f.server.id],skills:[],certifications:[],sites:['Austin','Boulder'],preferences:[],minHours:0,maxHours:40,classification:'hourly employee',employmentType:'part-time',startDate:'2024-01-01',rates:[{job:'',from:'2020-01-01',cents:213}]})
 await h.cmd('tipcredit.save',{site:'Boulder',state:'CO',minimumWage:'9.00',from:'2020-01-01',tippedJobs:[f.server.id]})
 await h.cmd('availability.save',{staffId:transfer.id,start:'2026-10-03T07:00:00Z',end:'2026-10-03T13:00:00Z'})
 const roster=await h.cmd('roster.prepare',{week:'2026-09-28',shifts:[{staffId:transfer.id,job:f.server.id,site:'Austin',start:'2026-10-03T08:00:00Z',end:'2026-10-03T12:00:00Z',breakMinutes:0}]})
 await h.cmd('roster.publish',pin(roster))
 await h.cmd('clock.in',{commandId:'synthetic-lanyard-transfer-in',capturedAt:'2026-10-03T08:00:00Z'},transfer.cookie)
 await h.cmd('clock.transfer',{commandId:'synthetic-lanyard-transfer-change',capturedAt:'2026-10-03T10:00:00Z',job:f.server.id,site:'Boulder'},transfer.cookie)
 const {timesheet}=await h.cmd('clock.out',{commandId:'synthetic-lanyard-transfer-out',capturedAt:'2026-10-03T12:00:00Z',breakMinutes:0},transfer.cookie)
 const approved=await h.cmd('time.approve',pin(timesheet))
 const transferred=(await read('Boulder')).rows.find(x=>x.category==='tip-credit'&&x.staffId===transfer.id)
 assert.ok(transferred,'a cafe reached only by a job transfer retains its workweek')
 assert.deepEqual([transferred.facts.tippedMinutes,transferred.facts.requiredCents,transferred.facts.cashWageCents,transferred.facts.makeUpCents],[240,3250,852,2398])
 assert.deepEqual(transferred.facts.sources,[{id:approved.id,revision:approved.revision}])
 assert.deepEqual(transferred.facts.sites.map(x=>x.site).sort(),['Austin','Boulder'])
 assert.deepEqual((await read('Austin',f.morgan.cookie)).rows.filter(x=>x.category==='tip-credit'&&x.staffId===transfer.id),[])
}
async function auditQuarter(h){
 const people=[],records=new Map(),postings=new Map()
 for(const [name,site,state] of [['Chicago','Chicago','IL'],['California','California','CA']]){
  const p=await h.person(name)
  await h.cmd('staff.save',{...pin(p),name:p.name,email:p.email,payrollId:p.payrollId,role:'staff',active:true,site,hourlyRate:'20.00'})
  await h.cmd('workforce.save',{staffId:p.id,jobs:[],skills:[],certifications:[],sites:[site],preferences:[],minHours:0,maxHours:40,classification:'hourly employee',employmentType:'part-time',startDate:'2024-01-01',rates:[{job:'',from:'2020-01-01',cents:2000}]})
  await h.cmd('availability.save',{staffId:p.id,start:'2026-07-01T00:00:00Z',end:'2026-10-01T00:00:00Z'})
  await h.cmd('roundrule.save',{site,from:'2026-07-01',method:'nearest',increment:15,apply:'capture'})
  await h.cmd('breakrule.save',{site,mealAfterMinutes:300,mealMinutes:30,waiveUpTo:0,restEveryMinutes:240,restMinutes:10,premium:true})
  people.push({...p,site,state});records.set(site,[]);postings.set(site,[])
 }
 for(const [week,on] of [['2026-07-13','2026-07-15'],['2026-08-10','2026-08-12'],['2026-09-14','2026-09-16']]){
  const draft=await h.cmd('roster.prepare',{week,shifts:people.map(p=>({staffId:p.id,site:p.site,start:on+'T08:00:00Z',end:on+'T16:00:00Z',breakMinutes:0}))})
  await h.cmd('roster.publish',pin(draft))
  for(const p of people)postings.get(p.site).push(await h.cmd('schedule.post',{week,site:p.site}))
  if(week==='2026-07-13'){
   const source=(await h.state()).shifts.find(x=>x.rosterId===draft.id&&x.site==='Chicago')
   await h.cmd('shift.change',{...pin(source),start:source.start,end:on+'T15:00:00Z',reason:'Quarter coverage adjustment'},h.owner,200,{'x-test-now':String(Date.parse('2026-07-14T12:00:00Z'))})
  }
 }
 for(const p of people){
  await h.cmd('minor.save',{staffId:p.id,birthDate:'2011-01-01',state:p.state,permit:'synthetic-lanyard-quarter',permitThrough:'2026-12-31',calendarFrom:'2026-07-01',calendarThrough:'2026-10-01',schoolDays:[],schoolStart:'08:00',schoolEnd:'15:00'})
  for(const on of ['2026-07-15','2026-07-16','2026-08-12','2026-08-13','2026-09-16']){
   // Record worked facts through the manager door: minor violations are retained for review.
   let t=await h.cmd('time.prepare',{staffId:p.id,site:p.site,start:on+'T08:00:00Z',end:on+'T16:00:00Z',breakMinutes:0,reason:'Quarter closing record'})
   if(on==='2026-09-16')t=await h.cmd('time.edit',{...pin(t),start:t.start,end:on+'T15:00:00Z',breakMinutes:0,reason:'Quarter register correction'})
   records.get(p.site).push(await h.cmd('time.approve',pin(t)))
  }
  let policy=await h.cmd('sickpolicy.save',{site:p.site,from:'2026-07-01',preset:p.state==='IL'?'CHICAGO':'CA',code:'synthetic-lanyard-quarter'})
  policy=await reviewedLeaveService(h,policy,p.id,'2026-09-17')
  const use=await h.cmd('sick.request',{policyId:policy.id,start:'2026-09-20T08:00:00Z',end:'2026-09-20T09:00:00Z',minutes:60,purpose:'illness'},p.cookie)
  p.use=await h.cmd('sick.decide',{...pin(use),decision:'approved',reference:'synthetic-lanyard-quarter-'+p.state})
 }
 const before=await h.state()
 for(const p of people){
  const q=new URLSearchParams({site:p.site,from:'2026-07-01',through:'2026-09-30',jurisdiction:'all'})
  const response=await h.send('/api/lanyard/audit?'+q,undefined,h.owner);assert.equal(response.status,200,response.text)
  const r=response.value,kind=k=>r.rows.filter(x=>x.category===k),expected=records.get(p.site)
  assert.deepEqual(kind('breaks').map(x=>[x.sourceId,x.sourceRevision]).sort(),expected.map(x=>[x.id,x.revision]).sort())
  assert.deepEqual(kind('breaks').map(x=>x.facts.premiums),Array.from({length:5},()=>[{code:'meal premium',minutes:60}]))
  assert.deepEqual(kind('minor-exception').map(x=>[x.sourceId,x.jurisdiction]).sort(),expected.map(x=>[x.id,p.state]).sort())
  assert.equal(kind('schedule').length,4)
  assert.equal(kind('schedule').filter(x=>x.facts.reason==='Quarter coverage adjustment').length,p.site==='Chicago'?1:0,'unchanged cafes do not inherit another shift’s change reason')
  assert.deepEqual(kind('schedule').map(x=>x.facts.postings.map(y=>y.id)).flat().sort(),postings.get(p.site).map(x=>x.id).sort())
  const leave=kind('sick-leave'),work=leave.filter(x=>x.facts.kind==='work')
  assert.deepEqual(work.map(x=>[x.sourceId,x.sourceRevision]).sort(),expected.map(x=>[x.id,x.revision]).sort())
  assert.deepEqual(work.map(x=>x.facts.creditedMinutes),p.state==='CA'?[16,16,16,16,14]:[13,14,14,13,12])
  assert.deepEqual(leave.filter(x=>x.facts.kind==='use').map(x=>[x.sourceId,x.sourceRevision,x.facts.minutes,x.facts.status]),[[p.use.id,2,60,'approved']])
  assert.ok(!JSON.stringify(leave).includes('illness'))
  assert.deepEqual(kind('punch-edit').map(x=>[x.facts.reason,x.facts.editHistory[0].before.minutes,x.facts.editHistory[0].after.minutes]),[['Quarter register correction',480,420]])
  const other=people.find(x=>x.id!==p.id)
  for(const privateValue of [other.id,other.email,'synthetic-lanyard-quarter','birthDate','hourlyRate','payrollId'])assert.ok(!JSON.stringify(r.rows).includes(privateValue),privateValue)
  const csv=await h.send('/api/lanyard/audit.csv?'+q,undefined,h.owner);assert.equal(csv.status,200);assert.equal(csv.text.split('\r\n').filter(x=>x.startsWith('"source"')).length,r.rows.length)
  assert.match(r.retention,/not enforced/);assert.match(r.auditorAccess,/No auditor grant/)
  const reader=await h.person(p.site+'QuarterReader'),business=await h.cmd('organization.business.save',{name:p.site+' quarter business'})
  await h.cmd('organization.location.save',{name:p.site+' quarter location',site:p.site,businessId:business.id,timezone:'UTC'})
  const grant=await h.cmd('access.audit.grant',{staffId:reader.id,businessId:business.id,site:p.site,employeeIds:[p.id],jurisdictions:['unassigned',p.state],classes:['schedule','breaks','punch-edit','minor-exception'],from:'2026-07-01',through:'2026-09-30',purpose:'Reconcile the recorded quarter sources',endsAt:'2026-12-31T23:59:59Z',wages:false,consent:true})
  for(const jurisdiction of ['unassigned',p.state]){
   const params=new URLSearchParams({site:p.site,from:'2026-07-01',through:'2026-09-30',jurisdiction,grantId:grant.id})
   const scoped=await h.send('/api/lanyard/audit?'+params,undefined,reader.cookie)
   assert.equal(scoped.status,200,scoped.text)
   const expectedRows=r.rows.filter(row=>grant.classes.includes(row.category)&&row.jurisdiction===jurisdiction)
   assert.deepEqual(scoped.value.rows,expectedRows)
   assert.equal(scoped.value.rows.length,jurisdiction==='unassigned'?10:5)
   const file=await h.send('/api/lanyard/audit.csv?'+params,undefined,reader.cookie)
   assert.equal(file.status,200,file.text);assert.equal(file.text.split('\r\n').filter(x=>x.startsWith('"source"')).length,expectedRows.length)
   assert.ok(!file.text.includes(other.id)&&!file.text.includes('illness'))
  }
  await h.cmd('access.audit.revoke',{...pin(grant),reason:'Quarter reconciliation complete'})
  for(const suffix of ['', '.csv'])assert.equal((await h.send('/api/lanyard/audit'+suffix+'?'+new URLSearchParams({site:p.site,from:'2026-07-01',through:'2026-09-30',jurisdiction:p.state,grantId:grant.id}),undefined,reader.cookie)).status,403)
 }
 for(const key of ['timesheets','shifts','rosters','postings','minors','sickuses','sickpolicies'])assert.deepEqual((await h.state())[key],before[key])
}
async function auditScheduleChanges(h){
 const person=await h.person('CancellationSubject'),other=await h.person('UnchangedColleague'),reader=await h.person('CancellationAuditor')
 const site='California cancellation audit',clock={'x-test-now':String(Date.parse('2026-09-01T12:00:00Z'))}
 for(const p of [person,other])await h.cmd('availability.save',{staffId:p.id,start:'2026-08-31T00:00:00Z',end:'2026-09-07T00:00:00Z'})
 const draft=await h.cmd('roster.prepare',{week:'2026-08-31',shifts:[person,other].map((p,i)=>({staffId:p.id,site,start:`2026-09-0${i+2}T16:00:00Z`,end:`2026-09-0${i+2}T20:00:00Z`,breakMinutes:0}))},h.owner,200,clock)
 await h.cmd('roster.publish',pin(draft),h.owner,200,clock)
 const shift=(await h.state()).shifts.find(r=>r.rosterId===draft.id&&r.staffId===person.id)
 const confirmation=await h.cmd('shift.confirm',pin(shift),person.cookie,200,clock)
 const canceled=await h.cmd('shift.cancel',{...pin(confirmation),reason:'Service canceled by the customer'},h.owner,200,clock)
 const business=await h.cmd('organization.business.save',{name:'Cancellation audit business'})
 await h.cmd('organization.location.save',{name:'Cancellation audit site',site,businessId:business.id,timezone:'UTC'})
 const grant=await h.cmd('access.audit.grant',{staffId:reader.id,businessId:business.id,site,employeeIds:[person.id],jurisdictions:['unassigned'],classes:['schedule'],from:'2026-07-01',through:'2026-09-30',purpose:'Reconcile the cancellation and original posting',endsAt:'2026-12-31T23:59:59Z',wages:false,consent:true})
 const query=new URLSearchParams({site,from:grant.from,through:grant.through,jurisdiction:'unassigned',grantId:grant.id})
 const report=await h.send('/api/lanyard/audit?'+query,undefined,reader.cookie)
 assert.equal(report.status,200,report.text)
 assert.deepEqual(report.value.rows.map(r=>[r.sourceKind,r.sourceId,r.sourceRevision]).sort(),[['shifts',shift.id,4],['rosters',canceled.roster.id,1]].sort())
 const cancellation=report.value.rows.find(r=>r.sourceKind==='rosters')
 assert.deepEqual([cancellation.facts.action,cancellation.facts.reason,cancellation.facts.previousSource],['canceled','Service canceled by the customer',{kind:'shifts',id:shift.id,revision:4}])
 assert.deepEqual(report.value.rows.find(r=>r.sourceKind==='shifts').facts.confirmations,[{at:'2026-09-01T12:00:00.000Z'}])
 assert.ok(!JSON.stringify(report.value.rows).includes(other.id),'a cancellation cannot disclose another employee')
 const csv=await h.send('/api/lanyard/audit.csv?'+query,undefined,reader.cookie)
 assert.equal(csv.status,200,csv.text);assert.ok(csv.text.includes(canceled.roster.id)&&csv.text.includes('Service canceled by the customer'))
 const ownerQuery=new URLSearchParams({site,from:grant.from,through:grant.through,jurisdiction:'all'})
 const ownerReport=(await h.send('/api/lanyard/audit?'+ownerQuery,undefined,h.owner)).value
 assert.ok(ownerReport.rows.filter(r=>r.staffId===other.id).every(r=>r.facts.reason===''),'unchanged shifts do not borrow a cancellation reason')
 const packet=await h.cmd('audit.retain',{site,from:grant.from,through:grant.through,jurisdiction:'all',sourceVersion:ownerReport.sourceVersion,reason:'Preserve the cancellation lineage',consent:true})
 const review=await h.cmd('privacy.records.review',{sourceKind:'auditpackets',sourceId:packet.id})
 assert.ok(review.unresolved.some(r=>r.sourceKind==='shifts'&&r.sourceId===shift.id))
 assert.ok(review.unresolved.some(r=>r.sourceKind==='rosters'&&r.sourceId===canceled.roster.id))
 await h.restart()
 assert.deepEqual((await h.send('/api/lanyard/audit?'+query,undefined,reader.cookie)).value.rows,report.value.rows)
 await h.cmd('access.audit.revoke',{...pin(grant),reason:'Cancellation audit complete'})
 assert.equal((await h.send('/api/lanyard/audit?'+query,undefined,reader.cookie)).status,403)
 return ownerQuery
}
async function auditMinorChecks(h){
 const person=await h.person('ReviewedMinor'),reader=await h.person('MinorAuditReader')
 const minorInput={staffId:person.id,birthDate:'2009-01-01',state:'CA',permit:'synthetic-lanyard-reviewed-permit',permitThrough:'2026-12-31',calendarFrom:'2026-07-01',calendarThrough:'2026-10-31',schoolDays:[],schoolStart:'08:00',schoolEnd:'15:00',authorizations:[{kind:'permit',reference:'synthetic-lanyard-reviewed-permit',from:'2026-07-01',through:'2026-10-31',site:'California reviewed checks',permitKind:'individual-work-permit',dailyMinutes:480,weeklyMinutes:2880,startMinute:300,endMinute:1440}]}
 const minor=await h.cmd('minor.save',minorInput)
 const draft=await h.cmd('time.prepare',{staffId:person.id,site:'California reviewed checks',start:'2026-09-16T16:00:00Z',end:'2026-09-16T20:00:00Z',breakMinutes:0,reason:'Reviewed lawful-hours source'})
 const approved=await h.cmd('time.approve',pin(draft))
 const business=await h.cmd('organization.business.save',{name:'Reviewed minor business'})
 await h.cmd('organization.location.save',{name:'Reviewed minor location',site:'California reviewed checks',businessId:business.id,timezone:'UTC'})
 const grant=await h.cmd('access.audit.grant',{staffId:reader.id,businessId:business.id,site:'California reviewed checks',employeeIds:[person.id],jurisdictions:['CA'],classes:['minor-exception'],from:'2026-07-01',through:'2026-09-30',purpose:'Reconcile retained minor checks',endsAt:'2026-12-31T23:59:59Z',wages:false,consent:true})
 const query=new URLSearchParams({site:grant.site,from:grant.from,through:grant.through,jurisdiction:'CA',grantId:grant.id})
 const read=async()=>{const r=await h.send('/api/lanyard/audit?'+query,undefined,reader.cookie);assert.equal(r.status,200,r.text);return r.value.rows}
 const original=await read()
 assert.equal(original.length,1,'passing minor checks must appear alongside exception outcomes')
 assert.deepEqual(original.map(r=>[r.sourceId,r.sourceRevision,r.facts.check.outcome,r.facts.exceptions]),[[approved.id,approved.revision,'no-recorded-exceptions',[]]])
 assert.deepEqual([original[0].facts.check.recordId,original[0].facts.check.recordRevision,original[0].facts.check.evaluatedAt],[minor.id,minor.revision,'2026-10-27T12:00:00.000Z'])
 // Later private evidence cannot rewrite the outcome previously retained on approved time.
 await h.cmd('minor.save',{...minorInput,...pin(minor),permitThrough:'2026-09-01',authorizations:[]})
 await h.restart();assert.deepEqual(await read(),original)
 const csv=await h.send('/api/lanyard/audit.csv?'+query,undefined,reader.cookie)
 assert.equal(csv.status,200,csv.text);assert.ok(csv.text.includes(approved.id)&&csv.text.includes('no-recorded-exceptions'))
 for(const privateValue of ['birthDate','2009-01-01','synthetic-lanyard-reviewed-permit','hourlyRate',person.email])assert.ok(!csv.text.includes(privateValue),privateValue)
 const correction=await h.cmd('time.prepare',{staffId:person.id,site:grant.site,start:approved.start,end:approved.end,breakMinutes:0,corrects:approved.id,reason:'Re-evaluate the corrected source'})
 const changed=await h.cmd('time.approve',pin(correction))
 const rows=await read()
 assert.deepEqual(rows.map(r=>[r.sourceId,r.sourceRevision,r.facts.check.outcome]).sort(),[[approved.id,3,'no-recorded-exceptions'],[changed.id,changed.revision,'exceptions']].sort())
 assert.ok(rows.find(r=>r.sourceId===changed.id).facts.exceptions.some(e=>e.includes('expired')))
 assert.equal(rows.find(r=>r.sourceId===approved.id).facts.check.recordRevision,1)
 await h.cmd('access.audit.revoke',{...pin(grant),reason:'Minor audit complete'})
 assert.equal((await h.send('/api/lanyard/audit.csv?'+query,undefined,reader.cookie)).status,403)
 return new URLSearchParams({site:grant.site,from:grant.from,through:grant.through,jurisdiction:'CA'})
}
export async function auditBrowser(){
 const browser=await chromium.launch({headless:true,...(process.env.CLOUD_CHROMIUM?{executablePath:'/usr/bin/chromium',args:['--no-sandbox']}:{} )})
 const h=await harness({now:'2026-10-27T12:00:00Z'})
 try{
  const fixture=await auditFixture(h)
  await auditBoundary(h,fixture)
  const back=await h.cmd('time.return',{id:fixture.manual.id,revision:2,reason:'Confirm closing time'})
  await h.cmd('time.resubmit',{...pin(back),start:back.start,end:'2026-10-10T15:00:00Z',breakMinutes:30,note:'Employee corrected closing time'},fixture.alex.cookie)
  const context=await browser.newContext({viewport:{width:1440,height:1000},extraHTTPHeaders:{'x-test-now':String(Date.parse('2026-10-27T12:00:00Z'))}})
  try{
   await context.route('**/*',async route=>{const path=new URL(route.request().url()).pathname;if(path.startsWith('/fonts/')||path.startsWith('/brand/')||/\.(css|js)$/.test(path))try{return await route.fulfill({body:await readFile(join(process.cwd(),'public',path.slice(1))),contentType:path.endsWith('.css')?'text/css':path.endsWith('.js')?'application/javascript':path.endsWith('.svg')?'image/svg+xml':'font/woff2'})}catch{}await route.continue()})
   const [name,...value]=h.owner.split('=');await context.addCookies([{name,value:value.join('='),url:h.origin}])
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
   await page.goto(h.origin+'/app/audit?'+query,{waitUntil:'networkidle'})
   assert.equal(await page.getByRole('heading',{name:'Audit records',exact:true}).count(),1)
   assert.ok((await page.locator('main').innerText()).includes('Checked closing record'))
   assert.ok((await page.locator('main').innerText()).includes('Preset-required retention is not enforced'))
   await page.getByLabel('From',{exact:true}).fill('2026-10-22');await page.getByLabel('Through',{exact:true}).fill('2026-10-22')
   await page.getByRole('button',{name:'Show report'}).click();await page.waitForLoadState('networkidle')
   assert.equal(await page.locator('table tbody tr').count(),3)
   const account=page.locator('[data-tooltip="Account menu"]');assert.equal(await account.count(),1);await account.focus();await page.getByRole('tooltip',{name:'Account menu',exact:true}).waitFor();await account.blur()
   await page.goto(h.origin+'/app/audit?'+query,{waitUntil:'networkidle'})
   assert.ok((await page.locator('table').innerText()).includes('Review closing change'))
   assert.ok((await page.locator('table').innerText()).includes('sick-leave'))
   assert.ok((await page.locator('table').innerText()).includes('Whole workweek across locations'))
   assert.ok((await page.locator('table').innerText()).includes('Employee corrected closing time'))
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   for(const width of [1440,390]){await page.setViewportSize({width,height:1000});if(process.env.AUDIT_SCREENS){await mkdir(process.env.AUDIT_SCREENS,{recursive:true});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:join(process.env.AUDIT_SCREENS,`audit-${width}.png`)})
     await page.locator('tbody tr').filter({hasText:'Employee corrected closing time'}).first().scrollIntoViewIfNeeded();await page.screenshot({path:join(process.env.AUDIT_SCREENS,`audit-edits-${width}.png`)})
     await page.locator('tbody tr').filter({hasText:'Whole workweek across locations'}).first().scrollIntoViewIfNeeded();await page.screenshot({path:join(process.env.AUDIT_SCREENS,`audit-workweek-${width}.png`)})}}
   assert.deepEqual(errors,[])
   for(const [name,params,visible] of [['checks',await auditMinorChecks(h),'no-recorded-exceptions'],['cancellations',await auditScheduleChanges(h),'Service canceled by the customer']]){
    await page.setViewportSize({width:1440,height:1000})
    await page.goto(h.origin+'/app/audit?'+params,{waitUntil:'networkidle'})
    assert.ok((await page.locator('table').innerText()).includes(visible))
    for(const width of [1440,390]){await page.setViewportSize({width,height:1000});if(process.env.AUDIT_SCREENS){await page.screenshot({path:join(process.env.AUDIT_SCREENS,`audit-${name}-${width}.png`),fullPage:true})}}
   }
   const auditor=await h.person('ScreenAuditor')
   const business=await h.cmd('organization.business.save',{name:'Screen audit business'})
   await h.cmd('organization.location.save',{name:'Screen audit cafe',businessId:business.id,site:'Austin',timezone:'UTC'})
   const grant=await h.cmd('access.audit.grant',{staffId:auditor.id,businessId:business.id,site:'Austin',employeeIds:[fixture.alex.id],jurisdictions:['CA'],classes:['minor-exception'],from:'2026-10-01',through:'2026-12-31',purpose:'Review permitted minor exception records',endsAt:'2026-12-31T23:59:59Z',wages:false,consent:true})
   const [auditorName,...auditorValue]=auditor.cookie.split('=');await context.addCookies([{name:auditorName,value:auditorValue.join('='),url:h.origin}])
   const auditQuery=new URLSearchParams({grantId:grant.id,site:'Austin',from:'2026-10-01',through:'2026-12-31',jurisdiction:'CA'})
   await page.setViewportSize({width:1440,height:1000})
   await page.goto(h.origin+'/app/audit?'+auditQuery,{waitUntil:'networkidle'})
   assert.equal(await page.getByRole('heading',{name:'Audit records',exact:true}).count(),1)
   assert.equal(await page.locator('tbody tr').count(),1)
   assert.ok((await page.locator('table').innerText()).includes(fixture.manual.id))
   assert.ok(!(await page.locator('main').innerText()).includes(fixture.foreign.id))
   assert.equal(await page.getByRole('link',{name:'Payroll',exact:true}).count(),0)
   assert.equal(await page.getByLabel('Location',{exact:true}).getAttribute('readonly'),'')
   const download=await page.getByRole('link',{name:'Download audit CSV'}).getAttribute('href')
   assert.equal(new URL(download,h.origin).searchParams.get('grantId'),grant.id)
   await page.getByRole('button',{name:'Show report'}).click();await page.waitForLoadState('networkidle')
   assert.equal(new URL(page.url()).searchParams.get('grantId'),grant.id)
   assert.equal(await page.locator('tbody tr').count(),1)
   const auditorAccount=page.locator('[data-tooltip="Account menu"]');await auditorAccount.focus();await page.getByRole('tooltip',{name:'Account menu',exact:true}).waitFor();await auditorAccount.blur()
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   for(const width of [1440,390]){await page.setViewportSize({width,height:1000});if(process.env.AUDIT_SCREENS){await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:join(process.env.AUDIT_SCREENS,`named-auditor-${width}.png`),fullPage:true})}}
   await h.cmd('access.audit.revoke',{...pin(grant),reason:'Screen review finished'})
   assert.equal((await page.reload({waitUntil:'networkidle'})).status(),403)
   assert.ok(!(await page.locator('body').innerText()).includes(fixture.manual.id))
   assert.deepEqual(errors,[])
  }finally{await context.close()}
 }finally{await h.close();await browser.close()}
}

// Full-quarter preservation proof also runs from the existing archive journey.
// All sources enter through native commands; only corruption probes touch SQL.
export async function auditLargeQuarter(h){
 const packets=[]
 const state=async()=>{const response=await h.send('/api/lanyard/state',undefined,h.owner,{'x-test-now':String(Date.parse('2026-10-27T12:00:00Z'))});assert.equal(response.status,200,response.text);return response.value}
 for(const site of ['Chicago retained quarter','California retained quarter']){
  const people=[await h.person(site.startsWith('Chicago')?'ChicagoQuarterOne':'CaliforniaQuarterOne'),await h.person(site.startsWith('Chicago')?'ChicagoQuarterTwo':'CaliforniaQuarterTwo')]
  const expected=[]
  for(let day=0;day<92;day++){
   const on=new Date(Date.UTC(2026,6,1+day)).toISOString().slice(0,10)
   for(const person of people){
    let record=await h.cmd('time.prepare',{staffId:person.id,site,start:on+'T08:00:00Z',end:on+'T16:00:00Z',breakMinutes:0,reason:'Quarter reconciliation source'})
    for(let edit=0;edit<2;edit++)record=await h.cmd('time.edit',{...pin(record),start:record.start,end:on+`T15:${String(55-edit).padStart(2,'0')}:00Z`,breakMinutes:0,reason:`Review ${edit+1}: `+'核对出勤记录与原始依据'.repeat(40)})
    expected.push([record.id,record.revision])
   }
  }
  const filter={site,from:'2026-07-01',through:'2026-09-30',jurisdiction:'all'},query=new URLSearchParams(filter)
  const report=await h.send('/api/lanyard/audit?'+query,undefined,h.owner),csv=await h.send('/api/lanyard/audit.csv?'+query,undefined,h.owner)
  assert.equal(report.status,200,report.text);assert.equal(csv.status,200,csv.text)
  assert.equal(report.value.rows.length,368)
  for(const category of ['breaks','punch-edit'])assert.deepEqual(report.value.rows.filter(r=>r.category===category).map(r=>[r.sourceId,r.sourceRevision]).sort(),[...expected].sort())
  const input={...filter,sourceVersion:report.value.sourceVersion,reason:'Preserve the complete reviewed quarter',consent:true}
  const beforeSave=await state(),countParts=async()=>Number((await h.db.prepare("SELECT count(*) AS n FROM l_records WHERE kind='auditpayloads'").first()).n),beforeParts=await countParts()
  await h.db.exec("CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON l_commands WHEN instr(NEW.result,'lanyard.audit.chunks.v1')>0 BEGIN SELECT RAISE(ABORT,'synthetic-lanyard-storage-refusal'); END")
  try{await h.cmd('audit.retain',input,h.owner,409)}finally{await h.db.exec('DROP TRIGGER synthetic_audit_failure')}
  assert.deepEqual(await state(),beforeSave,'a failed receipt rolls back the manifest, parts, sources and activity together')
  assert.equal(await countParts(),beforeParts,'failed preservation leaves no orphaned payload parts')
  const summary=await h.cmd('audit.retain',input)
  assert.equal(summary.report,undefined,'large command receipts contain a manifest rather than duplicate payload bytes')
  assert.ok(summary.storage.bytes>1500000,'fixture exceeds the old single-record copy limit')
  await h.cmd('audit.retain',input,h.owner,409)
  const path='/api/lanyard/audit-packets/'+summary.id
  for(const suffix of ['', '.csv'])assert.equal((await h.send(path+suffix,undefined,people[0].cookie)).status,403)
  const original=await h.send(path,undefined,h.owner)
  assert.equal(original.status,200,original.text);assert.deepEqual(original.value.report,report.value);assert.equal(original.value.csv,csv.text)
  assert.equal(original.value.csvSha256,createHash('sha256').update(csv.text).digest('hex'))
  const review=await h.cmd('privacy.records.review',{sourceKind:'auditpackets',sourceId:summary.id})
  assert.deepEqual([...new Set(review.unresolved.filter(r=>r.sourceKind==='timesheets').map(r=>r.sourceId))].sort(),expected.map(r=>r[0]).sort(),'chunked copies retain every source duty reference')
  const before=await state(),partId=summary.storage.parts[0].id
  const part=await h.db.prepare("SELECT data FROM l_records WHERE kind='auditpayloads' AND id=?").bind(partId).first()
  for(const data of [null,JSON.stringify({...JSON.parse(part.data),data:'synthetic-lanyard-damaged'}),JSON.stringify({...JSON.parse(part.data),packetId:'synthetic-lanyard-other-packet'})]){
   if(data===null)await h.db.prepare("DELETE FROM l_records WHERE kind='auditpayloads' AND id=?").bind(partId).run()
   else await h.db.prepare("UPDATE l_records SET data=? WHERE kind='auditpayloads' AND id=?").bind(data,partId).run()
   for(const suffix of ['', '.csv'])assert.equal((await h.send(path+suffix,undefined,h.owner)).status,409,'missing or damaged parts never produce a partial download')
   await h.db.prepare("INSERT INTO l_records(kind,id,revision,data) VALUES('auditpayloads',?,1,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data").bind(partId,part.data).run()
  }
  assert.deepEqual((await state()).timesheets,before.timesheets,'retaining a quarter leaves worked sources unchanged')
  const source=before.timesheets.find(r=>r.id===expected[0][0])
  await h.cmd('time.edit',{...pin(source),start:source.start,end:source.start.slice(0,10)+'T14:00:00Z',breakMinutes:0,reason:'Later quarter correction'})
  assert.deepEqual((await h.send(path,undefined,h.owner)).value,original.value,'later corrections do not rewrite the retained quarter')
  await h.restart()
  assert.deepEqual((await h.send(path,undefined,h.owner)).value,original.value,'every part and authorization survives restart')
  assert.equal((await h.send(path+'.csv',undefined,h.owner)).text,csv.text)
  packets.push(original.value)
 }
 return packets
}
