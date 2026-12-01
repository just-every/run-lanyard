import assert from 'node:assert/strict'
import {readFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from '@playwright/test'
import {harness} from './harness.mjs'
const pin=r=>({id:r.id,revision:r.revision})
export async function geofenceFixture(h,savePolicy=policy=>h.cmd('geofence.save',policy),enrollDevice=site=>h.send('/api/lanyard/command',{name:'clockbrowser.enroll',input:{site,label:'Location phone',type:'phone'}},h.owner)){
 const policy={site:'Ocean Beach',latitude:37.76,longitude:-122.5,radiusMeters:200,maxAccuracyMeters:50,retentionDays:30,enabled:true,consent:true}
 const rule=await savePolicy(policy)
 const device=await enrollDevice(policy.site)
 assert.equal(device.status,200,device.text)
 const alex=await h.person('Alex'),ben=await h.person('Ben'),lead=await h.person('Lead','manager')
 for(const p of [alex,ben,lead])await h.cmd('staff.save',{...pin(p),name:p.name,email:p.email,payrollId:p.payrollId,role:p.role,active:true,site:'Ocean Beach',hourlyRate:'20.00'})
 const cookie=alex.cookie+'; '+device.cookie
 const capture=async(name,at,location,status=200,using=cookie)=>h.cmd(name,{commandId:crypto.randomUUID(),capturedAt:at,...(name==='clock.out'?{breakMinutes:0}:{}),...(location!==undefined?{location}:{})},using,status)
 const coords=at=>({latitude:37.76,longitude:-122.5,accuracyMeters:5,observedAt:at,consent:true,noticeSeen:true})
 const inside=await capture('clock.in','2025-06-01T16:00:00Z',coords('2025-06-01T16:00:00Z'))
 const outside=await capture('clock.out','2025-06-01T17:00:00Z',{...coords('2025-06-01T17:00:00Z'),longitude:-122.51})
 return {alex,ben,lead,policy,rule,device,cookie,capture,coords,inside,outside}
}
export async function geofenceApi(h){
 const f=await geofenceFixture(h),{alex,ben,lead,rule,cookie,capture,coords,inside,outside,device}=f
 const state=await h.state(),receipts=state.georeceipts
 assert.deepEqual(receipts.sort((a,b)=>a.capturedAt.localeCompare(b.capturedAt)).map(r=>r.status),['inside geofence','out-of-zone punch'])
 assert.ok(outside.timesheet.exceptions.includes('out-of-zone punch'))
 const t=state.timesheets.find(t=>t.id===outside.timesheet.id);assert.equal(t.locationReview.length,2)
 assert.deepEqual((await h.cmd('time.approveMany',{items:[pin(t)]})).approved,[])
 assert.match((await h.cmd('time.approveMany',{items:[pin(t)]})).skipped[0].reason,/out-of-zone punch/)
 const source=receipts.find(r=>r.id===outside.locationReceiptId)
 await h.cmd('location.review',{...pin(source),reason:'Employee disputes the boundary; captured evidence retained'})
 const reviewed=(await h.state()).georeceipts.find(r=>r.id===source.id),{reviews,revision,...unchanged}=reviewed,{revision:priorRevision,...original}=source
 assert.deepEqual(unchanged,original);assert.equal(reviews.length,1)
 const beforeCount=(await h.state()).georeceipts.length
 for(const who of [ben.cookie,lead.cookie]){assert.deepEqual((await h.state(who)).georeceipts,[]);assert.ok((await h.state(who)).timesheets.every(t=>!t.locationReview));await h.cmd('location.review',{...pin(reviewed),reason:'Unauthorized review'},who,403);await h.cmd('geofence.save',f.policy,who,403)}
 assert.equal((await h.state(alex.cookie)).georeceipts.length,2)
 const key=await h.cmd('agent.create',{label:'Location custody refusal'}),agent=await h.send('/api/lanyard/agent/context',undefined,'',{authorization:`Bearer ${key.token}`})
 assert.deepEqual(agent.value.georeceipts,[]);assert.deepEqual(agent.value.geofences,[]);assert.ok(agent.value.timesheets.every(t=>!t.locationReview));assert.ok(!JSON.stringify(agent.value).includes('latitude'))
 // Non-punch calls and unconsented or stale evidence cannot collect coordinates.
 await h.cmd('clock.breakStart',{commandId:crypto.randomUUID(),capturedAt:'2025-06-01T18:00:00Z',kind:'meal',location:coords('2025-06-01T18:00:00Z')},cookie,400)
 await capture('clock.in','2025-06-02T16:00:00Z',{...coords('2025-06-02T16:00:00Z'),consent:false},403)
 await capture('clock.in','2025-06-02T16:00:00Z',coords('2025-06-02T15:58:00Z'),409)
 assert.equal((await h.state()).georeceipts.length,beforeCount)
 await capture('clock.in','2025-06-02T16:00:00Z',{...coords('2025-06-02T16:00:00Z'),accuracyMeters:100})
 const denied=await capture('clock.out','2025-06-02T17:00:00Z',{noticeSeen:true,failure:'permission denied'})
 assert.ok(denied.timesheet.exceptions.includes('poor location accuracy'));assert.ok(denied.timesheet.exceptions.includes('location permission denied'))
 const failed=(await h.state()).georeceipts.find(r=>r.id===denied.locationReceiptId);assert.equal(failed.latitude,undefined)
 await capture('clock.in','2025-06-03T16:00:00Z',undefined)
 const missing=await capture('clock.out','2025-06-03T17:00:00Z',undefined);assert.ok(missing.timesheet.exceptions.includes('location unavailable'))
 await capture('clock.in','2025-06-04T16:00:00Z',{...coords('2025-06-04T16:00:00Z'),latitude:37.7615,accuracyMeters:50})
 const boundary=await capture('clock.out','2025-06-04T17:00:00Z',coords('2025-06-04T17:00:00Z'))
 assert.ok(boundary.timesheet.exceptions.includes('geofence boundary uncertain'),'the entire accuracy circle must fit, not just its center')
 const inReceipt=receipts.find(r=>r.id===inside.locationReceiptId)
 await h.cmd('location.erase',{...pin(inReceipt),reason:'Too early',consent:true},h.owner,409,{'x-test-now':String(Date.parse('2025-06-02T16:00:00Z'))})
 await h.cmd('geofence.save',{...f.policy,revision:rule.revision,longitude:-122.51})
 assert.deepEqual((await h.state()).georeceipts.find(r=>r.id===inside.locationReceiptId).geofence,{latitude:37.76,longitude:-122.5,radiusMeters:200,maxAccuracyMeters:50})
 const privacyConsent={consent:true,reason:'synthetic-lanyard-71 reviewed retention'}
 const privacyHold=await h.cmd('privacy.hold',{staffId:alex.id,type:'location',hold:true,...privacyConsent})
 await h.cmd('location.erase',{...pin(reviewed),reason:'Held by employee privacy review',consent:true},h.owner,409)
 await h.cmd('privacy.hold',{staffId:alex.id,type:'location',hold:false,revision:privacyHold.revision,...privacyConsent})
 const longRetention=await h.cmd('privacy.retention',{type:'location',days:36500,...privacyConsent})
 await h.cmd('location.erase',{...pin(reviewed),reason:'Retention review not yet due',consent:true},h.owner,409)
 await h.cmd('privacy.retention',{type:'location',days:1,revision:longRetention.revision,...privacyConsent})
 const held=await h.cmd('location.hold',{...pin(reviewed),hold:true,reason:'Employer dispute hold'})
 await h.cmd('location.erase',{...pin(held),reason:'Expired coordinates',consent:true},h.owner,409)
 const released=await h.cmd('location.hold',{...pin(held),hold:false,reason:'Review completed'})
 await h.cmd('location.erase',{...pin(released),reason:'Expired coordinates',consent:true})
 const erased=(await h.state()).georeceipts.find(r=>r.id===source.id);assert.equal(erased.latitude,undefined);assert.equal(erased.longitude,undefined);assert.equal(erased.distanceMeters,undefined);assert.equal(erased.status,source.status);assert.equal(erased.capturedAt,source.capturedAt);assert.ok(erased.erasedAt)
 const commandRows=(await h.db.prepare('SELECT result FROM l_commands').all()).results.filter(r=>JSON.parse(r.result).result?.locationReceiptId===source.id);assert.equal(commandRows.length,1);assert.ok(!commandRows[0].result.includes('latitude'))
 await h.restart();assert.ok((await h.state()).georeceipts.find(r=>r.id===source.id).erasedAt)
 // Enrollment revocation applies to new captures and to an identical prior retry.
 await h.cmd('clockbrowser.revoke',{id:device.value.id})
 await capture('clock.in','2025-06-05T16:00:00Z',coords('2025-06-05T16:00:00Z'),403)
 const originalIn=receipts.find(r=>r.id===inside.locationReceiptId)
 await h.cmd('clock.in',{commandId:originalIn.commandId,capturedAt:originalIn.capturedAt,location:coords(originalIn.capturedAt)},cookie,403)
 const rejected=await h.cmd('clock.report',{commandId:crypto.randomUUID(),capture:{name:'clock.in',input:{commandId:crypto.randomUUID(),capturedAt:'2025-06-04T16:00:00Z',location:coords('2025-06-04T16:00:00Z')}},error:'Device access revoked'},alex.cookie)
 assert.equal(rejected.capture.input.location,undefined)
 assert.ok(!JSON.stringify((await h.state(lead.cookie)).clockissues).includes('latitude'),'rejected-capture reports never expose coordinates to managers')
 assert.equal((await h.state()).georeceipts.length,8)
 await locationAfterTransfer(h,f)
}

async function locationAfterTransfer(h,{policy,ben,lead}){
 await h.finishSetup()
 const home=(await h.state()).geofences.find(r=>r.site===policy.site)
 await h.cmd('geofence.save',{...policy,enabled:false,revision:home.revision})
 const site='Mission',destination=await h.cmd('geofence.save',{...policy,site})
 const device=await h.send('/api/lanyard/command',{name:'clockbrowser.enroll',input:{site,label:'Mission phone',type:'phone'}},h.owner)
 assert.equal(device.status,200)
 const job=await h.cmd('job.save',{name:'Counter',skills:[],certifications:[]})
 await h.cmd('workforce.save',{staffId:ben.id,jobs:[job.id],skills:[],certifications:[],sites:[policy.site,site],preferences:[],minHours:0,maxHours:40,classification:'Hourly',employmentType:'part-time',startDate:'2024-01-01',rates:[]})
 const captureTime=minutesAgo=>new Date(Date.now()-minutesAgo*60000).toISOString()
 const cookie=ben.cookie+'; '+device.cookie
 await h.cmd('clock.in',{commandId:crypto.randomUUID(),capturedAt:captureTime(4)},cookie)
 assert.doesNotMatch((await h.send('/app/time',undefined,cookie)).text,/<fieldset data-punch-location>/)
 await h.cmd('clock.transfer',{commandId:crypto.randomUUID(),capturedAt:captureTime(2),job:job.id,site},cookie)
 assert.match((await h.send('/app/time',undefined,cookie)).text,/<fieldset data-punch-location>/)
 assert.ok(!(await h.state(lead.cookie)).geofences.some(r=>r.id===destination.id))
 const capturedAt=captureTime(1)
 const result=await h.cmd('clock.out',{commandId:crypto.randomUUID(),capturedAt,breakMinutes:0,location:{latitude:policy.latitude,longitude:policy.longitude,accuracyMeters:5,observedAt:capturedAt,noticeSeen:true,consent:true}},cookie)
 const receipt=(await h.state(ben.cookie)).georeceipts.find(r=>r.id===result.locationReceiptId)
 assert.deepEqual([receipt.site,receipt.policyId,receipt.status],[site,destination.id,'inside geofence'])
 assert.ok(!(await h.state(ben.cookie)).geofences.some(r=>r.id===destination.id))
}
export async function geofenceBrowser(){
 const browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 try{for(const width of [1440,390]){const h=await harness({secure:true}),context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
 try{const page=await context.newPage()
 await h.finishSetup()
 await context.route('**/*',async route=>{const path=new URL(route.request().url()).pathname;if(path.startsWith('/fonts/')||path.startsWith('/brand/')||/\.(css|js)$/.test(path))try{return await route.fulfill({body:await readFile(join(process.cwd(),'public',path.slice(1))),contentType:path.endsWith('.css')?'text/css':path.endsWith('.js')?'application/javascript':path.endsWith('.svg')?'image/svg+xml':'font/woff2'})}catch{}await route.continue()})
 const [name,...value]=h.owner.split('=');await context.addCookies([{name,value:value.join('='),url:h.origin}])
 const f=await geofenceFixture(h,policy=>configureGeofence(h,page,policy),site=>enrollGeofenceDevice(page,site))
 await page.goto(h.origin+'/app/time?week=2025-05-26',{waitUntil:'networkidle'})
 const review=page.locator('#approve .punch-locations');assert.match(await review.innerText(),/inside geofence/);assert.match(await review.innerText(),/out-of-zone punch/);assert.match(await review.innerText(),/accuracy 5 m/)
 await review.scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 if(process.env.C37_SCREENS){await mkdir(process.env.C37_SCREENS,{recursive:true});await page.screenshot({path:join(process.env.C37_SCREENS,`location-review-${width}.png`)})}
 await page.getByRole('link',{name:'Previous week',exact:true}).focus();await page.getByRole('tooltip',{name:'Previous week',exact:true}).waitFor({state:'visible'})
 const account=page.locator('summary[aria-label="Account"]');await account.focus();await page.getByRole('tooltip',{name:'Account menu',exact:true}).waitFor({state:'visible'})
 await page.getByText('Filter and approve many',{exact:true}).click();const bulk=page.getByRole('button',{name:'Approve 1 shown',exact:true});await bulk.scrollIntoViewIfNeeded();await bulk.click();await page.waitForLoadState('networkidle');assert.match(await page.getByRole('status').filter({hasText:'Approved 0 · skipped 1'}).innerText(),/Approved 0 · skipped 1/);assert.match(await page.getByRole('status').filter({hasText:'Approved 0 · skipped 1'}).innerText(),/out-of-zone punch/)
 if(process.env.C37_SCREENS)await page.screenshot({path:join(process.env.C37_SCREENS,`location-bulk-skip-${width}.png`)})
 await page.goto(h.origin+'/app/agent',{waitUntil:'networkidle'});await page.getByText('Human command reference',{exact:true}).click();const command=page.locator('dt').filter({hasText:'geofence.save'});await command.scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(process.env.C37_SCREENS)await page.screenshot({path:join(process.env.C37_SCREENS,`location-command-reference-${width}.png`)})
 await locationCaptureBrowser(h,context,page,f,width)
 }finally{await context.close();await h.close()}}}finally{await browser.close()}
}

async function fillGeofence(editor,policy){
 for(const [label,value] of [
  ['Latitude',policy.latitude],['Longitude',policy.longitude],
  ['Clock-in radius (meters)',policy.radiusMeters],
  ['Maximum location uncertainty (meters)',policy.maxAccuracyMeters],
  ['Location retention (days from punch)',policy.retentionDays],
 ])await editor.getByLabel(label,{exact:true}).fill(String(value))
}

const approval=editor=>editor.getByLabel('I approve this site’s punch location policy.')
const saveButton=editor=>editor.getByRole('button',{name:'Save geofence'})
const savedStatus=page=>page.getByRole('status').filter({hasText:'Saved.'}).waitFor()

async function configureGeofence(h,page,policy){
 await page.goto(h.origin+'/app/settings',{waitUntil:'networkidle'})
 const settings=page.locator('#site-geofences')
 const add=settings.locator('details').filter({has:page.getByText('Add a site geofence',{exact:true})})
 await add.getByText('Add a site geofence',{exact:true}).click()
 await add.getByLabel('Cafe',{exact:true}).selectOption({label:'Your cafe'})
 assert.equal(await add.getByLabel('Punch location',{exact:true}).inputValue(),'false')
 await fillGeofence(add,{...policy,latitude:0,longitude:0})
 await saveButton(add).click()
 assert.equal(await approval(add).evaluate(input=>input.validity.valueMissing),true)
 assert.deepEqual((await h.state()).geofences,[])
 await approval(add).check()
 await saveButton(add).click()
 await savedStatus(page)
 const defaultPolicy=(await h.state()).geofences[0]
 assert.deepEqual([defaultPolicy.site,defaultPolicy.enabled,defaultPolicy.latitude,defaultPolicy.longitude],['',false,0,0])

 const business=await h.cmd('organization.business.save',{name:'Beach Cafes'})
 await h.cmd('organization.location.save',{name:policy.site,site:policy.site,timezone:'America/Los_Angeles',businessId:business.id})
 const otherBusiness=await h.cmd('organization.business.save',{name:'Second Cafes'})
 await h.cmd('organization.location.save',{name:'Mission',site:'Mission',timezone:'America/Los_Angeles',businessId:otherBusiness.id})
 await page.goto(h.origin+'/app/settings',{waitUntil:'networkidle'})
 await add.getByText('Add a site geofence',{exact:true}).click()
 await add.getByLabel('Cafe',{exact:true}).selectOption(policy.site)
 await add.getByLabel('Punch location',{exact:true}).selectOption('true')
 await fillGeofence(add,policy)
 await approval(add).check()
 await saveButton(add).click()
 await savedStatus(page)
 const original=(await h.state()).geofences.find(r=>r.site===policy.site)

 await page.goto(h.origin+'/app/settings',{waitUntil:'networkidle'})
 const editor=settings.locator('details').filter({has:page.getByText('Ocean Beach · On · 200 m · 30 days',{exact:true})})
 await editor.getByText('Ocean Beach · On · 200 m · 30 days',{exact:true}).click()
 assert.equal(await editor.getByLabel('Latitude',{exact:true}).inputValue(),'37.76')
 assert.equal(await editor.getByLabel('Longitude',{exact:true}).inputValue(),'-122.5')
 const changes=[
  ['Clock-in radius (meters)',200,120],
  ['Maximum location uncertainty (meters)',50,40],
  ['Location retention (days from punch)',30,21],
 ]
 for(const [label,previous,value] of changes){
  const field=editor.getByLabel(label,{exact:true})
  assert.equal(await field.inputValue(),String(previous))
  await field.fill(String(value))
 }
 assert.equal(await approval(editor).isChecked(),false)
 await approval(editor).check()
 await saveButton(editor).click()
 await savedStatus(page)
 await page.goto(h.origin+'/app/settings',{waitUntil:'networkidle'})
 const saved=settings.locator('details').filter({has:page.getByText('Ocean Beach · On · 120 m · 21 days',{exact:true})})
 await saved.getByText('Ocean Beach · On · 120 m · 21 days',{exact:true}).click()
 for(const [label,,value] of changes)assert.equal(await saved.getByLabel(label,{exact:true}).inputValue(),String(value))
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 const edited=(await h.state()).geofences.find(r=>r.site===policy.site)
 assert.deepEqual([edited.id,edited.revision,edited.radiusMeters,edited.maxAccuracyMeters,edited.retentionDays],[original.id,original.revision+1,120,40,21])
 const outsideManager=await h.person('Other','manager')
 await h.cmd('staff.save',{...pin(outsideManager),name:outsideManager.name,email:outsideManager.email,payrollId:outsideManager.payrollId,role:'manager',active:true,site:'Mission',hourlyRate:'20.00'})
 assert.deepEqual((await h.state(outsideManager.cookie)).geofences,[])
 assert.doesNotMatch((await h.send('/app/settings',undefined,outsideManager.cookie)).text,/id="site-geofences"/)
 const submit=async (cookie,revision,consent)=>{
  const response=await h.mf.dispatchFetch(h.origin+'/app/action?name=geofence.save&returnTo=/app/settings',{
   method:'POST',headers:{origin:h.origin,cookie,'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({...policy,revision,consent}),
  })
  return response.text()
 }
 assert.match(await submit(outsideManager.cookie,edited.revision,'on'),/Only the owner administers punch location evidence/)
 assert.match(await submit(h.owner,edited.revision,''),/Explicit employer location policy approval is required/)
 assert.match(await submit(h.owner,original.revision,'on'),/Revision changed/)
 assert.deepEqual((await h.state()).geofences.find(r=>r.site===policy.site),edited)
 return edited
}

async function enrollGeofenceDevice(page,site){
 await page.locator('#site-geofences').getByRole('link',{name:'enrolled clock device'}).click()
 const card=page.locator('#clock-networks')
 await card.getByText('Enrol this browser as a time clock',{exact:true}).click()
 const form=card.locator('form').filter({has:page.getByRole('button',{name:'Enrol this browser',exact:true})})
 await form.getByLabel('Cafe').selectOption(site)
 await form.getByLabel('Label (e.g. Back office PC)',{exact:true}).fill('Location phone')
 await form.getByLabel('Photo device type').selectOption('phone')
 const [response]=await Promise.all([page.waitForResponse(r=>r.url().includes('name=clockbrowser.enroll')),form.getByRole('button',{name:'Enrol this browser',exact:true}).click()])
 await savedStatus(page)
 const cookie=(await response.headerValue('set-cookie'))?.split(';')[0]
 assert.ok(cookie,'enrollment sets a clock-device cookie')
 return {status:response.status(),cookie}
}

async function locationCaptureBrowser(h,context,page,f,width){
 const as=async cookie=>{const [name,...value]=cookie.split('=');await context.addCookies([{name,value:value.join('='),url:h.origin}])}
 const shot=async name=>{assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(process.env.C37_SCREENS)await page.screenshot({path:join(process.env.C37_SCREENS,`${name}-${width}.png`)})}
 await context.addInitScript(()=>{
  window.locationCalls={once:0,watch:0}
  for(const [method,key]of [['getCurrentPosition','once'],['watchPosition','watch']]){
   const real=navigator.geolocation[method].bind(navigator.geolocation)
   navigator.geolocation[method]=(...args)=>{window.locationCalls[key]++;return real(...args)}
  }
 })
 await context.setGeolocation({latitude:37.76,longitude:-122.5,accuracy:5})
 await context.grantPermissions(['geolocation'],{origin:h.origin})
 await as(f.device.cookie);await as(f.alex.cookie)
 await page.goto(h.origin+'/app/time',{waitUntil:'networkidle'})
 assert.deepEqual(await page.evaluate(()=>window.locationCalls),{once:0,watch:0},'opening the clock never requests location')
 await page.getByRole('button',{name:'Clock in',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('[data-clock-status]').textContent.includes('Read and acknowledge the location notice'))
 assert.deepEqual(await page.evaluate(()=>window.locationCalls),{once:0,watch:0},'notice acknowledgment precedes any permission request')
 assert.equal((await h.state()).georeceipts.length,2,'unacknowledged notice sends no punch')
 await page.getByLabel("I have read this site's location notice").check()
 await page.getByLabel('I consent to location capture for this punch').check()
 await page.locator('[data-punch-location]').scrollIntoViewIfNeeded();await shot('location-consent')
 const capture=async name=>{
  await page.getByLabel("I have read this site's location notice").check()
  await page.getByLabel('I consent to location capture for this punch').check()
  const command=name==='Clock in'?'clock.in':'clock.out'
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/lanyard/command')&&r.request().postDataJSON()?.name===command),page.waitForEvent('load'),page.getByRole('button',{name,exact:true}).click()])
  assert.equal(response.status(),200);const request=response.request().postDataJSON()
  await page.waitForLoadState('networkidle')
  assert.deepEqual(await page.evaluate(()=>window.locationCalls),{once:0,watch:0},'reload never starts off-punch location collection')
  return request.input.location
 }
 const inside=await capture('Clock in');assert.deepEqual([inside.latitude,inside.longitude,inside.accuracyMeters,inside.consent],[37.76,-122.5,5,true])
 // Payable whole minutes require real elapsed time, as in the photo journey.
 await page.waitForTimeout(61000)
 // About 176 m from center, this punch is outside the edited 120 m radius.
 await context.setGeolocation({latitude:37.76,longitude:-122.502,accuracy:5})
 const outside=await capture('Clock out');assert.equal(outside.longitude,-122.502)
 let receipts=(await h.state()).georeceipts.filter(r=>r.staffId===f.alex.id&&![f.inside.locationReceiptId,f.outside.locationReceiptId].includes(r.id))
 assert.deepEqual(receipts.map(r=>r.status).sort(),['inside geofence','out-of-zone punch'].sort())
 const outReceipt=receipts.find(r=>r.status==='out-of-zone punch')
 assert.deepEqual([outReceipt.policyId,outReceipt.policyRevision,outReceipt.geofence.radiusMeters,outReceipt.geofence.maxAccuracyMeters,outReceipt.retentionDays],[f.rule.id,f.rule.revision,120,40,21])
 await as(h.owner);await page.goto(h.origin+'/app/time',{waitUntil:'networkidle'})
 const outsideReview=page.locator('#approve .punch-locations p').filter({hasText:`Location 37.76, ${outside.longitude} · accuracy 5 m`})
 await outsideReview.getByText('Clock out · out-of-zone punch',{exact:true}).waitFor()
 await as(f.alex.cookie);await page.goto(h.origin+'/app/time',{waitUntil:'networkidle'})
 await context.setGeolocation({latitude:37.76,longitude:-122.5,accuracy:45})
 assert.equal((await capture('Clock in')).accuracyMeters,45)
 await page.waitForTimeout(61000)
 await context.clearPermissions();const cdp=await context.newCDPSession(page),{targetInfo}=await cdp.send('Target.getTargetInfo')
 await cdp.send('Browser.setPermission',{permission:{name:'geolocation'},setting:'denied',origin:h.origin,browserContextId:targetInfo.browserContextId})
 const denied=await capture('Clock out');assert.deepEqual(denied,{noticeSeen:true,failure:'permission denied'})
 const time=(await h.state()).timesheets.find(t=>t.staffId===f.alex.id&&t.exceptions?.includes('location permission denied'))
 assert.ok(time);assert.ok(time.exceptions.includes('poor location accuracy'))
 const bulk=await h.cmd('time.approveMany',{items:[pin(time)]});assert.equal(bulk.approved.length,0);assert.match(bulk.skipped[0].reason,/location permission denied/)
 await as(h.owner);await page.goto(h.origin+'/app/time',{waitUntil:'networkidle'});await page.locator('#approve').getByText('location permission denied',{exact:false}).first().scrollIntoViewIfNeeded();await shot('location-permission-denied')
 await as(f.ben.cookie);await page.goto(h.origin+'/app/time',{waitUntil:'networkidle'});await page.getByLabel("I have read this site's location notice").check()
 const [declined]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/lanyard/command')&&r.request().postDataJSON()?.name==='clock.in'),page.waitForEvent('load'),page.getByRole('button',{name:'Clock in',exact:true}).click()])
 assert.equal(declined.status(),200);assert.deepEqual(declined.request().postDataJSON().input.location,{noticeSeen:true,failure:'consent declined'})
 await page.waitForLoadState('networkidle');assert.deepEqual(await page.evaluate(()=>window.locationCalls),{once:0,watch:0},'declining consent never requests a position')
 receipts=(await h.state()).georeceipts.filter(r=>![f.inside.locationReceiptId,f.outside.locationReceiptId].includes(r.id));assert.equal(receipts.length,5)
 assert.ok(receipts.filter(r=>!r.consent).every(r=>r.latitude===undefined&&r.longitude===undefined))
}
