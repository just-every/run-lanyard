import assert from 'node:assert/strict'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from '@playwright/test'
import {harness} from './harness.mjs'
import {iconTooltips} from './browser-controls.mjs'
const pin=r=>({id:r.id,revision:r.revision})
const NOW='2026-11-02T18:00:00Z'
async function fixture(h,classified=false){
 const alex=await h.person('Alex'),bea=await h.person('Bea'),manager=await h.person('Morgan','manager')
 if(classified){
  for(const p of [alex,bea])await h.cmd('staff.save',{...pin(p),name:p.name,email:p.email,payrollId:p.payrollId,role:p.role,active:true,hourlyRate:'20.00'})
  await h.cmd('policy.save',{site:'',from:'2026-10-01',preset:'CA',reviewReason:'Owner reviewed maintained overtime treatment'})
 }
 const period=await h.cmd('period.save',{start:'2026-10-26',end:'2026-11-01'})
 await h.cmd('breakrule.save',{site:'',mealAfterMinutes:300,mealMinutes:30,restEveryMinutes:0,restMinutes:10,premium:false})
 const time=await h.cmd('time.request',{start:'2026-10-26T16:00:00Z',end:classified?'2026-10-27T05:00:00Z':'2026-10-27T00:00:00Z',breakMinutes:0,reason:'Opening punch was missed; employee confirmed actual work',attest:true},alex.cookie)
 const clock=await h.cmd('clock.in',{commandId:'synthetic-lanyard-1',capturedAt:'2026-10-27T16:00:00Z'},bea.cookie)
 const spec={name:'Reviewed native hours',...(classified?{classification:'policy'}:{}),approved:true,header:true,columns:[{field:'employee',header:'Employee'},{field:'code',header:'Earning'},{field:'minutes',header:'Minutes'}],groupBy:[],employees:{},codes:{},jobs:{},locations:{}}
 const template=await h.cmd('payroll.template.save',spec)
 const read=async(cookie=h.owner,status=200,headers={})=>{const r=await h.send('/api/lanyard/cutoffs?periodId='+period.id,undefined,cookie,headers);assert.equal(r.status,status,r.text);return status===200?r.value[0]:r}
 const configure=async(p=period,t=template,revision=0,cutoffAt=NOW,extra={},cookie=h.owner,status=200)=>h.cmd('cutoff.save',{periodId:p.id,periodRevision:p.revision,templateId:t.id,templateRevision:t.revision,revision,cutoffAt,reason:'Owner reviewed provider deadline separately; native monitoring only',reviewed:true,...extra},cookie,status)
 return {alex,bea,manager,period,time,clock,spec,template,read,configure}
}
const sourceBytes=async h=>JSON.stringify({records:(await h.db.prepare("SELECT kind,id,revision,data FROM l_records ORDER BY kind,id").all()).results,claims:(await h.db.prepare('SELECT * FROM l_payroll_claims ORDER BY time_id,time_revision').all()).results})

