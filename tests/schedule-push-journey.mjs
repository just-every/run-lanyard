import assert from 'node:assert/strict'
import {createDecipheriv,createECDH,createPublicKey,hkdfSync,randomBytes,verify} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {chromium,expect} from '@playwright/test'
import {harness} from './harness.mjs'

const now='2026-11-02T12:00:00.000Z'
const inbox='/app/schedule#schedule-inbox'
const pin=x=>({id:x.id,revision:x.revision})
const worker='/schedule-push-worker.js'
const pushAsset=async request=>{
 const path=new URL(request.url).pathname
 if(![worker,'/schedule-push.js'].includes(path))return new Response(null,{status:404})
 return new Response(await readFile('public'+path),{headers:{'content-type':'application/javascript'}})
}

function device(label){
 const ecdh=createECDH('prime256v1'),point=ecdh.generateKeys(),auth=randomBytes(16)
 return {ecdh,point,auth,input:{endpoint:'https://fcm.googleapis.com/fcm/send/'+label,p256dh:point.toString('base64url'),auth:auth.toString('base64url'),consent:'yes'}}
}

// Verify the provider sees VAPID and decrypt the RFC 8291 message as the browser.
async function receive(request,recipient){
 assert.equal(request.method,'POST')
 assert.equal(request.headers.get('content-encoding'),'aes128gcm')
 const authorization=request.headers.get('authorization')?.match(/^vapid t=([^,]+),\s*k=(.+)$/)
 assert.ok(authorization)
 const [,jwt,key]=authorization,[head,claims,signature]=jwt.split('.'),publicKey=Buffer.from(key,'base64url')
 assert.equal(JSON.parse(Buffer.from(claims,'base64url')).aud,new URL(request.url).origin)
 assert.ok(verify('sha256',Buffer.from(head+'.'+claims),{key:createPublicKey({format:'jwk',key:{
  kty:'EC',crv:'P-256',x:publicKey.subarray(1,33).toString('base64url'),y:publicKey.subarray(33).toString('base64url')
 }}),dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')))
 const bytes=Buffer.from(await request.arrayBuffer()),salt=bytes.subarray(0,16),offset=21+bytes[20]
 const sender=bytes.subarray(21,offset),secret=recipient.ecdh.computeSecret(sender)
 const info=Buffer.concat([Buffer.from('WebPush: info\0'),recipient.point,sender])
 const ikm=hkdfSync('sha256',secret,recipient.auth,info,32)
 const contentKey=hkdfSync('sha256',ikm,salt,'Content-Encoding: aes128gcm\0',16)
 const nonce=hkdfSync('sha256',ikm,salt,'Content-Encoding: nonce\0',12)
 const decipher=createDecipheriv('aes-128-gcm',contentKey,nonce)
 decipher.setAuthTag(bytes.subarray(-16))
 const clear=Buffer.concat([decipher.update(bytes.subarray(offset,-16)),decipher.final()])
 const delimiter=clear.lastIndexOf(2)
 assert.ok(delimiter>0)
 return JSON.parse(clear.subarray(0,delimiter))
}

export async function confirmationReminderPushJourney(){
 const devices=['eligible','opted-out','quiet','confirmed','delayed'].map(device)
 const byEndpoint=new Map(devices.map(d=>[d.input.endpoint,d]))
 const attempts=[],providerErrors=[]
 const published='2026-11-02T07:55:00Z',due='2026-11-02T08:00:00Z',start='2026-11-09T18:00:00Z',end='2026-11-09T22:00:00Z'
 const time=at=>({'x-test-now':String(Date.parse(at))})
 const h=await harness({now:published,auth:{INSTALLATION_KEY:randomBytes(32).toString('hex')},pushOutbound:async request=>{
  try{
   const recipient=byEndpoint.get(request.url)
   attempts.push({recipient,ttl:Number(request.headers.get('ttl')),message:await receive(request,recipient)})
   return new Response(null,{status:201})
  }catch(error){providerErrors.push(error);return new Response(null,{status:400})}
 }})
 try{
  await h.finishSetup()
  await h.cmd('settings.save',{timezone:'America/Los_Angeles'})
  await h.cmd('noticerule.save',{site:'',ackMinutes:5})
  const people=[]
  for(const [i,name] of ['Eligible','Optedout','Quiet','Confirmed','Delayed'].entries()){
   const person=await h.person(name)
   people.push(person)
   await h.cmd('schedule.push.subscribe',devices[i].input,person.cookie)
   await h.cmd('availability.save',{staffId:person.id,start,end})
  }
  const [eligible,optedOut,quiet,confirmed,delayed]=people
  const quietHours={quietStart:'22:00',quietEnd:'06:00'}
  await h.cmd('notice.quiet.save',quietHours,'',401)
  await h.cmd('notice.quiet.save',{...quietHours,staffId:eligible.id},quiet.cookie,400)
  await h.cmd('notice.quiet.save',{...quietHours,quietEnd:''},quiet.cookie,400)
  const settingsPage=await h.mf.dispatchFetch(h.origin+'/app/action?name=notice.quiet.save&returnTo=%2Fapp%2Fschedule',{
   method:'POST',headers:{origin:h.origin,cookie:quiet.cookie,...time(published),'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams(quietHours),
  })
  assert.equal(settingsPage.status,200)
  const settingsHtml=await settingsPage.text()
  assert.match(settingsHtml,/Quiet hours for confirmation reminders/)
  assert.match(settingsHtml,/name="quietStart" type="time" value="22:00"/)
  assert.match(settingsHtml,/name="quietEnd" type="time" value="06:00"/)
  await h.cmd('notice.quiet.save',{quietStart:'00:30',quietEnd:'06:00'},delayed.cookie)
  assert.deepEqual((await h.state(eligible.cookie)).noticepreferences,[])
  const shift={start,end,breakMinutes:0,label:'Private assignment label'}
  const draft=await h.cmd('roster.prepare',{week:'2026-11-09',shifts:people.map(p=>({...shift,staffId:p.id}))})
  const tick=async (at,lag=0)=>{
   const result=await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(at),cron:lag?`test-lag:${lag}`:'*/15 * * * *'})
   assert.equal(result.outcome,'ok')
  }
  const reminderLink='/app/schedule#reminder-inbox'
  const pushedReminders=()=>attempts.filter(x=>x.message.href===reminderLink)
  const reminders=async (person,at)=>{
   const response=await h.send('/api/lanyard/state',undefined,person.cookie,time(at))
   assert.equal(response.status,200)
   return response.value.notices.filter(n=>n.kind==='acknowledgment')
  }
  await tick(published)
  assert.equal(attempts.length,0,'a draft cannot dispatch')
  await h.cmd('roster.publish',pin(draft))
  await tick(published)
  assert.deepEqual(providerErrors,[])
  assert.equal(attempts.length,5,'publication pushes are distinct from timed reminders')
  await h.cmd('schedule.push.unsubscribe',{endpoint:devices[1].input.endpoint},optedOut.cookie)
  const confirmedShift=(await h.state(confirmed.cookie)).shifts[0]
  await h.cmd('shift.confirm',pin(confirmedShift),confirmed.cookie)
  await tick('2026-11-02T07:59:59Z')
  assert.deepEqual(pushedReminders(),[])
  assert.deepEqual(await reminders(eligible,'2026-11-02T07:59:59Z'),[])

  await tick(due,30*60*1000)
  assert.deepEqual(providerErrors,[])
  assert.equal(pushedReminders().length,1)
  const [delivery]=pushedReminders(),[reminder]=await reminders(eligible,due)
  assert.equal(delivery.recipient,devices[0])
  assert.equal(delivery.ttl,86400)
  assert.deepEqual(delivery.message,{id:reminder.id,title:'Confirm your current shift',body:'Open Lanyard to review and confirm your shift.',lang:'en',href:reminderLink})
  for(const person of [eligible,optedOut,quiet,delayed]){
   assert.equal((await reminders(person,due)).length,1)
   const page=await h.send('/app/schedule',undefined,person.cookie,time(due))
   assert.match(page.text,/<strong>Confirm your current shift<\/strong>/)
  }
  assert.deepEqual(await reminders(confirmed,due),[])
  const current=(await h.send('/api/lanyard/state',undefined,eligible.cookie,time(due))).value.shifts[0]
  assert.equal(current.confirmedAt,undefined,'a provider acceptance cannot confirm a shift')
  const inboxHtml=(await h.send('/app/schedule',undefined,eligible.cookie,time(due))).text
  const reminderHtml=inboxHtml.slice(inboxHtml.indexOf('id="reminder-inbox"'),inboxHtml.indexOf('</section>',inboxHtml.indexOf('id="reminder-inbox"')))
  assert.match(reminderHtml,/Browser push accepted by provider \(1\)/)
  assert.match(reminderHtml,/name=shift.confirm/)
  assert.ok(reminderHtml.includes(current.id),'the reminder offers confirmation for the assigned shift on another week')
  assert.equal((await h.state(optedOut.cookie)).schedulePushOutcomes[reminder.id],undefined)

  const stillQuiet='2026-11-02T08:30:00Z'
  await tick(stillQuiet)
  await h.restart()
  await tick('2026-11-02T07:59:59Z')
  await Promise.all([tick(stillQuiet),tick(stillQuiet)])
  assert.equal(pushedReminders().length,1,'overlapping ticks respect the live quiet window')
  const afterQuiet='2026-11-02T14:00:00Z'
  await tick(afterQuiet)
  assert.equal((await reminders(quiet,afterQuiet)).length,1,'quiet hours leave a durable in-app reminder')
  const submitted=await h.mf.dispatchFetch(h.origin+'/app/action?name=shift.confirm&returnTo=%2Fapp%2Fschedule',{
   method:'POST',headers:{origin:h.origin,cookie:eligible.cookie,...time(afterQuiet),'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams(pin(current)),
  })
  assert.equal(submitted.status,200)
  await tick(afterQuiet)
  assert.deepEqual(await reminders(eligible,afterQuiet),[])
  assert.deepEqual(providerErrors,[])
  assert.deepEqual(pushedReminders().map(x=>x.recipient),[devices[0],devices[4]],
   'a reminder due in quiet hours stays in the app; a late tick may deliver an otherwise eligible reminder after quiet hours')
 }finally{await h.close()}
}

export async function schedulePushJourney(){
 const phone=device('phone'),laptop=device('laptop'),spanish=device('spanish'),optedOut=device('opted-out'),expired=device('expired')
 const devices=new Map([phone,laptop,spanish,optedOut,expired].map(d=>[d.input.endpoint,d]))
 const attempts=[],providerErrors=[]
 const h=await harness({now,auth:{INSTALLATION_KEY:randomBytes(32).toString('hex')},assets:pushAsset,pushOutbound:async request=>{
  try{attempts.push({device:devices.get(request.url),message:await receive(request,devices.get(request.url))})}
  catch(error){providerErrors.push(error);return new Response(null,{status:400})}
  return new Response(null,{status:request.url===expired.input.endpoint?410:201})
 }})
 let browser
 try{
  await h.finishSetup()
  await h.cmd('settings.save',{timezone:'UTC'})
  const alex=await h.person('Pushalex'),ben=await h.person('Pushben'),cy=await h.person('Pushcy')
  const otherManager=await h.person('Othermanager','manager')
  await h.cmd('staff.save',{...pin(otherManager),name:otherManager.name,email:otherManager.email,
   payrollId:otherManager.payrollId,role:'manager',active:true,site:'Other cafe'})
  await h.cmd('clocklanguage.save',{language:'es'},ben.cookie)
  const subscribe=(d,person)=>h.cmd('schedule.push.subscribe',d.input,person.cookie)
  const status=(d,person)=>h.cmd('schedule.push.status',{endpoint:d.input.endpoint},person.cookie)
  await h.cmd('schedule.push.prepare',{},'',401)
  await h.cmd('schedule.push.prepare',{},h.owner,403)
  await h.cmd('schedule.push.subscribe',{...phone.input,staffId:ben.id},alex.cookie,400)
  await h.cmd('schedule.push.subscribe',{...phone.input,endpoint:'https://example.invalid/push'},alex.cookie,400)
  await h.cmd('schedule.push.subscribe',{...phone.input,consent:'no'},alex.cookie,400)
  const crossSite=await h.send('/api/lanyard/command',{name:'schedule.push.subscribe',input:phone.input},alex.cookie,{origin:'https://example.invalid'})
  assert.equal(crossSite.status,403)

  // Chromium's standalone headless shell denies Notification.permission even
  // with a browser permission grant. Use full Chromium in headless mode.
  browser=await chromium.launch({headless:true,channel:'chromium',...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
  const context=await browser.newContext({extraHTTPHeaders:{'x-test-now':String(Date.parse(now))}})
  await context.grantPermissions(['notifications'],{origin:h.origin})
  const [name,...value]=alex.cookie.split('=')
  await context.addCookies([{name,value:value.join('='),url:h.origin}])
  // The browser's subscription service is the only browser edge replaced.
  await context.addInitScript(input=>{
   const subscription={endpoint:input.endpoint,toJSON:()=>({endpoint:input.endpoint,keys:{p256dh:input.p256dh,auth:input.auth}}),
    unsubscribe:async()=>{localStorage.removeItem('push-test-subscription');return true}}
   PushManager.prototype.getSubscription=async()=>localStorage.getItem('push-test-subscription')?subscription:null
   PushManager.prototype.subscribe=async options=>{
    if(!options.userVisibleOnly||options.applicationServerKey.length!==65)throw Error('Missing application server key')
    localStorage.setItem('push-test-subscription','yes')
    return subscription
   }
  },phone.input)
  const page=await context.newPage(),cdp=await context.newCDPSession(page)
  const registration=new Promise(resolve=>cdp.on('ServiceWorker.workerRegistrationUpdated',({registrations})=>{
   const active=registrations.find(r=>r.scopeURL===h.origin+'/'&&!r.isDeleted)
   if(active)resolve(active.registrationId)
  }))
  await cdp.send('ServiceWorker.enable')
  await page.goto(h.origin+inbox)
  assert.equal(await page.evaluate(()=>Notification.permission),'granted')
  await page.getByRole('button',{name:'Turn on browser notifications'}).click()
  await page.getByText('Browser notifications are on for this device.').waitFor()
  assert.deepEqual(await status(phone,alex),{active:true})
  assert.deepEqual(await status(phone,ben),{active:false})
  await h.cmd('schedule.push.subscribe',phone.input,ben.cookie,409)
  await h.cmd('schedule.push.unsubscribe',{endpoint:phone.input.endpoint},ben.cookie)
  assert.deepEqual(await status(phone,alex),{active:true})
  await subscribe(laptop,alex)
  await subscribe(spanish,ben)
  await subscribe(optedOut,cy)
  await h.cmd('schedule.push.unsubscribe',{endpoint:optedOut.input.endpoint},cy.cookie)
  await subscribe(expired,alex)

  for(const p of [alex,ben,cy])await h.cmd('availability.save',{staffId:p.id,start:'2026-11-02T00:00:00Z',end:'2026-11-09T00:00:00Z'})
  const shifts=[alex,ben,cy].map((p,i)=>({staffId:p.id,start:`2026-11-0${3+i}T09:00:00Z`,end:`2026-11-0${3+i}T11:00:00Z`,breakMinutes:0,label:'Private assignment label'}))
  const draft=await h.cmd('roster.prepare',{week:'2026-11-02',shifts})
  const tick=async()=>{
   const result=await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(now),cron:'*/15 * * * *'})
   assert.equal(result.outcome,'ok')
   assert.deepEqual(providerErrors,[])
  }
  await tick()
  assert.equal(attempts.length,0,'drafts never reach the provider')
  await h.cmd('roster.publish',pin(draft))
  // A repeated opt-in for the same browser must neither reset consent nor add another device.
  await subscribe(laptop,alex)
  const pending=(await h.state(alex.cookie)).schedulenotices[0]
  assert.deepEqual((await h.state(alex.cookie)).schedulePushOutcomes[pending.id],[{state:'queued',devices:3}])
  assert.equal((await h.state(ben.cookie)).schedulePushOutcomes[pending.id],undefined)
  assert.equal((await h.state(cy.cookie)).schedulePushOutcomes,undefined)
  await tick()
  await h.restart()
  await Promise.all([tick(),tick()])
  assert.equal(attempts.length,4)
  assert.deepEqual(new Set(attempts.map(a=>a.device)),new Set([phone,laptop,spanish,expired]))
  assert.deepEqual(await status(expired,alex),{active:false})
  for(const {device,message} of attempts){
   assert.equal(message.href,inbox)
   assert.equal(message.title,device===spanish?'Turno publicado':'Shift published')
   assert.equal(message.lang,device===spanish?'es':'en')
   assert.deepEqual(Object.keys(message).sort(),['body','href','id','lang','title'])
  }
  const delivered=await h.state(alex.cookie),notice=delivered.schedulenotices[0]
  const outcomes=[{state:'accepted',devices:2},{state:'failed',devices:1}]
  assert.deepEqual(delivered.schedulePushOutcomes[notice.id],outcomes)
  const spanishNotice=(await h.state(ben.cookie)).schedulenotices[0]
  const spanishInbox=(await h.send(inbox.split('#')[0],undefined,ben.cookie)).text
  assert.match(spanishInbox,/El proveedor aceptó la notificación del navegador \(1\)/)
  assert.equal(delivered.schedulePushOutcomes[spanishNotice.id],undefined)
  assert.equal(notice.actionable,true)
  assert.equal(notice.acknowledgedAt,null)
  const assigned=delivered.shifts.find(x=>x.staffId===alex.id&&x.status==='published')
  const historyPath=`/api/lanyard/shifts/${assigned.id}/history`
  const history=await h.send(historyPath,undefined,alex.cookie)
  assert.match(history.value.events[0].notice,/not acknowledged; browser push accepted by provider \(2\); browser push failed \(1\)/)
  assert.equal((await h.send(historyPath,undefined,ben.cookie)).status,404)
  const otherHistory=await h.send(historyPath,undefined,otherManager.cookie)
  assert.equal(otherHistory.value.events[0].notice,'In Lanyard: available; not acknowledged')
  const csv=await h.send('/api/lanyard/weeks/2026-11-02/changes.csv',undefined,h.owner)
  assert.match(csv.text,/,Pushalex,.*browser push accepted by provider \(2\); browser push failed \(1\)/)
  const phoneMessage=attempts.find(a=>a.device===phone).message
  assert.equal(phoneMessage.id,notice.id)
  const serviceWorker=context.serviceWorkers().find(w=>w.url()===h.origin+worker)
  assert.ok(serviceWorker)
  await cdp.send('ServiceWorker.deliverPushMessage',{origin:h.origin,registrationId:await registration,data:JSON.stringify(phoneMessage)})
  const notifications=await serviceWorker.evaluate(async()=>{
   for(let i=0;i<20;i++){
    const active=await self.registration.getNotifications()
    if(active.length)return active.map(n=>({title:n.title,lang:n.lang,tag:n.tag}))
    await new Promise(r=>setTimeout(r,50))
   }
   return []
  })
  assert.deepEqual(notifications,[{title:'Shift published',lang:'en',tag:'lanyard-schedule-'+notice.id}])

  // Exercise the real click handler with the browser window-opening edge intercepted.
  const clickDestination=await serviceWorker.evaluate(async()=>{
   const [notification]=await self.registration.getNotifications()
   const original=self.clients.openWindow
   let destination
   self.clients.openWindow=async url=>{destination=url;return null}
   try{
    const event=new NotificationEvent('notificationclick',{notification})
    let work
    event.waitUntil=promise=>{work=promise}
    self.dispatchEvent(event)
    await work
    return destination
   }finally{self.clients.openWindow=original}
  })
  assert.equal(clickDestination,h.origin+inbox)
  const inboxPage=await context.newPage()
  await inboxPage.goto(clickDestination)
  const scheduleInbox=inboxPage.locator('#schedule-inbox')
  await expect(scheduleInbox.getByText('Browser push accepted by provider (2)',{exact:true})).toBeVisible()
  await expect(scheduleInbox.getByText('Browser push failed (1)',{exact:true})).toBeVisible()
  await scheduleInbox.getByRole('button',{name:'Acknowledge notice',exact:true}).click()
  assert.ok((await h.state(alex.cookie)).schedulenotices[0].acknowledgedAt)
  await h.cmd('schedule.notice.acknowledge',pin(notice),ben.cookie,404)
  const alexShift=(await h.state()).shifts.find(x=>x.staffId===alex.id&&x.status==='published')
  await h.cmd('shift.change',{...pin(alexShift),start:'2026-11-03T10:00:00Z',end:'2026-11-03T12:00:00Z',reason:'Private change reason'},h.owner,200,{'x-test-immediate-push':'yes'})
  await expect.poll(()=>attempts.length).toBe(6)
  const benShift=(await h.state()).shifts.find(x=>x.staffId===ben.id&&x.status==='published')
  await h.cmd('shift.cancel',{...pin(benShift),reason:'Private cancellation reason'})
  await Promise.all([tick(),tick()])
  assert.deepEqual(attempts.slice(4).map(a=>a.message.title).sort(),['Shift changed','Shift changed','Turno cancelado'])
  assert.equal((await h.state(ben.cookie)).schedulenotices.find(n=>n.kind==='cancellation').acknowledgedAt,null)

  // Opt out a second device after a shift changes but before the next dispatch.
  const changed=(await h.state()).shifts.find(x=>x.staffId===alex.id&&x.status==='published')
  await h.cmd('shift.cancel',{...pin(changed),reason:'End of fixture'})
  await h.cmd('schedule.push.unsubscribe',{endpoint:laptop.input.endpoint},alex.cookie)
  await page.getByRole('button',{name:'Turn off browser notifications'}).click()
  await page.getByText('Browser notifications are off for this device.').waitFor()
  assert.deepEqual(await status(phone,alex),{active:false})
  await tick()
  assert.equal(attempts.length,7)
  assert.deepEqual((await h.state(alex.cookie)).schedulePushOutcomes[notice.id],outcomes)
 }finally{
  await browser?.close()
  await h.close()
 }
}
