import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {createServer} from 'node:http'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from '@playwright/test'
import {harness} from './harness.mjs'
import {iconTooltips} from './browser-controls.mjs'

const path='/api/lanyard/partner/v1',pin=r=>({id:r.id,revision:r.revision})
async function fixture(h){
 await h.cmd('settings.save',{timezone:'UTC'})
 const alex=await h.person('synthetic-lanyard-1'),foreign=await h.person('synthetic-lanyard-2'),manager=await h.person('synthetic-lanyard-3','manager')
 for(const p of [alex,foreign,manager])await h.cmd('staff.save',{...pin(p),name:p.name,email:p.email,payrollId:p.payrollId,role:p.role,active:true,site:p===foreign?'West':'East',hourlyRate:'23.47',position:'Service'})
 for(const p of [alex,foreign])await h.cmd('availability.save',{staffId:p.id,start:'2026-10-01T00:00:00Z',end:'2026-11-01T00:00:00Z'})
 const shift=(p=alex,site=p===foreign?'West':'East')=>({staffId:p.id,site,start:'2026-10-12T08:00:00Z',end:'2026-10-12T16:00:00Z',breakMinutes:30,label:'Service'})
 const create=async(site='East')=>h.cmd('partner.create',{label:'synthetic-lanyard-4',site,requestId:crypto.randomUUID()})
 const context=async(key,status=200)=>{const r=await h.send(path+'/context',undefined,'',{authorization:`Bearer ${key.token}`});assert.equal(r.status,status,r.text);return r.value}
 const post=async(key,body,identity=crypto.randomUUID(),status=200,version='v1')=>{
  const response=await h.mf.dispatchFetch(h.origin+`/api/lanyard/partner/${version}/roster-drafts`,{method:'POST',headers:{authorization:`Bearer ${key.token}`,'content-type':'application/json','idempotency-key':identity},body:typeof body==='string'?body:JSON.stringify(body)})
  const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value
 }
 const body=async(key,shifts=[shift()],week='2026-10-12')=>({contextVersion:(await context(key)).contextVersion,week,shifts})
 return {alex,foreign,manager,shift,create,context,post,body}
}