export async function cutoffFollowup(){
 const h=await harness({now:NOW})
 try{
  const employee=await h.person('Marisol'),coworker=await h.person('Ben'),manager=await h.person('Hector','manager'),outside=await h.person('Carmen','manager')
  await h.cmd('staff.save',{...pin(outside),name:outside.name,email:outside.email,payrollId:outside.payrollId,active:true,role:'manager',site:'Elsewhere'})
  await h.cmd('settings.save',{timezone:'UTC'})
  await h.cmd('mealrule.save',{site:'',enabled:true,afterMinutes:60,deductMinutes:30})
  const at=hm=>`2026-11-02T${hm}:00.000Z`,start=at('09:00'),cutoffAt=at('19:00')
  for(const p of [employee,coworker])await h.cmd('availability.save',{staffId:p.id,start:at('08:00'),end:at('23:00')})
  const draft=await h.cmd('roster.prepare',{week:'2026-11-02',shifts:[
   {staffId:employee.id,start,end:at('16:00'),breakMinutes:30},
   {staffId:coworker.id,start:at('17:30'),end:at('18:15'),breakMinutes:0},
  ]})
  await h.cmd('roster.publish',pin(draft))
  const punch=await h.cmd('clock.in',{commandId:crypto.randomUUID(),capturedAt:start},employee.cookie)
  await h.cmd('clock.in',{commandId:crypto.randomUUID(),capturedAt:at('17:30')},coworker.cookie)
  const period=await h.cmd('period.save',{start:'2026-11-02',end:'2026-11-02'})
  const template=await h.cmd('payroll.template.save',{name:'Reviewed native hours',approved:true,header:true,columns:[{field:'employee',header:'Employee'},{field:'minutes',header:'Minutes'}],groupBy:[],employees:{},codes:{},jobs:{},locations:{}})
  const configure=(revision=0,deadline=cutoffAt)=>h.cmd('cutoff.save',{periodId:period.id,periodRevision:period.revision,templateId:template.id,templateRevision:template.revision,revision,cutoffAt:deadline,reason:'Reviewed payroll deadline',reviewed:true})
  const tick=async (time,delivered=time)=>{
   const worker=await h.mf.getWorker(),result=await worker.scheduled({scheduledTime:new Date(time),cron:'delivered:'+delivered})
   assert.equal(result.outcome,'ok')
  }
  const own=async()=> (await h.state(employee.cookie)).cutoffcases
  const page=async cookie=>{
   const r=await h.send('/app/time?week=2026-11-02',undefined,cookie)
   assert.equal(r.status,200,r.text);return r.text
  }
  const report=async()=> (await h.send(`/api/lanyard/cutoffs?periodId=${period.id}`,undefined,h.owner)).value[0].issues
  const mailCount=h.mailbox.length
  await tick(NOW);assert.deepEqual(await own(),[],'no outreach without a reviewed cutoff')
  const configuration=await configure()
  await tick(at('16:10'));assert.deepEqual(await own(),[],'allow the clock-out grace window')
  await Promise.all([tick(NOW),tick(NOW)])
  const prompts=await own();assert.equal(prompts.length,1)
  const [prompt]=prompts
  assert.deepEqual([prompt.clockId,prompt.requestedAt,prompt.cutoffAt,prompt.status],[punch.id,at('18:00'),cutoffAt,'awaiting_reply'])
  await h.restart();const renewed=await configure(configuration.revision);await tick(NOW)
  assert.deepEqual(await own(),prompts,'restart, cutoff review and replay preserve the same prompt')
  await tick(at('18:30'),at('19:01'));await tick(cutoffAt);await tick(at('19:30'))
  assert.deepEqual((await h.state(coworker.cookie)).cutoffcases,[],'no new prompt at or after the cutoff')
  assert.ok((await report()).some(i=>i.source.id===punch.id&&i.message.includes('private in-app follow-up')))
  const screen=await page(employee.cookie)
  assert.match(screen,/What time did you finish working/);assert.match(screen,/¿A qué hora terminaste de trabajar/)
  assert.match(screen,/name=time\.cutoff\.reply/);assert.match(screen,/name="breakMinutes"/)
  const inbox=(await h.state(employee.cookie)).eventnotices.filter(n=>n.source.id===punch.id)
  assert.deepEqual(inbox.map(n=>n.href),['/app/time#cutoff-follow-up'])
  assert.match(screen,/<form hidden data-clock-form/,'the cutoff case replaces live capture controls but keeps the outbox')
  for(const person of [coworker,manager,outside]){
   const state=await h.state(person.cookie)
   assert.deepEqual(state.cutoffcases,[])
   assert.ok(!state.eventnotices.some(n=>n.source.id===punch.id))
   assert.ok(!(await page(person.cookie)).includes(prompt.id),'only the recipient sees the prompt')
  }
  assert.equal(h.mailbox.length,mailCount,'the prompt is delivered in the app')
  const reply={...pin(prompt),end:at('15:42'),breakMinutes:0,attest:true}
  await h.cmd('time.cutoff.reply',reply,'',401)
  for(const p of [coworker,manager,outside])await h.cmd('time.cutoff.reply',reply,p.cookie,404)
  const otherCompany=await harness({now:NOW})
  try{
   const sameEmail=await otherCompany.person(employee.name)
   assert.deepEqual((await otherCompany.state(sameEmail.cookie)).cutoffcases,[])
   await otherCompany.cmd('time.cutoff.reply',reply,sameEmail.cookie,404)
  }finally{await otherCompany.close()}
  await h.cmd('time.cutoff.reply',{...reply,attest:false},employee.cookie,400)
  await h.cmd('time.cutoff.reply',{...reply,revision:2},employee.cookie,409)
  await h.cmd('clock.out',{commandId:crypto.randomUUID(),capturedAt:at('17:00'),breakMinutes:0},employee.cookie,409)
  await h.cmd('time.confirm',{...pin(punch),end:reply.end,breakMinutes:0},manager.cookie,409)
  assert.deepEqual(await own(),prompts)
  assert.deepEqual((await h.state()).timesheets,[],'a prompt does not invent time')

  await submitCutoffInBrowser(h,employee.cookie)
  const [time]=(await h.state(manager.cookie)).timesheets
  const actor=(await h.state(employee.cookie)).actor
  assert.deepEqual([time.start,time.end,time.breakMinutes,time.minutes,time.attestation.by,time.status],[start,reply.end,0,402,actor.id,'submitted'])
  assert.equal(time.mealDeduction,undefined,'no automatic meal is substituted for an attested zero break')
  assert.match(await page(manager.cookie),/Employee attested to the end time and break/)
  assert.ok(!(await page(outside.cookie)).includes(time.id))
  assert.equal((await own())[0].status,'awaiting_approval')
  assert.ok(!(await h.state(employee.cookie)).eventnotices.some(n=>n.source.id===punch.id),'submitting clears the action notice')
  assert.ok((await report()).some(i=>i.kind==='approval'&&i.source.id===time.id))
  await h.cmd('time.cutoff.reply',reply,employee.cookie,409)
  await h.cmd('time.approve',pin(time),employee.cookie,403)
  await h.cmd('time.approve',pin(time),outside.cookie,403)
  await h.cmd('time.edit',{...pin(time),start,end:reply.end,breakMinutes:15,reason:'Change break'},manager.cookie,409)
  const returned=await h.cmd('time.return',{...pin(time),reason:'Please double-check the break'},manager.cookie)
  assert.equal((await own())[0].status,'returned')
  const corrected={...pin(returned),start,end:reply.end,breakMinutes:15}
  await h.cmd('time.resubmit',corrected,employee.cookie,400)
  const review=await h.cmd('time.resubmit',{...corrected,attest:true},employee.cookie)
  await h.cmd('time.approve',pin(time),manager.cookie,409)
  assert.equal((await own())[0].status,'awaiting_approval')
  const approved=await h.cmd('time.approve',pin(review),manager.cookie)
  assert.deepEqual([approved.approvedBy,approved.breakMinutes,approved.minutes],[(await h.state(manager.cookie)).actor.id,15,387])
  await tick(at('20:00'));await h.restart()
  const cases=await own()
  assert.deepEqual(cases.map(r=>[r.id,r.status,r.timeId,r.approvedAt]),[[prompt.id,'approved',time.id,approved.approvedAt]])
  assert.ok(!(await report()).some(i=>['open_punch','approval'].includes(i.kind)&&i.staffId===employee.id))
  assert.match(await page(employee.cookie),/Approved by a manager/)
  assert.equal((await h.state()).batches.length,0)

  await configure(renewed.revision,at('20:00'));await tick(at('19:15'))
  const [latePrompt]=(await h.state(coworker.cookie)).cutoffcases
  assert.equal(latePrompt.status,'awaiting_reply')
  const rule=await h.cmd('autorule.save',{site:''})
  const preview=await h.send('/api/lanyard/autorules/'+rule.id+'/preview',undefined,h.owner)
  assert.equal(preview.status,200,preview.text)
  await h.cmd('autorule.authorize',{...pin(rule),digest:preview.value.digest})
  const capture={commandId:crypto.randomUUID(),capturedAt:at('18:15'),breakMinutes:0,breakNote:'No unpaid break taken'}
  const receive=()=>h.cmd('clock.out',capture,coworker.cookie,200,{'x-test-now':String(Date.parse(at('19:15')))})
  const received=await receive()
  assert.deepEqual(await receive(),received)
  const [reconciled]=(await h.state(coworker.cookie)).cutoffcases
  assert.deepEqual([reconciled.id,reconciled.status,reconciled.receivedClockOut],[latePrompt.id,'awaiting_approval',true])
  assert.match(await page(coworker.cookie),/Your original clock-out arrived/)
  await h.cmd('time.approve',pin(received.timesheet),manager.cookie)
  assert.equal((await h.state(coworker.cookie)).cutoffcases[0].status,'approved')
 }finally{await h.close()}
}

