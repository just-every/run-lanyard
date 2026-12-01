import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '@playwright/test'
import {pin} from './workforce-journey.mjs'

const week='2026-10-19'
export const extensionNow=week+'T19:40:00Z'
const at=time=>week+'T'+time+':00.000Z'
const schedule='/app/schedule?week='+week+'&site=Ocean+Beach'
const preview=schedule+'&extensionSite=Ocean+Beach&extensionEnd=15%3A30'

export async function shiftExtensions(h){
 const grace=await h.person('Grace'),tomas=await h.person('Tomas'),noPunch=await h.person('Nia')
 const booked=await h.person('Ben'),manager=await h.person('Kim','manager'),other=await h.person('Luis','manager')
 await h.cmd('settings.save',{timezone:'America/Los_Angeles'})
 for(const p of [grace,tomas,noPunch,booked,manager,other]){
  await h.cmd('staff.save',{...pin(p),name:p.name,email:p.email,payrollId:p.payrollId,role:p.role,active:true,
   site:p===other?'North Park':'Ocean Beach',position:p.role==='staff'?'Barista':'Manager',hourlyRate:'19.00'})
  if(p.role==='staff')await h.cmd('availability.save',{staffId:p.id,start:at('13:00'),end:at('23:59')})
 }
 await h.cmd('availability.save',{staffId:tomas.id,start:'2026-10-20T00:00:00Z',end:'2026-10-25T00:00:00Z'})
 await h.cmd('policy.save',{site:'Ocean Beach',preset:'CA',from:'2026-01-01',reviewReason:'Reviewed California rules for the cafe'})
 const shift=(p,start,end,breakMinutes=0)=>({staffId:p.id,site:'Ocean Beach',start:at(start),end:at(end),breakMinutes})
 const laterShifts=[20,21,22,23,24].map(date=>({staffId:tomas.id,site:'Ocean Beach',start:`2026-10-${date}T14:00:00Z`,end:`2026-10-${date}T21:00:00Z`,breakMinutes:0}))
 const draft=await h.cmd('roster.prepare',{week,shifts:[
  shift(grace,'14:00','21:30',30),shift(tomas,'16:30','20:30'),shift(noPunch,'17:00','21:00'),
  shift(booked,'17:00','20:30'),shift(booked,'22:00','23:00'),...laterShifts,
 ]})
 const testAt=time=>({'x-test-now':String(Date.parse(at(time)))})
 await h.cmd('roster.publish',pin(draft),h.owner,200,testAt('19:38'))
 const tomasPublished=(await h.state()).shifts.find(x=>x.staffId===tomas.id&&x.start===at('16:30')&&x.status==='published')
 await h.cmd('shift.confirm',pin(tomasPublished),tomas.cookie,200,testAt('19:39'))
 const clock=(p,time)=>h.cmd('clock.in',{commandId:p.name+'-start',capturedAt:at(time)},p.cookie)
 const gracePunch=await clock(grace,'13:30')
 const tomasPunch=await clock(tomas,'16:30')
 await clock(booked,'17:00')
 await h.cmd('clock.breakStart',{commandId:'grace-meal-start',capturedAt:at('18:00'),kind:'meal'},grace.cookie)
 await h.cmd('clock.breakEnd',{commandId:'grace-meal-end',capturedAt:at('18:30')},grace.cookie)
 await h.finishSetup()

 const shifts=async cookie=>(await h.state(cookie)).shifts.filter(x=>x.status==='published')
 const before=await shifts(manager.cookie)
 const tomasShift=before.find(x=>x.id===tomasPublished.id)
 assert.equal(tomasPunch.shiftId,tomasShift.id)
 assert.equal(gracePunch.shiftId,before.find(x=>x.staffId===grace.id).id)
 const denied=await h.send(preview,undefined,other.cookie)
 assert.equal(denied.status,403)
 const staffPage=await h.send(preview,undefined,grace.cookie)
 assert.ok(!staffPage.text.includes('Live shift extensions'))
 await h.cmd('shift.extend',{...pin(tomasShift),end:at('22:30'),breakMinutes:0},manager.cookie,409)

 let unselected
 const browser=await chromium.launch({headless:true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}),
  args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
 try{
  for(const width of [390,1440]){
   const context=await browser.newContext({viewport:{width,height:900},extraHTTPHeaders:{'x-test-now':String(Date.parse(extensionNow))}})
   try{
    await context.route('**/app/*.css',async route=>{
     const path=new URL(route.request().url()).pathname
     await route.fulfill({body:await readFile('public'+path),contentType:'text/css'})
    })
    const [name,...value]=manager.cookie.split('=')
    await context.addCookies([{name,value:value.join('='),url:h.origin}])
    const page=await context.newPage()
    await page.goto(h.origin+schedule,{waitUntil:'domcontentloaded'})
    const card=page.locator('#shift-extensions')
    await card.getByLabel('New end time today').fill('15:30')
    await card.getByRole('button',{name:'Compare extensions'}).click()
    const candidates=card.getByRole('listitem')
    assert.equal(await candidates.count(),2,'only available, clocked-in candidates can extend')
    const graceOption=candidates.filter({hasText:'Grace'}),tomasOption=candidates.filter({hasText:'Tomas'})
    assert.match(await graceOption.innerText(),/8\.5 hrs today.*\n+30 min daily overtime · 0 min weekly overtime/)
    assert.match(await graceOption.innerText(),/Est\. added wages \$23\.75/)
    assert.match(await tomasOption.innerText(),/6\.0 hrs today · 41\.0 hrs this workweek.*\n+0 min daily overtime · 60 min weekly overtime/)
    assert.match(await tomasOption.innerText(),/Est\. added wages \$47\.50/)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    assert.deepEqual(await shifts(manager.cookie),before,'preview has no publication effects')
    if(width===390){
     await card.getByLabel('Extra unpaid break (min)').fill('30')
     await card.getByRole('button',{name:'Compare extensions'}).click()
     assert.match(await graceOption.innerText(),/30 added paid min · 8\.0 hrs today/)
     assert.match(await graceOption.innerText(),/0 min daily overtime/)
     assert.match(await tomasOption.innerText(),/30 min weekly overtime/)
     assert.match(await tomasOption.innerText(),/Est\. added wages \$33\.25/)
     await card.getByLabel('Extra unpaid break (min)').fill('60')
     await card.getByRole('button',{name:'Compare extensions'}).click()
     assert.equal(await candidates.count(),1)
     assert.match(await tomasOption.innerText(),/0 min daily overtime · 0 min weekly overtime/)
     assert.match(await tomasOption.innerText(),/Est\. added wages \$19\.00/)
     continue
    }

    const pinFor=async option=>Object.fromEntries(await option.locator('input').evaluateAll(inputs=>inputs.map(input=>
     [input.name,input.type==='hidden'&&['revision','breakMinutes'].includes(input.name)?Number(input.value):input.value])))
    const selected=await pinFor(tomasOption),alternative=await pinFor(graceOption)
    unselected=alternative
    await h.cmd('shift.extend',selected,other.cookie,403)
    await h.cmd('shift.extend',selected,grace.cookie,403)
    await h.cmd('shift.extend',{...selected,end:at('22:45')},manager.cookie,409)
    const [approval]=await Promise.all([
     page.waitForResponse(r=>r.url().includes('/app/action?name=shift.extend')),
     tomasOption.getByRole('button',{name:'Approve extension for Tomas'}).click(),
    ])
    const html=await approval.text()
    const error=html.match(/<div class="notice error"[^>]*>(.*?)<\/div>/s)?.[1]??(approval.status()!==200?html.slice(0,120):'')
    assert.equal(approval.status(),200,error)
    assert.ok(html.includes('Shift extension published.'),error)
    await h.cmd('shift.extend',alternative,manager.cookie,409)
    await h.cmd('shift.extend',selected,manager.cookie,409)
   }finally{await context.close()}
  }
 }finally{await browser.close()}

 const current=await shifts(manager.cookie),published=current.find(x=>x.id===tomasShift.id)
 assert.deepEqual([published.end,published.minutes,published.revision],[at('22:30'),360,tomasShift.revision+1])
 assert.deepEqual(current.filter(x=>x.id!==tomasShift.id),before.filter(x=>x.id!==tomasShift.id))
 await h.restart()
 const his=await h.send('/api/lanyard/shifts/'+tomasShift.id+'/history',undefined,tomas.cookie)
 assert.equal(his.status,200)
 assert.deepEqual(his.value.events.map(e=>[e.action,e.end]),[['created',at('20:30')],['acknowledged',at('20:30')],['extended',at('22:30')]])
 assert.equal(his.value.events.find(e=>e.action==='extended').by,'Kim')
 const changes=await h.send('/api/lanyard/weeks/'+week+'/changes.csv',undefined,manager.cookie)
 assert.equal(changes.status,200)
 assert.match(changes.text,/extended,Tomas,.*22:30:00\.000Z,Ocean Beach,Kim,Live shift extension/)
 const own=await h.state(tomas.cookie)
 assert.equal(own.shifts.find(x=>x.id===tomasShift.id).end,at('22:30'))
 assert.equal(own.shifts.find(x=>x.id===tomasShift.id).confirmedAt,undefined)
 assert.deepEqual(own.clocks.find(k=>k.id===tomasPunch.id),tomasPunch,'publication preserves the open punch and its shift link')
 assert.ok(own.schedulenotices.some(n=>n.kind==='change'&&n.assignment.end===at('22:30')))
 const closed=await h.cmd('clock.out',{commandId:'tomas-end',capturedAt:at('22:30'),breakMinutes:0},tomas.cookie,200,
  {'x-test-now':String(Date.parse(at('22:31')))})
 assert.deepEqual([closed.clock.id,closed.clock.shiftId,closed.timesheet.minutes],[tomasPunch.id,tomasShift.id,360])

 const coverage=await h.cmd('fairwork.save',{site:'Ocean Beach',preset:'San-Jose',industry:'all',employees:36,locations:2,
  localEmployees:18,subjectToBusinessTax:true,reason:'Reviewed covered employer facts'})
 assert.equal(coverage.covered,true)
 const covered=await h.send(preview,undefined,manager.cookie)
 assert.match(covered.text,/fair-workweek changes require a separate consent and premium review/)
 assert.ok(!covered.text.includes('Approve extension for Grace'))
 const blocked=await h.cmd('shift.extend',unselected,manager.cookie,409)
 assert.match(blocked.error,/fair-workweek/)
 assert.deepEqual(await shifts(manager.cookie),current,'covered shift approval leaves the roster untouched')

 await h.cmd('fairwork.save',{site:'Ocean Beach',revision:coverage.revision,preset:'San-Jose',industry:'all',employees:20,
  locations:2,localEmployees:10,subjectToBusinessTax:true,reason:'Reviewed revised employer facts'})
 for(const cafe of ['Ocean Beach','North Park']){
  const business=await h.cmd('organization.business.save',{name:cafe+' business'})
  await h.cmd('organization.location.save',{name:cafe,site:cafe,businessId:business.id,timezone:'America/Los_Angeles'})
 }
 const graceRecord=(await h.state()).staff.find(p=>p.id===grace.id)
 await h.cmd('staff.save',{...pin(graceRecord),name:grace.name,email:grace.email,payrollId:grace.payrollId,
  role:grace.role,active:true,site:'North Park',position:'Barista',hourlyRate:'19.00'})
 const guest=await h.send(preview,undefined,manager.cookie),owner=await h.send(preview,undefined,h.owner)
 assert.match(guest.text,/Wage estimate is available to the owner or the employee’s home cafe manager/)
 assert.ok(!guest.text.includes('Est. added wages'))
 assert.match(owner.text,/Est. added wages \$23\.75/)
}
