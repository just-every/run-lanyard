// SCHEDULE-003 through the manager's native Schedule and the public state/command doors.
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
import {harness} from './harness.mjs'
import {browserAssets} from './policy-settings-journey.mjs'

const pin=({id,revision})=>({id,revision})

export async function siteTimezoneJourney(){
 const h=await harness();let browser
 try{
  await h.finishSetup()
  await h.cmd('settings.save',{timezone:'UTC'})
  const manager=await h.person('Riley','manager'),worker=await h.person('Alex')
  const west='Pacific Cafe',east='Eastern Cafe',week='2026-10-26',legacyWeek='2026-10-19'
  await h.cmd('staff.save',{...pin(manager),name:manager.name,email:manager.email,payrollId:manager.payrollId,role:'manager',active:true,site:west})
  await h.cmd('staff.save',{...pin(worker),name:worker.name,email:worker.email,payrollId:worker.payrollId,role:'staff',active:true,site:west})
  await h.cmd('availability.save',{staffId:worker.id,start:legacyWeek+'T00:00:00Z',end:'2026-11-03T00:00:00Z'})
  const legacy={staffId:worker.id,start:'2026-10-19T03:00:00Z',end:'2026-10-19T05:00:00Z',breakMinutes:0,label:'Before location setup',site:west}
  await h.cmd('roster.publish',pin(await h.cmd('roster.prepare',{week:legacyWeek,shifts:[legacy]},manager.cookie)),manager.cookie)
  const stale=await h.cmd('roster.prepare',{week,shifts:[{...legacy,start:week+'T18:00:00Z',end:week+'T19:00:00Z',timezone:'UTC'}]},manager.cookie)

  const business=await h.cmd('organization.business.save',{name:'Two cafe group'})
  const locations=[]
  for(const [site,timezone] of [[west,'America/Los_Angeles'],[east,'America/New_York']]){
   locations.push(await h.cmd('organization.location.save',{name:site,site,timezone,businessId:business.id}))
  }
  const other=await h.cmd('organization.business.save',{name:'Separate cafe group'})
  await h.cmd('organization.location.save',{name:'Other cafe',site:'Other cafe',timezone:'America/Phoenix',businessId:other.id})
  await h.cmd('organization.member.save',{staffId:worker.id,locationIds:locations.map(l=>l.id),departmentIds:[]})
  const rejected=await h.send('/api/lanyard/command',{name:'roster.publish',input:pin(stale)},manager.cookie)
  assert.equal(rejected.status,409)
  assert.match(rejected.value.error,/Cafe timezone changed/)
  const managerState=await h.state(manager.cookie)
  assert.deepEqual(managerState.locations,[],'the timezone view grants no organization access')
  assert.deepEqual(managerState.settings.siteTimezones,{[west]:'America/Los_Angeles',[east]:'America/New_York'})
  assert.deepEqual((await h.state(worker.cookie)).settings.siteTimezones,{[west]:'America/Los_Angeles'})

  browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
  const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Pacific/Honolulu'})
  await browserAssets(context)
  const [name,...value]=manager.cookie.split('=')
  await context.addCookies([{name,value:value.join('='),url:h.origin}])
  const page=await context.newPage(),errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const open=(date=week,site='all')=>page.goto(h.origin+`/app/schedule?week=${date}&site=${encodeURIComponent(site)}&view=draft`)
  const form=page.locator('[data-roster-form]'),rows=form.locator('.shift-input')
  const field=(row,key)=>row.locator(`[data-shift=${key}]`)
  const submit=async (button,command)=>{
   const [response]=await Promise.all([page.waitForResponse(r=>r.url().includes('name='+command)),page.waitForEvent('load'),button.click()])
   assert.equal(response.status(),200)
   await expect(page.locator('.notice.error')).toHaveCount(0)
  }
  const fill=async (row,site,start,end,label)=>{
   await field(row,'staffId').selectOption(worker.id)
   await field(row,'site').fill(site)
   await field(row,'start').fill(start)
   await field(row,'end').fill(end)
   await field(row,'breakMinutes').fill('0')
   await field(row,'label').fill(label)
  }

  await open()
  await rows.first().locator('[data-remove-shift]').click()
  await fill(rows.first(),east,'2026-10-31T22:00','2026-11-01T04:00','Eastern overnight')
  await expect(rows.first().locator('[data-shift-zone]')).toHaveText('America/New_York')
  await expect(page.locator('.editor-shift input[type=range]')).toHaveValue('420')
  await form.locator('[data-add-shift]').click()
  await fill(rows.nth(1),'','2026-11-01T22:00','2026-11-02T04:00','Pacific overnight')
  await expect(rows.nth(1).locator('[data-shift-zone]')).toHaveText('America/Los_Angeles')
  await expect(form.locator('[data-live-review]')).toContainText('2 added')
  await form.locator('[data-live-review] summary').click()
  await expect(form.locator('[data-live-review] li').filter({hasText:'Eastern overnight'})).toContainText('11/1/26, 4:00 AM America/New_York')

  await submit(form.getByRole('button',{name:'Prepare draft',exact:true}),'roster.prepare')
  await expect(page.locator('[data-saved-review] li').filter({hasText:'Eastern overnight'})).toContainText('Sat Oct 31, 10:00 pm – Sun Nov 1, 4:00 am ET')
  await expect(page.locator('[data-saved-review] li').filter({hasText:'Pacific overnight'})).toContainText('Sun Nov 1, 10:00 pm – Mon Nov 2, 4:00 am PT')
  await expect(field(rows.first(),'start')).toHaveValue('2026-10-31T22:00')
  await expect(field(rows.nth(1),'end')).toHaveValue('2026-11-02T04:00')

  const draftState=await h.state(manager.cookie)
  await field(rows.first(),'end').fill('2026-11-01T01:30')
  await form.getByRole('button',{name:'Prepare draft',exact:true}).click()
  await expect(form.locator('[data-editor-status]')).toContainText('occurs twice in America/New_York')
  assert.equal((await h.state(manager.cookie)).version,draftState.version,'ambiguous edit never writes')
  await field(rows.first(),'end').fill('2026-11-01T04:00')

  await submit(page.getByRole('button',{name:'Publish this revision',exact:true}),'roster.publish')
  await expect(page.locator('.pub-state')).toContainText('Published')
  await expect(page.locator('.wk-cell[data-day=sat] .shift').filter({hasText:'Eastern overnight'}).locator('.t')).toHaveText('10:00 pm – Sun Nov 1 4:00 am ET')
  await expect(page.locator('.wk-cell[data-day=sun] .shift').filter({hasText:'Pacific overnight'}).locator('.t')).toHaveText('10:00 pm – Mon Nov 2 4:00 am PT')
  await page.setViewportSize({width:390,height:900})
  await page.locator('.day-picker [data-show=sun]').click()
  await expect(page.locator('.wk-cell[data-day=sun] .shift').filter({hasText:'Pacific overnight'})).toBeVisible()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)

  await h.restart()
  const published=(await h.state(manager.cookie)).shifts.filter(x=>x.status==='published'&&x.label.endsWith('overnight'))
  assert.deepEqual(published.map(({site,start,end,minutes})=>({site,start,end,minutes})).sort((a,b)=>a.site.localeCompare(b.site)),[
   {site:east,start:'2026-11-01T02:00:00.000Z',end:'2026-11-01T09:00:00.000Z',minutes:420},
   {site:west,start:'2026-11-02T06:00:00.000Z',end:'2026-11-02T12:00:00.000Z',minutes:360}
  ])
  assert.deepEqual((await h.state(worker.cookie)).settings.siteTimezones,{[west]:'America/Los_Angeles',[east]:'America/New_York'})
  const eastern=published.find(x=>x.site===east)
  const shift={staffId:worker.id,start:eastern.start,end:eastern.end,site:east,breakMinutes:0}
  const overlap=await h.cmd('roster.prepare',{week,shifts:[shift,{...shift,site:west,start:'2026-11-01T03:00:00Z',end:'2026-11-01T04:00:00Z'}]},manager.cookie)
  assert.deepEqual(overlap.conflicts.map(x=>x.reason),['Overlapping shift','Overlapping shift'],'different local hours overlap in UTC')
  await h.cmd('roster.publish',pin(overlap),manager.cookie,409)

  const next='2026-11-02'
  const adjacent=await h.cmd('roster.prepare',{week:next,shifts:[{...shift,start:next+'T07:00:00Z',end:next+'T08:00:00Z',timezone:'America/New_York'}]},manager.cookie)
  assert.deepEqual(adjacent.conflicts.map(x=>x.reason),['Overlapping shift'],'the neighboring cafe-local week still conflicts in UTC')
  await h.cmd('roster.publish',pin(adjacent),manager.cookie,409)

  await page.setViewportSize({width:1440,height:1000})
  await open(legacyWeek,west)
  await expect(page.locator('.wk-cell[data-day=mon] .shift').filter({hasText:legacy.label})).toContainText('Sun Oct 18 8:00 pm')
  await expect(form.locator('.editor-day[data-date="2026-10-19"] .editor-shift')).toContainText('2026-10-18 20:00')
  await submit(form.getByRole('button',{name:'Prepare draft',exact:true}),'roster.prepare')
  const retained=(await h.state(manager.cookie)).shifts.find(x=>x.label===legacy.label&&x.status==='draft')
  assert.equal(retained.start,'2026-10-19T03:00:00.000Z')
  assert.equal(retained.end,'2026-10-19T05:00:00.000Z')

  // Use the published week by replacing the overlapping draft with the same published boundaries.
  await h.cmd('roster.prepare',{week,shifts:published.map(({staffId,start,end,breakMinutes,label,site})=>({staffId,start,end,breakMinutes,label,site}))},manager.cookie)
  const template=await h.cmd('template.save',{week,name:'Two local nights'},manager.cookie)
  assert.deepEqual(template.slots.map(({site,day,start,end,endDay})=>({site,day,start,end,endDay})),[
   {site:east,day:5,start:'22:00',end:'04:00',endDay:1},
   {site:west,day:6,start:'22:00',end:'04:00',endDay:1}
  ])
  const copied=await h.cmd('roster.copy',{fromWeek:week,week:next,days:[6]},manager.cookie)
  assert.deepEqual(copied.shifts.filter(x=>x.label==='Pacific overnight').map(x=>[x.start,x.end]),[['2026-11-09T06:00:00.000Z','2026-11-09T12:00:00.000Z']])
  const applied=await h.cmd('template.apply',{id:template.id,week:'2026-11-09',days:[5]},manager.cookie)
  assert.deepEqual(applied.shifts.map(x=>[x.start,x.end]),[['2026-11-15T03:00:00.000Z','2026-11-15T09:00:00.000Z']])

  await h.cmd('recurrence.save',{staffId:worker.id,site:east,days:[6],start:'02:30',end:'04:00',breakMinutes:0,from:'2027-03-14',until:'2027-03-21'},manager.cookie)
  const missing=await h.send('/api/lanyard/command',{name:'recurrence.apply',input:{week:'2027-03-08'}},manager.cookie)
  assert.equal(missing.status,409)
  assert.match(missing.value.error,/does not exist in America\/New_York/)
  const repeated=await h.cmd('recurrence.apply',{week:'2027-03-15'},manager.cookie)
  assert.deepEqual(repeated.shifts.map(x=>[x.start,x.end]),[['2027-03-21T06:30:00.000Z','2027-03-21T08:00:00.000Z']])
  assert.deepEqual(errors,[])
 }finally{await browser?.close();await h.close()}
}