async function submitCutoffInBrowser(h,cookie){
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']})
 try{
  await h.finishSetup()
  const context=await browser.newContext({viewport:{width:390,height:900},extraHTTPHeaders:{'x-test-now':String(Date.parse(NOW))}})
  const [name,...value]=cookie.split('=');await context.addCookies([{name,value:value.join('='),url:h.origin}])
  await context.route('**/*.js',async route=>{
   const path=new URL(route.request().url()).pathname
   const body=await readFile(join(process.cwd(),'public',path.slice(1))).catch(()=>null)
   if(body)return route.fulfill({body,contentType:'application/javascript'})
   return route.continue()
  })
  const page=await context.newPage()
  await page.goto(h.origin+'/app/schedule',{waitUntil:'load'})
  await page.locator('#activity-inbox a[href="/app/time#cutoff-follow-up"]').click()
  const form=page.locator('#cutoff-follow-up form')
  await form.getByLabel('Actual end time / Hora real de salida').fill('2026-11-02T15:42')
  await form.getByLabel('Unpaid break minutes / Minutos de descanso sin pago').fill('0')
  await form.getByRole('checkbox').check()
  await form.getByRole('button',{name:'Send for approval / Enviar para aprobación'}).click()
  await page.locator('#cutoff-follow-up').getByText('Waiting for manager approval.',{exact:false}).waitFor()
 }finally{await browser.close()}
}

