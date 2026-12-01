import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {harness} from './harness.mjs'

const pin = ({id, revision}) => ({id, revision})

export async function payrollPasskeyJourney() {
 const h = await harness({hostname:'localhost',assets:'public'})
 let browser
 try {
  browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
   args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
  await h.finishSetup()
  const site = 'Harbor'
  const worker = await h.person('synthetic-lanyard-1')
  const admin = await h.person('synthetic-lanyard-2')
  const manager = await h.person('synthetic-lanyard-3','manager')
  const foreignWorker = await h.person('synthetic-lanyard-4')
  const foreignSite = 'Uptown'
  for (const cafe of [site, foreignSite]) {
   const business = await h.cmd('organization.business.save',{name:cafe+' group'})
   await h.cmd('organization.location.save',{name:cafe,site:cafe,timezone:'America/Los_Angeles',businessId:business.id})
  }
  const staffInput = (person,cafe=site) => ({name:person.name,email:person.email,payrollId:person.payrollId,role:person.role,site:cafe})
  const assignSite = (person,cafe) => h.cmd('staff.save',{...pin(person),...staffInput(person,cafe),active:true})
  await assignSite(worker)
  const currentAdmin = await assignSite(admin)
  await assignSite(manager)
  await assignSite(foreignWorker,foreignSite)
  const level = await h.cmd('access.level.save',{name:'Payroll administrator',site,permissions:['payroll.export','wages.view']})
  await h.cmd('access.grant',{levelId:level.id,staffId:admin.id,site})
  assert.equal((await h.state()).settings.payrollPasskeyRequired,false)
  await h.cmd('settings.payrollPasskey',{required:true},manager.cookie,403)

  const context = await browser.newContext()
  const signIn = async cookie => {
   const [name,value] = cookie.split('=')
   await context.clearCookies()
   await context.addCookies([{name,value,url:h.origin}])
  }
  const page = await context.newPage()
  await signIn(h.owner)
  await page.goto(h.origin+'/app/settings')
  await page.getByLabel('Payroll export verification').selectOption('true')
  await page.getByRole('button',{name:'Save payroll verification'}).click()
  assert.equal((await h.state()).settings.payrollPasskeyRequired,true)
  await h.cmd('payroll.passkey.register-options',{},worker.cookie,403)

  async function draft(day, person=worker, cafe=site, cookie=admin.cookie) {
   const date = `2026-10-${day}`
   const sheet = await h.cmd('time.prepare',{staffId:person.id,start:date+'T14:00:00Z',end:date+'T18:00:00Z',breakMinutes:0,reason:'Recorded missed clock',site:cafe})
   const approved = await h.cmd('time.approve',pin(sheet))
   return h.cmd('payroll.prepare',{ids:[approved.id]},cookie)
  }
  const first = await draft(12), second = await draft(13), next = await draft(14)
  const foreign = await draft(12,foreignWorker,foreignSite,h.owner)
  const native = await draft(15,worker,site,manager.cookie)
  for (const cookie of [manager.cookie,admin.cookie]) {
   await h.cmd('payroll.prepare',{ids:[foreign.lines[0].timeId]},cookie,403)
   await h.cmd('payroll.passkey.export-options',pin(foreign),cookie,403)
   await h.cmd('payroll.export',pin(foreign),cookie,403)
   assert.ok(!(await h.state(cookie)).batches.some(batch=>batch.id===foreign.id))
   assert.ok(!(await h.send('/api/lanyard/access',undefined,cookie)).value.batches.some(batch=>batch.id===foreign.id))
  }
  const formExport = (batch, passkey) => context.request.post(h.origin+'/app/action?name=payroll.export&returnTo=%2Fapp%2Faccess',{
   headers:{origin:h.origin},form:{...pin(batch),...(passkey?{passkey:JSON.stringify(passkey)}:{})},
  })
  await signIn(admin.cookie)
  await page.goto(h.origin+'/app/access')
  const before = await h.state()
  const refused = await formExport(first)
  assert.equal(refused.status(),403)
  assert.match(await refused.text(),/Verify this payroll batch with your registered passkey/)
  await h.cmd('payroll.export',pin(first),admin.cookie,403)
  await h.cmd('payroll.export',pin(first),manager.cookie,403)
  assert.deepEqual((await h.state()).batches,before.batches)

  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',
   hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
  await page.getByRole('button',{name:'Register payroll passkey'}).click()
  const registered = page.getByText('Passkey registered.',{exact:false})
  const passkeyError = page.locator('[data-payroll-enroll] + [data-passkey-status]').filter({hasText:/./})
  await registered.or(passkeyError).waitFor({timeout:10_000})
  assert.equal(await passkeyError.count(),0,await passkeyError.allTextContents())
  await h.cmd('payroll.passkey.register-options',{},admin.cookie,409)

  const assertion = async batch => {
   const options = await h.cmd('payroll.passkey.export-options',pin(batch),admin.cookie)
   return page.evaluate(async options => {
    const publicKey=PublicKeyCredential.parseRequestOptionsFromJSON(options)
    return (await navigator.credentials.get({publicKey})).toJSON()
   },options)
  }
  const proof = await assertion(first)
  const otherSession = await h.signIn(admin.email)
  await h.cmd('payroll.export',{...pin(first),passkey:proof},otherSession,403)
  await h.cmd('payroll.export',{...pin(first),revision:first.revision+1,passkey:proof},admin.cookie,409)
  await h.cmd('payroll.export',{...pin(second),passkey:proof},admin.cookie,403)
  assert.equal((await formExport(second,proof)).status(),403)
  assert.deepEqual((await h.state()).batches,before.batches)
  const exported = await h.cmd('payroll.export',{...pin(first),passkey:proof},admin.cookie)
  assert.equal(exported.id,first.id)
  const download = await h.send(`/api/lanyard/batches/${first.id}.csv`,undefined,admin.cookie)
  assert.equal(download.status,200)
  assert.equal(download.text,first.csvPreview)
  await h.cmd('payroll.export',{...pin(first),passkey:proof},admin.cookie,409)

  const review = page.locator('form[data-payroll-passkey]').filter({has:page.locator(`input[name="id"][value="${second.id}"]`)})
  await review.getByRole('checkbox').check()
  await review.getByRole('button',{name:'Verify passkey and export'}).click()
  await page.locator(`a[href="/api/lanyard/batches/${second.id}.csv"]`).waitFor({timeout:10_000})
  assert.deepEqual((await h.state()).batches.filter(b=>b.status==='exported').map(b=>b.id).sort(),[first.id,second.id].sort())

  const nextProof = await assertion(next)
  await h.cmd('staff.save',{...pin(currentAdmin),...staffInput(admin),active:false})
  await h.cmd('payroll.export',{...pin(next),passkey:nextProof},admin.cookie,403)
  assert.equal((await formExport(next,nextProof)).status(),403)
  const state = await h.state()
  assert.equal(state.batches.find(batch=>batch.id===next.id).status,'draft')
  assert.equal(state.events.filter(event=>event.action==='payroll.export').length,2)

  const foreignExport = await h.cmd('payroll.export',pin(foreign))
  assert.equal(foreignExport.status,'exported')
  await h.cmd('payroll.acknowledge',{...pin(foreignExport),reference:'External reference'},manager.cookie,403)
  assert.equal((await h.send(`/api/lanyard/batches/${foreign.id}.csv`,undefined,manager.cookie)).status,403)
  await signIn(manager.cookie)
  await page.goto(h.origin+'/app/payroll')
  await page.getByRole('button',{name:'Register payroll passkey'}).click()
  await page.getByText('Passkey registered.',{exact:false}).waitFor({timeout:10_000})
  const nativeReview = page.locator('form[data-payroll-passkey]').filter({has:page.locator(`input[name="id"][value="${native.id}"]`)})
  await nativeReview.getByRole('checkbox').check()
  await nativeReview.getByRole('button',{name:'Verify passkey and export'}).click()
  await page.locator(`a[href="/api/lanyard/batches/${native.id}.csv"]`).waitFor({timeout:10_000})
  assert.equal((await h.send(`/api/lanyard/batches/${native.id}.csv`,undefined,manager.cookie)).text,native.csvPreview)
 } finally {
  await browser?.close()
  await h.close()
 }
}
