import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {harness} from './harness.mjs'
import {browserAssets} from './policy-settings-journey.mjs'

const site='Pike Street Cafe',now='2026-10-27T12:00:00Z'
const issue='fairwork.estimate.issue',ack='fairwork.estimate.acknowledge'
const pin=({id,revision})=>({id,revision})
const coverage={site,preset:'Seattle',industry:'food-service',employees:500,locations:40,localEmployees:18,reason:'Reviewed cafe coverage'}
async function employee(h,name,role='staff',cafe=site){
 const p=await h.person(name,role)
 await h.cmd('staff.save',{...pin(p),name,email:p.email,payrollId:p.payrollId,role,active:true,site:cafe})
 return p
}

export async function estimateApi(){
 const h=await harness({now})
 try{
  const maya=await employee(h,'Maya'),lee=await employee(h,'Lee','manager')
  const coworker=await employee(h,'Alex')
  const other=await employee(h,'Robin','staff','Lake Cafe')
  const data={site,staffId:maya.id,policyRevision:1,effectiveDate:'2026-11-01',weeklyHours:25.5,workdays:'Monday through Thursday',onCall:'One Saturday per month'}
  await h.cmd(issue,data,h.owner,409)
  const small=await h.cmd('fairwork.save',{...coverage,employees:499})
  await h.cmd(issue,data,h.owner,409)
  const policy=await h.cmd('fairwork.save',{...coverage,revision:small.revision})
  await h.cmd(issue,data,h.owner,409)
  data.policyRevision=policy.revision
  await h.cmd(issue,{...data,staffId:other.id},h.owner,409)
  for(const invalid of [{effectiveDate:'2026-02-30'},{weeklyHours:''},{weeklyHours:169},{workdays:' '},{onCall:''}])await h.cmd(issue,{...data,...invalid},h.owner,400)
  for(const cookie of [maya.cookie,lee.cookie])await h.cmd(issue,data,cookie,403)
  const first=await h.cmd(issue,data)
  const owner=(await h.state()).actor,recipient=(await h.state(maya.cookie)).actor
  assert.equal(first.version,1)
  assert.equal(first.issuedAt,new Date(now).toISOString())
  assert.equal(first.issuedBy,owner.id)
  assert.equal(first.policyId,policy.id)
  assert.equal(first.policyRevision,policy.revision)
  const path='/api/lanyard/fairwork-estimates/'+first.id
  assert.equal((await h.send(path)).status,401)
  await h.cmd(issue,data,h.owner,409)
  const received=await h.cmd(ack,pin(first),maya.cookie)
  assert.deepEqual(received.acknowledgment,{by:recipient.id,at:first.issuedAt,version:1})
  const changes={...data,effectiveDate:'2026-12-01',weeklyHours:30,workdays:'Tuesday through Friday',onCall:'None'}
  await h.cmd(issue,{...changes,...pin(first)},h.owner,409)
  const second=await h.cmd(issue,{...changes,...pin(received)})
  assert.equal(second.id,first.id)
  assert.equal(second.version,2)
  assert.equal(second.acknowledgment,null)
  const {versions,...previous}=received
  assert.deepEqual(second.versions,[previous])
  const before=await h.state()
  await h.cmd(ack,pin(first),maya.cookie,409)
  await h.cmd(ack,pin(received),maya.cookie,409)
  for(const cookie of [coworker.cookie,lee.cookie,other.cookie]){
   const direct=await h.send(path,undefined,cookie)
   assert.equal(direct.status,404)
   assert.deepEqual(direct.value,{error:'Not found'})
   const state=await h.state(cookie)
   assert.deepEqual(state.fairworkestimates,[])
   assert.ok(!state.events.some(e=>e.entityId===first.id))
   await h.cmd(ack,pin(second),cookie,404)
  }
  assert.deepEqual(await h.state(),before)
  const accepted=await h.cmd(ack,pin(second),maya.cookie)
  assert.equal(accepted.acknowledgment.version,2)
  assert.equal(accepted.acknowledgment.by,recipient.id)
  await h.cmd(ack,pin(second),maya.cookie,409)
  await h.restart()
  for(const cookie of [h.owner,maya.cookie]){
   const read=await h.send(path,undefined,cookie)
   assert.equal(read.status,200)
   assert.deepEqual(read.value,accepted)
   assert.deepEqual((await h.state(cookie)).fairworkestimates,[accepted])
  }
  const agent=await h.cmd('agent.create',{label:'Schedule preparation'})
  const headers={authorization:'Bearer '+agent.token}
  const context=await h.send('/api/lanyard/agent/context',undefined,'',headers)
  assert.equal(context.status,200)
  assert.deepEqual(context.value.fairworkestimates,[])
  for(const [name,input] of [[issue,{...changes,...pin(accepted)}],[ack,pin(accepted)]]){
   assert.equal((await h.send('/api/lanyard/agent/command',{name,input},'',headers)).status,403)
  }
  const person=(await h.state()).staff.find(p=>p.id===maya.id)
  await h.cmd('staff.save',{...pin(person),name:person.name,email:person.email,payrollId:person.payrollId,role:'staff',active:false,site})
  assert.equal((await h.send(path,undefined,maya.cookie)).status,403)
  await h.cmd(ack,pin(accepted),maya.cookie,403)
 }finally{await h.close()}
}