export async function cutoffApi(){
 const clock={now:NOW},h=await harness(clock)
 try{
  const f=await fixture(h),{alex,bea,manager,read,configure}=f
  let {period,time,template}=f
  const noCutoff=await read();assert.equal(noCutoff.timing,'no_cutoff');assert.equal(noCutoff.nativeReadiness,'no_cutoff');assert.equal(noCutoff.providerState,'unknown')
  const beforeInvalid=await sourceBytes(h)
  for(const cookie of [alex.cookie,bea.cookie,manager.cookie]){await read(cookie,403);await configure(period,template,0,NOW,{},cookie,403)}
  await configure(period,template,0,NOW,{reviewed:false},h.owner,400)
  await configure(period,template,0,NOW,{periodRevision:99},h.owner,409)
  await configure(period,template,0,NOW,{templateRevision:99},h.owner,409)
  await configure(period,template,0,'2026-11-01T01:30:00',{},h.owner,400)
  assert.equal(await sourceBytes(h),beforeInvalid)
  let config=await configure()
  const configuredBytes=await sourceBytes(h)
  await configure(period,template,0,NOW,{},h.owner,409)
  assert.equal(await sourceBytes(h),configuredBytes)
  const before=await sourceBytes(h),readState=await h.state()
  for(const [at,timing,milliseconds] of [['2026-11-02T17:59:00Z','before',60000],[NOW,'at',0],['2026-11-02T18:01:00Z','after',-60000]]){
   const r=await read(h.owner,200,{'x-test-now':String(Date.parse(at))});assert.equal(r.timing,timing);assert.equal(r.remainingMilliseconds,milliseconds);assert.equal(r.providerState,'unknown')
  }
  let report=await read()
  for(const kind of ['open_punch','exception','approval','employee_signoff','manager_signoff','period_lock','mapping'])assert.ok(report.issues.some(i=>i.kind===kind),kind)
  assert.ok(report.issues.some(i=>i.message.includes('missed meal break')))
  assert.ok(report.issues.every(i=>i.source.id&&i.source.revision&&i.href.startsWith('/app/')))
  assert.equal(await sourceBytes(h),before,'monitoring does not edit time, claims, periods, templates or payroll bytes')
  assert.deepEqual((await h.state()).batches,readState.batches)
  await h.restart();assert.equal((await read()).configuration.cutoffAt,'2026-11-02T18:00:00.000Z')
  // The two independently specified UTC instants are both 01:30 in Pacific time
  // on the fall-back day, but are one real hour apart.
  for(const [instant,other] of [['2026-11-01T08:30:00Z','2026-11-01T09:30:00Z'],['2026-11-01T09:30:00Z','2026-11-01T08:30:00Z']]){
   config=await configure(period,template,config.revision,instant)
   const r=await read(h.owner,200,{'x-test-now':String(Date.parse(other))});assert.equal(r.remainingMilliseconds,instant.includes('08:')?-3600000:3600000)
   assert.equal((await read(h.owner,200,{'x-test-now':String(Date.parse(instant))})).timing,'at')
  }
  config=await configure(period,template,config.revision)
  const job=await h.cmd('job.save',{name:'Counter',skills:[],certifications:[]})
  await h.cmd('availability.save',{staffId:alex.id,start:'2026-10-25T00:00:00Z',end:'2026-11-02T20:00:00Z'})
  const shifts=[{staffId:alex.id,start:'2026-11-01T08:30:00Z',end:'2026-11-01T10:30:00Z',breakMinutes:0,label:'Actual work must be confirmed separately'}]
  const draft=await h.cmd('roster.prepare',{week:'2026-10-26',shifts});await h.cmd('roster.publish',pin(draft))
  const originalCount=(await h.state()).timesheets.length
  assert.ok((await read()).issues.some(i=>i.kind==='missing_punch'&&i.source.kind==='shifts'))
  assert.equal((await h.state()).timesheets.length,originalCount,'monitoring never turns scheduled hours into worked hours')
  let factual=await h.cmd('time.prepare',{staffId:alex.id,start:shifts[0].start,end:shifts[0].end,breakMinutes:0,job:job.id,site:'East',reason:'Employee supplied actual fallback-day work; awaiting confirmation'})
  assert.ok(!(await read()).issues.some(i=>i.kind==='missing_punch'))
  assert.ok((await read()).issues.some(i=>i.kind==='confirmation'&&i.source.id===factual.id))
  assert.ok((await read()).issues.some(i=>i.kind==='mapping'&&i.message.startsWith('Unmapped job')))
  assert.ok((await read()).issues.some(i=>i.kind==='mapping'&&i.message.startsWith('Unmapped location')))
  factual=await h.cmd('time.acknowledge',pin(factual),alex.cookie)
  assert.ok(!(await read()).issues.some(i=>i.kind==='confirmation'&&i.source.id===factual.id))
  await h.cmd('time.approve',pin(factual),alex.cookie,403)
  await h.cmd('time.approve',pin(factual),manager.cookie,403)
  await h.cmd('time.approve',pin(factual))
  const stopped=await h.cmd('clock.out',{commandId:'synthetic-lanyard-2',capturedAt:'2026-10-27T17:00:00Z',breakMinutes:0},bea.cookie)
  assert.ok(!(await read()).issues.some(i=>i.kind==='open_punch'))
  time=await h.cmd('time.approve',pin(time),manager.cookie)
  assert.ok((await read()).issues.some(i=>i.kind==='exception'&&i.source.id===time.id),'approval alone does not resolve a break or missed-punch case')
  await h.cmd('time.resolve',{...pin(time),reason:'Employee facts reviewed; missed meal retained without inventing a break'},alex.cookie,403)
  time=await h.cmd('time.resolve',{...pin(time),reason:'Employee facts reviewed; missed meal retained without inventing a break'},manager.cookie)
  await h.cmd('time.approve',pin(stopped.timesheet),bea.cookie,403)
  const second=await h.cmd('time.approve',pin(stopped.timesheet),manager.cookie)
  assert.ok(!(await read()).issues.some(i=>i.kind==='exception'||i.kind==='approval'))
  const fullSpec={...f.spec,employees:{[alex.id]:{id:'synthetic-lanyard-3',workflow:'W-2'},[bea.id]:{id:'synthetic-lanyard-4',workflow:'W-2'}},codes:{regular:'REG'},jobs:{[job.id]:'COUNTER'},locations:{East:'EAST'}}
  template=await h.cmd('payroll.template.save',{...fullSpec,...pin(template)})
  assert.ok(!(await read()).issues.some(i=>i.kind==='mapping'));assert.ok((await read()).issues.some(i=>i.kind==='configuration'))
  await configure(period,template,config.revision,NOW,{templateRevision:template.revision-1},h.owner,409)
  config=await configure(period,template,config.revision)
  for(const cookie of [alex.cookie,bea.cookie,manager.cookie])period=await h.cmd('period.signoff',pin(period),cookie)
  // A later native correction invalidates earlier signoffs, without changing its facts.
  const edited=await h.cmd('time.prepare',{staffId:alex.id,start:time.start,end:'2026-10-26T23:00:00Z',breakMinutes:0,corrects:time.id,reason:'Employee reported the true earlier finish'})
  let corrected=await h.cmd('time.approve',pin(edited),manager.cookie)
  corrected=await h.cmd('time.acknowledge',pin(corrected),alex.cookie)
  assert.ok((await read()).issues.some(i=>i.kind==='employee_signoff'&&i.staffId===alex.id))
  assert.ok((await read()).issues.some(i=>i.kind==='manager_signoff'))
  await h.cmd('period.lock',pin(period),h.owner,409)
  if(corrected.exceptions?.length)corrected=await h.cmd('time.resolve',{...pin(corrected),reason:'Reasoned break review on the corrected facts'},manager.cookie)
  let personalSignoff
  for(const cookie of [alex.cookie,manager.cookie]){
   period=await h.cmd('period.signoff',pin(period),cookie)
   if(cookie===alex.cookie)personalSignoff=period
  }
  const retained=structuredClone(period.signoffHistory)
  const beforePrivateReads=await sourceBytes(h)
  assert.deepEqual((await h.state()).periods.find(p=>p.id===period.id).signoffHistory,retained,'owner retains the full manager review history')
  for(const person of [alex,bea]){
   const visible=(await h.state(person.cookie)).periods.find(p=>p.id===period.id)
   assert.deepEqual(visible.signoffHistory,retained.filter(x=>x.role==='employee'&&x.staffId===person.id))
   assert.ok(!JSON.stringify(visible).includes(person===alex?second.id:corrected.id),'snapshot excludes coworker revisions after renewed signoff')
  }
  assert.ok(!JSON.stringify(personalSignoff).includes(second.id),'employee signoff response excludes coworker time and manager sources')
  assert.ok(personalSignoff.signoffHistory.length>0,'employee keeps their earlier signoff')
  assert.equal(await sourceBytes(h),beforePrivateReads,'private reads preserve retained review history')
  assert.ok(retained.some(x=>x.role==='manager'&&x.sources.includes(second.id)),'renewed manager signoff retains the actual earlier sources')
  const privatePeriod=async(cookie,foreign)=>{
   const p=(await h.state(cookie)).periods.find(p=>p.id===period.id)
   assert.ok(p.signoffs.every(x=>x.staffId===foreign.mine))
   assert.ok((p.signoffHistory??[]).every(x=>x.role==='employee'&&x.staffId===foreign.mine))
   for(const id of foreign.ids)assert.ok(!JSON.stringify(p).includes(id),'private period must not disclose a coworker time identity: '+id)
   return p
  }
  await privatePeriod(bea.cookie,{mine:bea.id,ids:[time.id,corrected.id,factual.id]})
  await privatePeriod(alex.cookie,{mine:alex.id,ids:[second.id]})
  assert.deepEqual((await h.state(manager.cookie)).periods.find(p=>p.id===period.id).signoffHistory,retained)
  // Renewing the other employee's signoff must protect both JSON representations.
  let beaEdit=await h.cmd('time.prepare',{staffId:bea.id,start:second.start,end:'2026-10-27T17:30:00Z',breakMinutes:0,corrects:second.id,reason:'Employee confirmed the later finish'})
  beaEdit=await h.cmd('time.acknowledge',pin(beaEdit),bea.cookie)
  await h.cmd('time.approve',pin(beaEdit),manager.cookie)
  const answer=await h.cmd('period.signoff',pin(period),bea.cookie)
  assert.ok(!JSON.stringify(answer).includes(corrected.id),'signoff command response must not disclose coworker sources')
  assert.ok(answer.signoffHistory.every(x=>x.staffId===bea.id))
  period=(await h.state()).periods.find(p=>p.id===period.id)
  period=await h.cmd('period.signoff',pin(period),manager.cookie)
  await h.restart()
  await privatePeriod(bea.cookie,{mine:bea.id,ids:[time.id,corrected.id,factual.id]})
  period=await h.cmd('period.lock',pin(period))
  await privatePeriod(bea.cookie,{mine:bea.id,ids:[time.id,corrected.id,factual.id]})
  report=await read();assert.equal(report.nativeReadiness,'ready',JSON.stringify(report.issues));assert.equal(report.providerState,'unknown')
  const noWrites=await sourceBytes(h);await read();await h.state();assert.equal(await sourceBytes(h),noWrites)
  await h.cmd('time.prepare',{staffId:alex.id,start:corrected.start,end:corrected.end,breakMinutes:30,corrects:corrected.id,reason:'A locked period cannot change'},h.owner,409)
  const exported=await h.cmd('payroll.export',pin(await h.cmd('payroll.prepare',{templateId:template.id})))
  period=await h.cmd('period.close',{...pin(period),reference:'synthetic-lanyard-5 owner-recorded reference only'})
  assert.equal((await read()).providerState,'unknown','manual closure is not provider readback')
  await privatePeriod(bea.cookie,{mine:bea.id,ids:[time.id,corrected.id,factual.id]})
  const locked=structuredClone(period),paid=await sourceBytes(h)
  let late=await h.cmd('time.prepare',{staffId:alex.id,start:corrected.start,end:'2026-10-26T22:00:00Z',breakMinutes:0,corrects:corrected.id,reason:'Later employee-confirmed correction after the recorded run'})
  assert.equal((await read()).nativeReadiness,'needs_attention')
  assert.equal((await h.state()).batches.find(b=>b.id===exported.id).csv,exported.csv)
  late=await h.cmd('time.acknowledge',pin(late),alex.cookie)
  if(late.exceptions?.length)late=await h.cmd('time.resolve',{...pin(late),reason:'Review later corrected break facts'},manager.cookie)
  late=await h.cmd('time.approve',pin(late),manager.cookie)
  const delta=await h.cmd('payroll.prepare',{ids:[late.id],templateId:template.id});assert.equal(delta.lines.reduce((n,l)=>n+l.minutes,0),-60)
  await h.cmd('payroll.export',pin(delta));assert.equal((await read()).nativeReadiness,'ready')
  assert.deepEqual((await h.state()).periods.find(p=>p.id===period.id).locked,locked.locked)
  assert.equal((await h.send(`/api/lanyard/batches/${exported.id}.csv`,undefined,h.owner)).text,exported.csv)
  assert.notEqual(await sourceBytes(h),paid)
  const key=await h.cmd('agent.create',{label:'Preparation only'})
  const agent=await h.send('/api/lanyard/agent/context',undefined,'',{authorization:`Bearer ${key.token}`});assert.deepEqual(agent.value.cutoffs,[]);assert.deepEqual(agent.value.cutoffReports,[]);assert.ok(agent.value.periods.every(p=>p.signoffHistory.length===0))
  assert.equal((await h.send('/api/lanyard/agent/command',{name:'cutoff.save',input:{}},'',{authorization:`Bearer ${key.token}`})).status,403)
  for(const cookie of [alex.cookie,manager.cookie]){const state=await h.state(cookie);assert.deepEqual(state.cutoffs,[]);assert.deepEqual(state.cutoffReports,[])}
  await h.cmd('agent.revoke',{id:key.id});assert.equal((await h.send('/api/lanyard/agent/context',undefined,'',{authorization:`Bearer ${key.token}`})).status,401)
  const beforeInput=(await h.state()).batches
  await h.cmd('payroll.input.save',{staffId:alex.id,date:'2026-11-01',kind:'PTO',minutes:60,amountCents:2000,reference:'synthetic-lanyard-40',reason:'Separately reviewed non-work input'})
  assert.ok((await read()).issues.some(i=>i.kind==='mapping'&&i.message==='Unmapped earning code: PTO'))
  template=await h.cmd('payroll.template.save',{...fullSpec,...pin(template),codes:{regular:'REG',PTO:'VAC'}})
  config=await configure(period,template,config.revision)
  assert.equal((await read()).nativeReadiness,'ready')
  assert.deepEqual((await h.state()).batches,beforeInput,'native monitoring never exports a newly reviewed input')
  const inputBatch=await h.cmd('payroll.prepare',{templateId:template.id});assert.deepEqual(inputBatch.lines.map(l=>[l.payCode,l.minutes]),[['PTO',60]])
  await h.cmd('payroll.export',pin(inputBatch))
  const currentAlex=(await h.state()).staff.find(p=>p.id===alex.id)
  await h.cmd('staff.save',{...pin(currentAlex),name:alex.name,email:alex.email,payrollId:alex.payrollId,role:'staff',active:false})
  await read(alex.cookie,403)
  await h.restart();assert.equal((await read()).nativeReadiness,'ready');assert.equal((await h.send(`/api/lanyard/batches/${exported.id}.csv`,undefined,h.owner)).text,exported.csv)
  assert.ok(!(await h.state(bea.cookie)).periods.some(p=>JSON.stringify(p.signoffHistory).includes(corrected.id)),'private history remains filtered after restart')
  assert.equal(second.minutes,60)
 }finally{await h.close()}
}

