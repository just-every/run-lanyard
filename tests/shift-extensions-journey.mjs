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
 await h.cmd('policy.save',{site:'Ocean Beach',preset:'CA',from:'2026-01-01',reviewReason:'Reviewed California rules for the cafe'})
 const shift=(p,start,end,breakMinutes=0)=>({staffId:p.id,start:at(start),end:at(end),breakMinutes})
 const draft=await h.cmd('roster.prepare',{week,shifts:[
  shift(grace,'14:00','21:30',30),shift(tomas,'16:30','20:30'),shift(noPunch,'17:00','21:00'),
  shift(booked,'17:00','20:30'),shift(booked,'22:00','23:00'),
 ]})
 await h.cmd('roster.publish',pin(draft))
 const clock=(p,time)=>h.cmd('clock.in',{commandId:p.name+'-start',capturedAt:at(time)},p.cookie)
 const gracePunch=await clock(grace,'13:30')
 const tomasPunch=await clock(tomas,'16:30')
 await clock(booked,'17:00')
 await h.cmd('clock.breakStart',{commandId:'grace-meal-start',capturedAt:at('18:00'),kind:'meal'},grace.cookie)
 await h.cmd('clock.breakEnd',{commandId:'grace-meal-end',capturedAt:at('18:30')},grace.cookie)
 await h.finishSetup()

 const shifts=async cookie=>(await h.state(cookie)).shifts.filter(x=>x.status==='published')
 const before=await shifts(manager.cookie)
 const tomasShift=before.find(x=>x.staffId===tomas.id)
 assert.equal(tomasPunch.shiftId,tomasShift.id)
 assert.equal(gracePunch.shiftId,before.find(x=>x.staffId===grace.id).id)
 const denied=await h.send(preview,undefined,other.cookie)
 assert.equal(denied.status,403)
 const staffPage=await h.send(preview,undefined,grace.cookie)
 assert.ok(!staffPage.text.includes('Live shift extensions'))
 await h.cmd('shift.extend',{...pin(tomasShift),end:at('22:30'),breakMinutes:0},manager.cookie,409)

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
    assert.match(await tomasOption.innerText(),/6\.0 hrs today.*\n+0 min daily overtime · 0 min weekly overtime/)
    assert.match(await tomasOption.innerText(),/Est\. added wages \$38\.00/)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    assert.deepEqual(await shifts(manager.cookie),before,'preview has no publication effects')
    if(width===390){
     await card.getByLabel('Extra unpaid break (min)').fill('30')
     await card.getByRole('button',{name:'Compare extensions'}).click()
     assert.match(await graceOption.innerText(),/30 added paid min · 8\.0 hrs today/)
     assert.match(await graceOption.innerText(),/0 min daily overtime/)
     assert.match(await tomasOption.innerText(),/Est\. added wages \$28\.50/)
     continue
    }

    const pinFor=async option=>Object.fromEntries(await option.locator('input').evaluateAll(inputs=>inputs.map(input=>
     [input.name,input.type==='hidden'&&['revision','breakMinutes'].includes(input.name)?Number(input.value):input.value])))
    const selected=await pinFor(tomasOption),alternative=await pinFor(graceOption)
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
 const his=await h.send('/api/lanyard/shifts/'+tomasShift.id+'/history',undefined,tomas.cookie)
 assert.equal(his.status,200)
 assert.deepEqual(his.value.events.map(e=>[e.action,e.end]),[['created',at('20:30')],['extended',at('22:30')]])
 assert.equal(his.value.events[1].by,'Kim')
 const own=await h.state(tomas.cookie)
 assert.equal(own.shifts.find(x=>x.id===tomasShift.id).end,at('22:30'))
 assert.deepEqual(own.clocks.find(k=>k.id===tomasPunch.id),tomasPunch,'publication preserves the open punch and its shift link')
 assert.ok(own.schedulenotices.some(n=>n.kind==='change'&&n.assignment.end===at('22:30')))
 const closed=await h.cmd('clock.out',{commandId:'tomas-end',capturedAt:at('22:30'),breakMinutes:0},tomas.cookie,200,
  {'x-test-now':String(Date.parse(at('22:31')))})
 assert.deepEqual([closed.clock.id,closed.clock.shiftId,closed.timesheet.minutes],[tomasPunch.id,tomasShift.id,360])
}
