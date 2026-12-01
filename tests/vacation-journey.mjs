import assert from 'node:assert/strict'

const pin=r=>({id:r.id,revision:r.revision})
const week='2026-10-12'
const now='2026-10-16T19:00:00Z'
const schedule='/app/schedule?week='+week
const times=(day,start='16:00',end='18:00')=>({start:`2026-10-${day}T${start}:00Z`,end:`2026-10-${day}T${end}:00Z`})

async function form(h,cookie,name,back,fields){
 const response=await h.mf.dispatchFetch(h.origin+'/app/action?'+new URLSearchParams({name,returnTo:back}),{
  method:'POST',headers:{origin:h.origin,cookie,'content-type':'application/x-www-form-urlencoded','x-test-now':String(Date.parse(now))},
  body:new URLSearchParams(fields).toString()
 })
 assert.equal(response.status,200,name)
 const page=await response.text()
 assert.ok(!page.includes('notice error'),name)
 return page
}

export async function vacationJourney(h){
 await h.finishSetup()
 const site='Ocean Beach'
 const place=async(name,role='staff',cafe=site)=>{
  const w=await h.person(name,role)
  await h.cmd('staff.save',{...pin(w),name:w.name,email:w.email,payrollId:w.payrollId,role,active:true,site:cafe,position:'Barista',hourlyRate:'20.00'})
  return w
 }
 const alex=await place('Alex'),ben=await place('Ben')
 const manager=await place('Priya','manager'),other=await place('Omar','manager','Mission')
 const config={site,from:week,code:'PTO',denominator:2,increment:30,wait:0,carry:180}
 const sick=await h.cmd('sickpolicy.save',{...config,preset:'employer',code:'SICK',denominator:4})
 await h.cmd('vacationpolicy.save',config,manager.cookie,403)
 const payroll=await h.send('/app/payroll',undefined,h.owner)
 assert.ok(payroll.text.includes('Add a vacation policy'))
 assert.ok((await form(h,h.owner,'vacationpolicy.save','/app/payroll',config)).includes('Ocean Beach · effective '+week))
 const vacation=(await h.state()).sickpolicies.find(p=>p.bank==='vacation')
 assert.notEqual(vacation.id,sick.id)
 await h.cmd('sickpolicy.save',{...config,...pin(vacation),preset:'employer',from:'2026-10-13'},h.owner,409)
 const work=await h.cmd('time.prepare',{staffId:alex.id,...times('12','15:00','23:00'),breakMinutes:0,reason:'Reviewed worked shift for both banks'})
 await h.cmd('time.approve',pin(work))
 await h.cmd('payroll.export',pin(await h.cmd('payroll.prepare',{})))
 const balances=async(on='2026-10-16')=>{
  const result=await h.send('/api/lanyard/sick-balances?asOf='+on,undefined,h.owner)
  assert.equal(result.status,200)
  return [vacation,sick].map(p=>result.value.find(r=>r.staffId===alex.id&&r.policyId===p.id).balanceMinutes)
 }
 assert.deepEqual(await balances(),[240,120])
 const own=await h.send(schedule,undefined,alex.cookie)
 assert.ok(own.text.includes('My vacation PTO'))
 assert.ok(own.text.includes('4.0 hrs available'))
 assert.ok((await h.send('/app/time?week='+week,undefined,alex.cookie)).text.includes('2.0 hrs paid leave available'))
 const input={policyId:vacation.id,...times('14'),minutes:120}
 await h.cmd('vacation.request',{...input,policyId:sick.id},alex.cookie,409)
 await h.cmd('sick.request',{...input,purpose:'employer-approved'},alex.cookie,409)
 await h.cmd('vacation.request',{...input,minutes:90},ben.cookie,409)
 await h.cmd('vacation.request',{...input,minutes:45},alex.cookie,409)
 await h.cmd('leaverule.save',{kind:'blackout',site,from:'2026-10-15',to:'2026-10-15',label:'Private event',mode:'refuse'},manager.cookie)
 const blackout=await h.cmd('vacation.request',{...input,...times('15')},alex.cookie,409)
 assert.match(blackout.error,/Private event blackout/)
 assert.ok((await form(h,alex.cookie,'vacation.request',schedule,input)).includes('2.0 hrs pending'))
 const use=(await h.state(alex.cookie)).sickuses.find(u=>u.bank==='vacation')
 const leave=(await h.state(alex.cookie)).leave.find(r=>r.id===use.leaveId)
 assert.deepEqual(await balances(),[240,120],'requests do not consume either bank')
 assert.ok(!(await h.state(ben.cookie)).leave.some(r=>r.id===leave.id))
 assert.deepEqual((await h.state(ben.cookie)).sickBalances.map(r=>r.staffId),[ben.id,ben.id])
 const absence=await h.cmd('leave.request',{...times('14','15:00','23:00'),reason:'Time off'},ben.cookie)
 await h.cmd('leave.decide',{...pin(absence),decision:'approved'},manager.cookie)
 await h.cmd('leaverule.save',{kind:'limit',site,position:'Barista',max:1,mode:'override'},manager.cookie)
 const decision={...pin(leave),decision:'approved'}
 const warning=await h.send(schedule,undefined,manager.cookie)
 assert.ok(warning.text.includes('1 Barista at Ocean Beach already off on Oct 14'))
 assert.ok(warning.text.includes('Override reason'))
 assert.ok(!(await h.send(schedule,undefined,other.cookie)).text.includes('Vacation PTO · 2.0 hrs'))
 await h.cmd('leave.decide',decision,alex.cookie,403)
 await h.cmd('leave.decide',decision,other.cookie,403)
 await h.cmd('leave.decide',{...decision,revision:99,override:'Wrong revision'},manager.cookie,409)
 await h.cmd('sick.decide',{...pin(use),decision:'approved',reference:'alternate-door'},h.owner,409)
 await h.cmd('leave.decide',decision,manager.cookie,409)
 assert.deepEqual(await balances(),[240,120])
 await h.cmd('payroll.prepare',{},h.owner,409)
 const approved=await form(h,manager.cookie,'leave.decide',schedule,{...decision,override:'Extra barista confirmed'})
 assert.ok(approved.includes('Override: Extra barista confirmed'))
 assert.deepEqual(await balances(),[120,120])
 const earlier=await h.cmd('vacation.request',{...input,...times('13','16:00','19:00'),minutes:150},alex.cookie,409)
 assert.match(earlier.error,/overdraw previously approved vacation PTO/)
 const ownAfter=await h.send(schedule,undefined,alex.cookie)
 assert.ok(ownAfter.text.includes('2.0 hrs available · 0.0 hrs pending'))
 assert.ok(ownAfter.text.includes('Vacation PTO · 2.0 hrs'))
 assert.ok((await h.send('/app/time?week='+week,undefined,alex.cookie)).text.includes('Vacation PTO (approved)'))
 await h.cmd('leave.decide',decision,manager.cookie,409)
 const batch=await h.cmd('payroll.prepare',{}),competing=await h.cmd('payroll.prepare',{})
 assert.deepEqual(batch.lines.map(l=>[l.sickUseId,l.minutes,l.costCents,l.payCode]),[[use.id,120,4000,'PTO']])
 assert.equal(batch.csvPreview.trimEnd().split('\r\n').length,2)
 assert.ok((await h.send('/app/payroll',undefined,h.owner)).text.includes('Vacation PTO'))
 await h.cmd('payroll.export',pin(batch),manager.cookie,403)
 await form(h,h.owner,'payroll.export','/app/payroll',pin(batch))
 const filePath=`/api/lanyard/batches/${batch.id}.csv`
 const file=await h.send(filePath,undefined,h.owner)
 assert.equal(file.status,200)
 assert.equal(file.text,batch.csvPreview)
 assert.match(file.text,/120,"?2\.0000"?,[^,]*,"?PTO"?[,\r]/)
 await h.cmd('payroll.export',pin(competing),h.owner,409)
 await h.cmd('payroll.prepare',{},h.owner,409)
 await h.restart()
 assert.equal((await h.send(filePath,undefined,h.owner)).text,file.text)
 assert.deepEqual(await balances(),[120,120])

 const shift={staffId:alex.id,...times('19'),breakMinutes:0,site,label:'Counter'}
 await h.cmd('availability.save',times('19'),alex.cookie)
 const roster=await h.cmd('roster.prepare',{week:'2026-10-19',shifts:[shift]})
 await h.cmd('roster.publish',pin(roster))
 const overlap=await h.cmd('vacation.request',{...input,...times('19'),minutes:60},alex.cookie)
 const pending=(await h.state()).leave.find(r=>r.id===overlap.leaveId)
 const conflicts=await h.send('/app/schedule?week=2026-10-19',undefined,manager.cookie)
 assert.ok(conflicts.text.includes('Remove the conflicting published shift before approving vacation PTO.'))
 await h.cmd('leave.decide',{...pin(pending),decision:'approved',override:'Tried to leave the published shift in place'},manager.cookie,409)
 await h.cmd('leave.decide',{...pin(pending),decision:'rejected'},manager.cookie)
 assert.equal((await h.state(alex.cookie)).sickuses.find(u=>u.id===overlap.id).status,'rejected')
}