export async function cutoffBrowser(){
 const h=await harness({now:NOW}),browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
 try{
  const f=await fixture(h,true),{alex,bea,manager}=f
  await h.mf.dispatchFetch(h.origin+'/setup',{method:'POST',headers:{origin:h.origin,cookie:h.owner,'content-type':'application/x-www-form-urlencoded','x-test-now':String(Date.parse(NOW))},body:'confirm=yes',redirect:'manual'})
  const context=await browser.newContext({viewport:{width:1440,height:1000},extraHTTPHeaders:{'x-test-now':String(Date.parse(NOW))}})
  try{
   await context.route('**/*',async route=>{
    const p=new URL(route.request().url()).pathname
    if(p.startsWith('/fonts/')||p.startsWith('/brand/')||/\.(css|js)$/.test(p))try{return await route.fulfill({body:await readFile(join(process.cwd(),'public',p.slice(1))),contentType:p.endsWith('.css')?'text/css':p.endsWith('.js')?'application/javascript':p.endsWith('.svg')?'image/svg+xml':'font/woff2'})}catch{}
    await route.continue()
   })
   const [name,...cookie]=h.owner.split('=');await context.addCookies([{name,value:cookie.join('='),url:h.origin}])
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
   const open=path=>page.goto(h.origin+path,{waitUntil:'networkidle'})
   const proof=async(label)=>{
    if(!process.env.CUTOFF_SCREENS)return
    await mkdir(process.env.CUTOFF_SCREENS,{recursive:true})
    for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await page.screenshot({path:join(process.env.CUTOFF_SCREENS,`${label}-${width}.png`),fullPage:true})}
    await page.setViewportSize({width:1440,height:1000})
   }
   await open('/app/payroll');assert.match(await page.locator('#pay-cutoff-monitor').innerText(),/No cutoff configured/)
   const initial=await sourceBytes(h);await open('/app/payroll');assert.equal(await sourceBytes(h),initial)
   await open('/app/settings#pay-cutoffs')
   const configure=page.locator('#pay-cutoffs form')
   await page.locator('#pay-cutoffs summary').click()
   await configure.getByLabel('Cutoff instant in UTC').fill(NOW)
   await configure.getByLabel('Owner-approved export template').selectOption(f.template.id+'|1')
   await configure.getByLabel('Review reason',{exact:true}).fill('Owner reviewed UTC cutoff and selected native template')
   await configure.getByRole('checkbox').check()
   let period=await h.cmd('period.signoff',pin(f.period),manager.cookie)
   await configure.getByRole('button',{name:'Save reviewed cutoff'}).click();await page.waitForLoadState('networkidle')
   assert.match(await page.locator('.notice.error').innerText(),/Revision changed/);assert.equal((await h.state()).cutoffs.length,0)
   await page.locator('#pay-cutoffs summary').click()
   await configure.getByLabel('Cutoff instant in UTC').fill(NOW)
   await configure.getByLabel('Owner-approved export template').selectOption(f.template.id+'|1')
   await configure.getByLabel('Review reason',{exact:true}).fill('Reviewed refreshed period and exact UTC cutoff')
   await configure.getByRole('checkbox').check()
   await configure.getByRole('button',{name:'Save reviewed cutoff'}).click();await page.waitForLoadState('networkidle')
   assert.equal(await page.locator('.notice.error').count(),0);assert.equal((await h.state()).cutoffs.length,1)
   await proof('cutoff-settings')
   await open('/app/payroll')
   const monitor=page.locator('#pay-cutoff-monitor')
   const visible=await monitor.innerText();for(const fact of ['Native review needs attention','Provider state: unknown','no confirmed end','missed meal break','Unmapped employee'])assert.ok(visible.includes(fact),fact)
   const href=await monitor.getByRole('link',{name:'Review source'}).first().getAttribute('href');assert.ok(href.startsWith('/app/time?week=2026-10-26'))
   await monitor.getByRole('link',{name:'Review source'}).first().click();await page.waitForLoadState('networkidle');assert.equal(new URL(page.url()).pathname,'/app/time')
   await open('/app/payroll');await iconTooltips(page)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await proof('cutoff-needs-attention')
   await open('/app/settings#template-'+f.template.id)
   const mappings=page.locator('#template-'+f.template.id)
   await mappings.locator('summary').click()
   for(const [i,p] of [alex,bea,manager].entries()){
    const group=mappings.locator('fieldset').filter({has:page.locator('legend',{hasText:p.name})})
    if(p===manager)continue
    await group.getByLabel('Provider employee ID',{exact:true}).fill('synthetic-lanyard-'+(i+30))
    await group.getByLabel('Reviewed worker treatment').selectOption('W-2')
   }
   await mappings.getByLabel('Earning code · regular',{exact:true}).fill('REG')
   await mappings.getByRole('checkbox').check();await mappings.getByRole('button',{name:'Approve export mappings'}).click();await page.waitForLoadState('networkidle')
   assert.equal(await page.locator('.notice.error').count(),0)
   assert.equal((await h.state()).paytemplates.find(t=>t.id===f.template.id).employees[alex.id].id,'synthetic-lanyard-30')
   await open('/app/payroll');assert.match(await monitor.innerText(),/selected export template changed/)
   const ended=await h.cmd('clock.out',{commandId:'synthetic-lanyard-20',capturedAt:'2026-10-27T17:00:00Z',breakMinutes:0},bea.cookie)
   await h.cmd('time.approve',pin(ended.timesheet),manager.cookie)
   let time=await h.cmd('time.approve',pin(f.time),manager.cookie)
   time=await h.cmd('time.resolve',{...pin(time),reason:'Reviewed missed punch and missed meal without inventing time'},manager.cookie)
   for(const cookie of [alex.cookie,bea.cookie,manager.cookie])period=await h.cmd('period.signoff',pin(period),cookie)
   period=await h.cmd('period.lock',pin(period))
   await open('/app/settings#pay-cutoffs');await page.locator('#pay-cutoffs summary').click()
   await configure.getByLabel('Review reason',{exact:true}).fill('Reviewed locked period and current mappings')
   await configure.getByRole('checkbox').check();await configure.getByRole('button',{name:'Save reviewed cutoff'}).click();await page.waitForLoadState('networkidle')
   assert.equal(await page.locator('.notice.error').count(),0)
   await open('/app/payroll')
   assert.match(await monitor.innerText(),/Unmapped earning code: overtime/)
   const mappingIssue=monitor.locator('li').filter({hasText:'Unmapped earning code: overtime'})
   await mappingIssue.getByRole('link',{name:'Review source'}).click();await page.waitForLoadState('networkidle')
   assert.equal(new URL(page.url()).pathname,'/app/settings')
   await mappings.locator('summary').click()
   assert.equal(await mappings.getByLabel('Earning code · overtime',{exact:true}).count(),1,'generated overtime has a native correction field')
   const beforeOTMapping=await h.state()
   await mappings.getByLabel('Earning code · overtime',{exact:true}).fill('OT')
   await mappings.getByRole('checkbox').check();await mappings.getByRole('button',{name:'Approve export mappings'}).click();await page.waitForLoadState('networkidle')
   assert.equal(await page.locator('.notice.error').count(),0)
   const afterOTMapping=await h.state()
   assert.deepEqual(afterOTMapping.timesheets,beforeOTMapping.timesheets)
   assert.deepEqual(afterOTMapping.batches,beforeOTMapping.batches)
   await open('/app/settings#pay-cutoffs');await page.locator('#pay-cutoffs summary').click()
   await configure.getByLabel('Review reason',{exact:true}).fill('Reviewed generated overtime mapping')
   await configure.getByRole('checkbox').check();await configure.getByRole('button',{name:'Save reviewed cutoff'}).click();await page.waitForLoadState('networkidle')
   await open('/app/payroll');assert.match(await monitor.innerText(),/Unmapped earning code: double time/)
   await monitor.locator('li').filter({hasText:'Unmapped earning code: double time'}).getByRole('link',{name:'Review source'}).click();await page.waitForLoadState('networkidle')
   await mappings.locator('summary').click()
   assert.equal(await mappings.getByLabel('Earning code · overtime',{exact:true}).inputValue(),'OT')
   const beforeDTMapping=await h.state()
   await mappings.getByLabel('Earning code · double time',{exact:true}).fill('DT')
   await proof('cutoff-generated-mappings')
   await mappings.getByRole('checkbox').check();await mappings.getByRole('button',{name:'Approve export mappings'}).click();await page.waitForLoadState('networkidle')
   assert.equal(await page.locator('.notice.error').count(),0)
   const afterDTMapping=await h.state()
   assert.deepEqual(afterDTMapping.timesheets,beforeDTMapping.timesheets)
   assert.deepEqual(afterDTMapping.batches,beforeDTMapping.batches)
   await h.restart()
   await open('/app/settings#pay-cutoffs');await page.locator('#pay-cutoffs summary').click()
   await configure.getByLabel('Review reason',{exact:true}).fill('Reviewed all generated earning mappings after reload')
   await configure.getByRole('checkbox').check();await configure.getByRole('button',{name:'Save reviewed cutoff'}).click();await page.waitForLoadState('networkidle')
   const beforeReady=await sourceBytes(h);await open('/app/payroll')
   assert.match(await monitor.innerText(),/Native review complete/);assert.match(await monitor.innerText(),/Provider state: unknown/)
   assert.equal(await sourceBytes(h),beforeReady)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await iconTooltips(page);assert.deepEqual(errors,[])
   await proof('cutoff-native-review-complete')
   await h.restart()
   const template=(await h.state()).paytemplates.find(t=>t.id===f.template.id)
   assert.deepEqual(template.codes,{regular:'REG',overtime:'OT','double time':'DT'})
   const batch=await h.cmd('payroll.prepare',{templateId:f.template.id})
   assert.deepEqual(batch.classificationLines.filter(l=>l.staffId===alex.id).map(l=>[l.earningCode,l.minutes,l.costCents]),[['regular',480,16000],['overtime',240,12000],['double time',60,4000]])
   assert.ok(batch.csvPreview.split('\r\n').includes('synthetic-lanyard-30,OT,240'))
   assert.ok(batch.csvPreview.split('\r\n').includes('synthetic-lanyard-30,DT,60'))
   const exported=await h.cmd('payroll.export',pin(batch))
   for(const row of ['synthetic-lanyard-30,REG,480','synthetic-lanyard-30,OT,240','synthetic-lanyard-30,DT,60','synthetic-lanyard-31,REG,60'])assert.ok(exported.csv.split('\r\n').includes(row),row)
   assert.equal((await h.send(`/api/lanyard/batches/${exported.id}.csv`,undefined,h.owner)).text,exported.csv)
  }finally{await context.close()}
 }finally{await browser.close();await h.close()}
}