export async function partnerApiJourney(){
 const h=await harness()
 try{
  const f=await fixture(h),{alex,foreign,manager,create,context,post,body,shift}=f,key=await create(),legacy=await h.cmd('agent.create',{label:'synthetic-lanyard-5'})
  const ctx=await context(key),serialized=JSON.stringify(ctx)
  assert.deepEqual(ctx.staff.map(p=>p.id).sort(),[alex.id,manager.id].sort());assert.equal(ctx.site,'East');assert.equal(ctx.apiVersion,'v1')
  for(const value of [alex.email,alex.payrollId,foreign.id,foreign.email,'2347','hourlyRate','rateBasis','payroll','contacts'])assert.ok(!serialized.includes(value),value)
  assert.equal((await h.send(path+'/context',undefined,h.owner)).status,401)
  await context(legacy,401)
  for(const cookie of [alex.cookie,manager.cookie])await h.cmd('partner.create',{label:'synthetic-lanyard-6',site:'East',requestId:crypto.randomUUID()},cookie,403)
  await h.cmd('partner.create',{label:'synthetic-lanyard-6',site:'West',scope:'payroll.prepare',requestId:crypto.randomUUID()},h.owner,400)
  const protectedBefore=await h.state(),claimsBefore=(await h.db.prepare('SELECT * FROM l_payroll_claims').all()).results
  const persisted=async()=>h.db.batch(['l_meta','l_staff','l_records','l_payroll_claims','l_events','l_commands','l_partner_keys'].map(table=>h.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`))).then(results=>results.map(r=>r.results))
  const refused=async(fn)=>{const before=await persisted();await fn();assert.deepEqual(await persisted(),before,'refused partner request changes nothing')}
  await refused(()=>post(key,{contextVersion:ctx.contextVersion,week:'2026-10-12',shifts:[shift(foreign)]},crypto.randomUUID(),403))
  await refused(()=>post(key,{contextVersion:ctx.contextVersion,week:'2026-10-12',shifts:[shift(alex,'West')]},crypto.randomUUID(),403))
  await refused(()=>post(key,{contextVersion:ctx.contextVersion,week:'2026-10-12',shifts:[shift()]},crypto.randomUUID(),404,'v2'))
  for(const route of ['/api/lanyard/agent/context','/api/lanyard/agent/fairness/compare?site=East&week=2026-10-12','/api/lanyard/state'])assert.equal((await h.send(route,undefined,'',{authorization:`Bearer ${key.token}`})).status,401)
  for(const name of ['roster.prepare','time.prepare','payroll.prepare','roster.publish'])assert.equal((await h.send('/api/lanyard/agent/command',{name,input:{}},'',{authorization:`Bearer ${key.token}`})).status,401)
  const request=await body(key),identity=crypto.randomUUID(),results=await Promise.all([post(key,request,identity),post(key,request,identity)])
  assert.deepEqual(results[0],results[1]);const draft=results[0].result
  assert.equal(draft.status,'draft');assert.equal(draft.approvalRequired,'roster.publish');assert.deepEqual(draft.conflicts,[])
  const privateFields=new Set(['rateBasis','costCents','policyWarnings'])
  const privateValues=new Set([alex.email,alex.payrollId,2347,'2347'])
  JSON.stringify(draft,(field,value)=>{
   assert.ok(!privateFields.has(field),'partner draft omits payroll and policy fields')
   assert.ok(!privateValues.has(value),'partner draft omits private contact and pay values')
   return value
  })
  const prepared=await h.state();assert.equal(prepared.rosters.length,1);assert.equal(prepared.shifts.filter(s=>s.status==='draft').length,1)
  for(const kind of ['timesheets','batches'])assert.deepEqual(prepared[kind],protectedBefore[kind])
  assert.deepEqual((await h.db.prepare('SELECT * FROM l_payroll_claims').all()).results,claimsBefore)
  assert.deepEqual((await h.state(alex.cookie)).shifts,[],'preparation never publishes')
  await h.restart();await refused(async()=>assert.deepEqual(await post(key,request,identity),results[0]))
  await refused(()=>post(key,JSON.stringify(request)+' ',identity,409))
  await refused(()=>post(key,{...request,shifts:[{...shift(),end:'2026-10-12T17:00:00Z'}]},identity,409))
  await refused(()=>post(key,request,crypto.randomUUID(),409))
  const published=await h.cmd('roster.publish',pin(draft));assert.equal(published.status,'published')
  assert.deepEqual((await h.state(alex.cookie)).shifts.map(s=>[s.start,s.end,s.breakMinutes]),[['2026-10-12T08:00:00.000Z','2026-10-12T16:00:00.000Z',30]])
  await h.db.prepare('UPDATE l_staff SET erased_at=? WHERE id=?').bind('2026-10-12T17:00:00Z',alex.id).run()
  await refused(()=>post(key,request,identity,403));assert.ok(!(await context(key)).staff.some(p=>p.id===alex.id),'erasure fences context and saved responses')
  await h.db.prepare('UPDATE l_staff SET erased_at=NULL WHERE id=?').bind(alex.id).run()
  const otherKey=await create();await refused(()=>post(otherKey,request,identity,409))
  const replace=await h.cmd('roster.prepare',{week:'2026-10-12',shifts:[shift(),shift(foreign)]})
  await h.cmd('roster.publish',pin(replace))
  await refused(async()=>post(key,await body(key),crypto.randomUUID(),403))
  const foreignDraft=await h.cmd('roster.prepare',{week:'2026-10-19',shifts:[{...shift(foreign),start:'2026-10-19T08:00:00Z',end:'2026-10-19T16:00:00Z'}]})
  await refused(async()=>post(key,await body(key,[{...shift(),start:'2026-10-19T08:00:00Z',end:'2026-10-19T16:00:00Z'}],'2026-10-19'),crypto.randomUUID(),403))
  assert.equal((await h.state()).rosters.find(r=>r.id===foreignDraft.id).revision,foreignDraft.revision)
  for(const column of ['expires_at','scope','api_version','owner_version','site']){
   const original=await h.db.prepare(`SELECT ${column} AS value FROM l_partner_keys WHERE id=?`).bind(key.id).first(),values={expires_at:1,scope:'time.prepare',api_version:'v2',owner_version:-1,site:'West'}
   await h.db.prepare(`UPDATE l_partner_keys SET ${column}=? WHERE id=?`).bind(values[column],key.id).run()
   await refused(()=>post(key,request,identity,column==='site'?403:401))
   await h.db.prepare(`UPDATE l_partner_keys SET ${column}=? WHERE id=?`).bind(original.value,key.id).run()
  }
  const currentPerson=(await h.state()).staff.find(p=>p.id===alex.id)
  await h.cmd('staff.save',{...pin(currentPerson),name:currentPerson.name,email:currentPerson.email,payrollId:currentPerson.payrollId,role:'staff',active:false,site:'East'})
  await refused(()=>post(key,request,identity,403))
  await h.cmd('staff.save',{...pin({...currentPerson,revision:currentPerson.revision+1}),name:currentPerson.name,email:currentPerson.email,payrollId:currentPerson.payrollId,role:'staff',active:true,site:'East'})
  const rotateRequest=crypto.randomUUID(),rotated=await h.cmd('partner.rotate',{id:key.id,requestId:rotateRequest})
  assert.ok(rotated.token&&rotated.token!==key.token);assert.equal(rotated.site,key.site)
  assert.equal((await h.cmd('partner.rotate',{id:key.id,requestId:rotateRequest})).token,undefined,'refresh cannot recover a token')
  await context(key,401);await refused(()=>post(key,request,identity,401));await context(rotated)
  const rows=(await h.db.prepare('SELECT * FROM l_partner_keys').all()).results
  for(const row of rows)for(const token of [key.token,rotated.token])assert.ok(!JSON.stringify(row).includes(token),'clear credential never persisted')
  await h.cmd('partner.revoke',{id:rotated.id});await context(rotated,401)
  
  const ownerKey=await create(),ownerRequest=await body(ownerKey,[{...shift(),start:'2026-10-26T08:00:00Z',end:'2026-10-26T16:00:00Z'}],'2026-10-26'),ownerIdentity=crypto.randomUUID()
  await post(ownerKey,ownerRequest,ownerIdentity);
  await h.db.prepare('UPDATE oa_operators SET version=version+1 WHERE id=(SELECT owner_id FROM l_partner_keys WHERE id=?)').bind(ownerKey.id).run()
  await context(ownerKey,401);await refused(()=>post(ownerKey,ownerRequest,ownerIdentity,401))
 }finally{await h.close()}
}

export async function partnerWebhookJourney(){
 const attempts=[]
 let signingSecret
 const receiver=createServer(async (request,response)=>{
  const chunks=[]
  for await(const chunk of request)chunks.push(chunk)
  const body=Buffer.concat(chunks),timestamp=request.headers['x-lanyard-timestamp']
  const expected=createHmac('sha256',signingSecret).update(timestamp+'.').update(body).digest('hex')
  const verified=request.headers['x-lanyard-signature']===`v1=${expected}`
  attempts.push({method:request.method,path:request.url,eventId:request.headers['x-lanyard-event-id'],timestamp,body,verified})
  if(!verified){response.writeHead(400).end();return}
  if(attempts.length===3)response.setHeader('location','/must-not-follow')
  response.writeHead(request.url==='/unavailable'?503:[503,204,307][attempts.length-1]??204).end()
 })
 await new Promise((resolve,reject)=>receiver.once('error',reject).listen(0,'127.0.0.1',resolve))
 const receiverOrigin=`http://127.0.0.1:${receiver.address().port}`
 let h
 try{
  h=await harness({webhookReceiver:receiverOrigin})
  const {alex,foreign,manager,shift,create}=await fixture(h)
  const input={label:'Schedule receiver',site:'East',url:`${receiverOrigin}/publication`,requestId:crypto.randomUUID()}
  for(const cookie of [alex.cookie,manager.cookie])await h.cmd('partner.webhook.create',input,cookie,403)
  await h.cmd('partner.webhook.create',input,h.owner,403,{origin:'https://example.com'})
  await h.cmd('partner.webhook.create',input,'',401)
  const partner=await create()
  await h.cmd('partner.webhook.create',input,'',401,{authorization:`Bearer ${partner.token}`})
  for(const url of ['http://example.com','https://example.com','https://127.0.0.1','https://[::1]','https://host.local','https://user@example.com','https://example.com/#fragment','http://127.0.0.1',h.origin]){
   await h.cmd('partner.webhook.create',{...input,url},h.owner,400)
  }
  await h.cmd('partner.webhook.create',{...input,site:'Unknown cafe'},h.owner,400)
  const subscription=await h.cmd('partner.webhook.create',input)
  assert.ok(subscription.webhookSecret)
  signingSecret=subscription.webhookSecret
  assert.deepEqual(await h.cmd('partner.webhook.create',input),{id:subscription.id})
  await h.cmd('partner.webhook.create',{...input,site:'West'},h.owner,409)
  assert.deepEqual((await h.state(manager.cookie)).partnerWebhooks,{subscriptions:[],deliveries:[]})
  assert.ok(!(await h.send('/api/lanyard/state',undefined,h.owner)).text.includes(subscription.webhookSecret))
  await h.finishSetup()

  const base=Date.now()+60_000
  const tick=async minutes=>{
   const result=await (await h.mf.getWorker()).scheduled({scheduledTime:new Date(base+minutes*60_000),cron:'*/15 * * * *'})
   assert.equal(result.outcome,'ok')
  }
  const deliveries=async()=>(await h.state()).partnerWebhooks.deliveries
  const prepare=async(week,people)=>h.cmd('roster.prepare',{week,shifts:people.map(p=>({...shift(p),start:`${week}T08:00:00Z`,end:`${week}T16:00:00Z`}))})
  const draft=await prepare('2026-10-12',[alex,foreign])
  await h.cmd('roster.publish',{id:draft.id,revision:draft.revision+1},h.owner,409)
  await tick(0)
  assert.deepEqual(await deliveries(),[],'preparation and a refused publication queue nothing')
  assert.equal(attempts.length,0)
  const published=await h.cmd('roster.publish',pin(draft))
  const [queued]=await deliveries()
  assert.equal(queued.status,'pending');assert.equal(queued.attempts,0)
  await tick(1)
  const [failed]=await deliveries()
  assert.equal(failed.status,'retrying');assert.equal(failed.attempts,1);assert.equal(failed.last_http_status,503)
  assert.equal(failed.event_id,queued.event_id)
  assert.equal(failed.next_attempt_at,base+2*60_000)
  const settings=await h.send('/app/settings',undefined,h.owner)
  assert.equal(settings.status,200);assert.match(settings.text,/Retry scheduled/);assert.match(settings.text,/HTTP 503/)
  assert.ok(settings.text.includes(queued.event_id))
  assert.ok(!settings.text.includes(subscription.webhookSecret))

  await h.restart()
  await tick(1.5)
  assert.equal(attempts.length,1,'retry waits until due, even after restart')
  await Promise.all([tick(2),tick(2)])
  assert.equal(attempts.length,2,'overlapping ticks claim a retry once')
  for(const attempt of attempts){
   assert.equal(attempt.method,'POST');assert.equal(attempt.path,'/publication')
   assert.equal(attempt.eventId,queued.event_id)
   assert.match(attempt.timestamp,/^\d+$/)
   assert.ok(attempt.verified,'receiver verified the signature over the exact bytes')
  }
  assert.deepEqual(attempts[0].body,attempts[1].body)
  assert.deepEqual(JSON.parse(attempts[1].body),{id:queued.event_id,type:'schedule.published',version:1,site:'East',week:draft.week,
   publicationId:published.id,revision:published.revision,publishedAt:published.publishedAt})
  const [delivered]=await deliveries()
  assert.equal(delivered.status,'delivered');assert.equal(delivered.attempts,2);assert.equal(delivered.last_http_status,204)

  await h.cmd('roster.publish',pin(await prepare('2026-10-19',[foreign])))
  await tick(3)
  assert.equal(attempts.length,2,'another cafe never reaches this receiver')
  assert.equal((await deliveries()).length,1,'another cafe never enters this outbox')

  const replacement=await h.cmd('roster.publish',pin(await prepare(draft.week,[foreign])))
  await tick(4)
  assert.equal(attempts.length,3,'a receiver redirect is never followed')
  const redirect=(await deliveries()).find(d=>d.event_id!==queued.event_id)
  assert.deepEqual(JSON.parse(attempts[2].body),{id:redirect.event_id,type:'schedule.published',version:1,site:'East',week:draft.week,
   publicationId:replacement.id,revision:replacement.revision,publishedAt:replacement.publishedAt},'removing the last East shift still changes East’s publication')
  assert.equal(redirect.status,'retrying');assert.equal(redirect.last_http_status,307)
  await h.cmd('partner.webhook.revoke',{id:subscription.id},manager.cookie,403)
  await h.cmd('partner.webhook.revoke',{id:subscription.id})
  assert.equal((await deliveries()).find(d=>d.event_id===redirect.event_id).status,'cancelled')
  await h.cmd('roster.publish',pin(await prepare('2026-10-26',[alex])))
  await h.restart()
  await tick(6)
  assert.equal(attempts.length,3,'revocation blocks queued retries and future publications')
  assert.equal((await deliveries()).length,2)

  const second=await h.cmd('partner.webhook.create',{...input,url:`${receiverOrigin}/unavailable`,requestId:crypto.randomUUID()})
  signingSecret=second.webhookSecret
  await h.cmd('roster.publish',pin(await prepare('2026-10-26',[alex])))
  for(const minutes of [7,8,13,28,88,149])await tick(minutes)
  const exhausted=(await deliveries()).find(d=>d.subscription_id===second.id)
  assert.equal(exhausted.status,'failed');assert.equal(exhausted.attempts,5);assert.equal(exhausted.next_attempt_at,null)
  assert.deepEqual(attempts.slice(3).map(a=>[a.eventId,a.verified]),Array.from({length:5},()=>[exhausted.event_id,true]))
 }finally{
  try{await h?.close()}finally{await new Promise(resolve=>receiver.close(resolve))}
 }
}

export async function partnerBrowser(width=1440){
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
 try{
  const h=await harness(),context=await browser.newContext({viewport:{width,height:1000}})
  try{
   await fixture(h)
   await h.mf.dispatchFetch(h.origin+'/setup',{method:'POST',headers:{origin:h.origin,cookie:h.owner,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes',redirect:'manual'})
   await context.route('**/*',async route=>{const p=new URL(route.request().url()).pathname;if(p.startsWith('/fonts/')||p.startsWith('/brand/')||/\.(css|js)$/.test(p))try{return await route.fulfill({body:await readFile(join(process.cwd(),'public',p.slice(1))),contentType:p.endsWith('.css')?'text/css':p.endsWith('.js')?'application/javascript':p.endsWith('.svg')?'image/svg+xml':'font/woff2'})}catch{}await route.continue()})
   const [name,...value]=h.owner.split('=');await context.addCookies([{name,value:value.join('='),url:h.origin}])
   const page=await context.newPage();page.setDefaultTimeout(15000)
   await page.goto(h.origin+'/app/settings',{waitUntil:'networkidle'})
   const card=page.locator('#partner-access')
   await card.getByLabel('Partner credential label').fill('synthetic-lanyard-7');await card.getByLabel('Cafe',{exact:true}).selectOption('East')
   await card.getByRole('button',{name:'Create partner credential',exact:true}).click();await page.waitForLoadState('networkidle')
   const token=await page.locator('.credential').innerText()
   const raw=await h.send(path+'/context',undefined,'',{authorization:`Bearer ${token}`});assert.equal(raw.status,200,raw.text);assert.equal(raw.value.site,'East')
   await page.reload({waitUntil:'networkidle'});assert.equal(await page.locator('.credential').count(),0,'clear credential vanishes on reload')
   const row=card.locator('tbody tr').filter({hasText:'synthetic-lanyard-7'});await row.getByRole('button',{name:'Rotate credential',exact:true}).click();await page.waitForLoadState('networkidle')
   const rotated=await page.locator('.credential').innerText();assert.notEqual(rotated,token)
   assert.equal((await h.send(path+'/context',undefined,'',{authorization:`Bearer ${token}`})).status,401)
   assert.equal((await h.send(path+'/context',undefined,'',{authorization:`Bearer ${rotated}`})).status,200)
   await page.goto(h.origin+'/app/settings',{waitUntil:'networkidle'})
   await card.locator('tbody tr').filter({hasText:'Active'}).getByRole('button',{name:'Revoke credential',exact:true}).click();await page.waitForLoadState('networkidle')
   assert.equal((await h.send(path+'/context',undefined,'',{authorization:`Bearer ${rotated}`})).status,401)
   assert.equal(await card.locator('tbody tr').filter({hasText:'Revoked'}).count(),2)
   const webhooks=card.locator('#schedule-webhooks')
   await webhooks.getByLabel('Webhook label').fill('Browser receiver')
   await webhooks.getByLabel('Webhook cafe').selectOption('East')
   await webhooks.getByLabel('Receiver URL').fill('http://127.0.0.1:9999/receive')
   await webhooks.getByRole('button',{name:'Subscribe webhook'}).click();await page.waitForLoadState('networkidle')
   assert.equal(await webhooks.locator('.credential').count(),1)
   await page.goto(h.origin+'/app/settings',{waitUntil:'networkidle'})
   assert.equal(await webhooks.locator('.credential').count(),0,'clear signing secret is shown once')
   await webhooks.getByRole('button',{name:'Revoke webhook'}).click();await page.waitForLoadState('networkidle')
   assert.match(await webhooks.locator('summary').innerText(),/Browser receiver · East · Revoked/)
   await card.scrollIntoViewIfNeeded();await iconTooltips(page)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   assert.ok(await card.locator('label,button,p,td').evaluateAll(nodes=>nodes.every(n=>parseFloat(getComputedStyle(n).fontSize)>=13)))
   if(process.env.PARTNER_SCREENS){await mkdir(process.env.PARTNER_SCREENS,{recursive:true});await page.screenshot({path:join(process.env.PARTNER_SCREENS,`partner-settings-${width}.png`),fullPage:false})}
  }finally{await context.close();await h.close()}
 }finally{await browser.close()}
}