export async function estimateBrowser(){
 const h=await harness({now})
 let browser
 try{
  const maya=await employee(h,'Maya')
  await h.cmd('fairwork.save',coverage)
  await h.finishSetup()
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox']})
  const pageFor=async(cookie,width)=>{
   const context=await browser.newContext({viewport:{width,height:900},extraHTTPHeaders:{'x-test-now':String(Date.parse(now))}})
   await browserAssets(context)
   const [name,...value]=cookie.split('=')
   await context.addCookies([{name,value:value.join('='),url:h.origin}])
   return context.newPage()
  }
  const owner=await pageFor(h.owner,1440),staff=await pageFor(maya.cookie,390)
  await owner.goto(h.origin+'/app/settings')
  const editor=owner.locator('#estimates')
  await editor.getByLabel('Employee',{exact:true}).selectOption(maya.id)
  await editor.getByRole('button',{name:'Open estimate'}).click()
  await editor.getByLabel('Effective date').fill('2026-11-01')
  await editor.getByLabel('Typical weekly hours').fill('25.5')
  await editor.getByLabel('Typical workdays').fill('Monday through Thursday')
  await editor.getByLabel('On-call expectations').fill('One Saturday per month')
  await editor.getByRole('button',{name:'Issue estimate',exact:true}).click()
  await editor.getByRole('heading',{name:site+' · Version 1'}).waitFor()
  await staff.goto(h.origin+'/app/schedule')
  const mine=staff.locator('#my-estimates')
  for(const fact of ['2026-11-01','25.5','Monday through Thursday','One Saturday per month'])assert.ok((await mine.innerText()).includes(fact))
  await editor.getByLabel('Typical weekly hours').fill('30')
  await editor.getByLabel('On-call expectations').fill('No on-call shifts')
  await editor.getByRole('button',{name:'Issue revised estimate'}).click()
  await editor.getByRole('heading',{name:site+' · Version 2'}).waitFor()
  await mine.getByRole('button',{name:'Acknowledge this estimate'}).click()
  assert.match(await staff.getByRole('alert').innerText(),/Revision changed/)
  await staff.goto(h.origin+'/app/schedule')
  assert.match(await mine.innerText(),/No on-call shifts/)
  await mine.getByRole('button',{name:'Acknowledge this estimate'}).click()
  await mine.getByRole('button',{name:'Acknowledge this estimate'}).waitFor({state:'detached'})
  assert.equal(await staff.getByRole('alert').count(),0)
  await owner.goto(h.origin+'/app/settings?'+new URLSearchParams({site,estimateStaff:maya.id}))
  assert.ok(await editor.locator('article').first().locator('dd').last().locator('time').count())
  const current=(await h.state()).fairworkestimates[0]
  assert.equal(current.acknowledgment.version,2)
  assert.equal(current.versions[0].acknowledgment,null)
 }finally{await browser?.close();await h.close()}
}
