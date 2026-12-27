import assert from 'node:assert/strict'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from '@playwright/test'
import {harness} from './harness.mjs'
import {days,monday,local,pin} from './workforce-journey.mjs'

export async function personalRevision(h) {
 const alex=await h.person('Alex'),manager=await h.person('Priya','manager')
 const week=days(monday(new Date().toISOString().slice(0,10)),7),tue=days(week,1)
 const shift=(day,start,end)=>({staffId:alex.id,site:'Harbor',start:local(day,start),end:local(day,end),breakMinutes:0})
 await h.cmd('availability.save',{staffId:alex.id,start:local(week,'00:00'),end:local(days(week,7),'00:00')})
 const draft=await h.cmd('roster.prepare',{week,shifts:[shift(tue,'09:00','15:00'),shift(days(week,4),'14:00','19:00')]},manager.cookie)
 const first=await h.cmd('roster.publish',pin(draft),manager.cookie)
 const mine=async()=>(await h.state(alex.cookie)).shifts.sort((a,b)=>a.start.localeCompare(b.start))
 const read=async(path,viewer)=>{
  const r=await h.send(path,undefined,viewer.cookie)
  assert.equal(r.status,200)
  return r
 }
 const page='/app/schedule?week='+week+'&day='+tue
 const [original]=await mine()
 const opening=(await read('/app/schedule?week='+week,alex)).text
 assert.match(opening,/Week revision 1/)
 assert.match(opening,/0 of 2 shifts confirmed/)
 assert.match(opening,/<a [^>]*aria-current="true"[^>]*><strong>Tue<\/strong>/)
 const prior=await h.cmd('shift.confirm',pin(original),alex.cookie)
 const move={...pin(prior),start:local(tue,'10:30'),end:local(tue,'16:30'),reason:'Later delivery'}
 const {shift:moved}=await h.cmd('shift.change',move,manager.cookie)
 const history=async(viewer)=>(await read('/api/lanyard/shifts/'+moved.id+'/history',viewer)).value.events
 const before=await history(alex)
 await h.cmd('shift.confirm',pin(original),alex.cookie,409)
 const superseded=(await h.state(manager.cookie)).shifts.find(x=>x.id===original.id)
 await h.cmd('shift.confirm',pin(superseded),alex.cookie,409)
 assert.deepEqual(await history(alex),before)
 const [current,friday]=await mine()
 assert.deepEqual([current.start,current.end,current.confirmedAt],[move.start,move.end,undefined])
 const seen=await h.cmd('shift.confirm',pin(current),alex.cookie)
 const confirmed=await history(alex)
 await h.cmd('shift.confirm',pin(current),alex.cookie,409)
 await h.cmd('shift.confirm',pin(seen),alex.cookie,409)
 assert.deepEqual(await history(alex),confirmed,'a second observation cannot replace the first receipt')
 assert.match((await read(page,alex)).text,/1 of 2 shifts confirmed/)
 const {roster:last}=await h.cmd('shift.cancel',{...pin(friday),reason:'Friday closed'},manager.cookie)
 await h.restart()
 const remaining=await mine()
 assert.deepEqual(remaining.map(x=>[x.start,x.end,x.confirmedAt]),[[move.start,move.end,seen.confirmedAt]])
 const events=await history(alex)
 assert.deepEqual(events,await history(manager))
 assert.deepEqual(events.map(e=>[e.action,e.weekRevision]),[
  ['created',1],['acknowledged',1],['moved',2],['acknowledged',2],['republished',3],
 ])
 assert.deepEqual(events.filter(e=>e.action==='acknowledged').map(e=>[e.by,e.at,e.shiftRevision]),[
  ['Alex',prior.confirmedAt,original.revision],['Alex',seen.confirmedAt,current.revision],
 ])
 for(const viewer of [alex,manager]){
  const html=(await read(page,viewer)).text
  for(const text of ['Week revision 3','Confirmed on week revision 2','Republished unchanged','Later delivery','Friday closed'])assert.ok(html.includes(text),text)
 }
 const changes='/api/lanyard/weeks/'+week
 const log=(await read(changes+'/changes.csv',manager)).text
 assert.equal(log.trim().split('\n').length-1,8)
 assert.equal((log.match(/,acknowledged,/g)??[]).length,2)
 const diff=(await read(changes+'/compare?from='+first.id+'&to='+last.id,manager)).value
 assert.deepEqual([diff.changed.length,diff.removed.length,diff.minutesBySite],[1,1,{Harbor:-300}])
 const compare=async from=>(await read(page+'&compareFrom='+from+'&compareTo='+last.id,manager)).text
 const all=await compare(first.id)
 for(const text of ['1 changed · 0 added · 1 removed','Alex · -300 min','Harbor · -300 min'])assert.ok(all.includes(text),text)
 assert.match(await compare(moved.rosterId),/0 changed · 0 added · 1 removed/)
}

async function scenario(h) {
 const alex=await h.person('Alex'),ben=await h.person('Ben'),cy=await h.person('Cy'),outsider=await h.person('Dee'),manager=await h.person('Priya','manager')
 const week=days(monday(new Date().toISOString().slice(0,10)),28)
 for(const p of [alex,ben,cy])await h.cmd('availability.save',{staffId:p.id,start:local(week,'00:00'),end:local(days(week,7),'00:00')})
 const draft=await h.cmd('roster.prepare',{week,shifts:[{staffId:alex.id,start:local(days(week,1),'09:00'),end:local(days(week,1),'17:00'),breakMinutes:30}]},manager.cookie)
 await h.cmd('roster.publish',pin(draft),manager.cookie)
 let shift=(await h.state(manager.cookie)).shifts.find(x=>x.status==='published')
 await h.cmd('shift.confirm',pin(shift),alex.cookie)
 const swaps=[]
 for(const [from,to,reason] of [[alex,ben,'Alex training'],[ben,cy,'Ben appointment']]) {
  shift=(await h.state(manager.cookie)).shifts.find(x=>x.status==='published')
  const proposed=await h.cmd('swap.propose',{shiftId:shift.id,revision:shift.revision,to:to.id},from.cookie)
  const accepted=await h.cmd('swap.respond',{...pin(proposed),decision:'accepted'},to.cookie)
  swaps.push(await h.cmd('swap.decide',{...pin(accepted),decision:'approved',note:reason},manager.cookie))
 }
 shift=(await h.state(manager.cookie)).shifts.find(x=>x.status==='published')
 const read=async(cookie,id=shift.id)=>{const r=await h.send(`/api/lanyard/shifts/${id}/history`,undefined,cookie);assert.equal(r.status,200,r.text);return r.value.events}
 for(const p of [alex,ben,cy,manager]) {
  const list=await read(p.cookie)
  assert.equal(list.find(e=>e.action==='created').staffId,alex.id)
  assert.deepEqual(list.filter(e=>e.action==='swapped').map(e=>[e.from.staffId,e.staffId,e.by,e.reason]),[[alex.id,ben.id,'Priya','Alex training'],[ben.id,cy.id,'Priya','Ben appointment']])
  assert.deepEqual(list.filter(e=>e.action==='acknowledged').map(e=>e.staffId),[alex.id,ben.id,cy.id])
  assert.deepEqual(list.filter(e=>e.action==='swapped').map(e=>e.at),swaps.map(s=>s.decidedAt))
 }
 assert.equal((await h.send(`/api/lanyard/shifts/${shift.id}/history`,undefined,outsider.cookie)).status,404)
 const moved=await h.cmd('shift.change',{...pin(shift),start:local(days(week,1),'10:00'),end:local(days(week,1),'18:00'),reason:'Later delivery'},manager.cookie)
 for(const p of [alex,ben,cy])assert.equal((await read(p.cookie,moved.shift.id)).filter(e=>e.action==='swapped').length,2)
 const log=await h.send(`/api/lanyard/weeks/${week}/changes.csv`,undefined,manager.cookie)
 assert.equal(log.status,200);assert.match(log.text,/,swapped,Ben,Alex,.*Priya,Alex training,In Lanyard/);assert.match(log.text,/,swapped,Cy,Ben,.*Priya,Ben appointment,In Lanyard/)
 assert.equal((log.text.match(/,acknowledged,/g)??[]).length,3)
 return {alex,ben,cy,manager,week}
}
export const repeatedHistoryApi=scenario
export async function repeatedHistoryBrowser() {
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}),args:['--use-mock-keychain','--password-store=basic','--no-sandbox']})
 try{for(const width of [1440,390]) {
  const h=await harness(),context=await browser.newContext({viewport:{width,height:1000}})
  try{
   const {alex,manager,week}=await scenario(h)
   await h.mf.dispatchFetch(h.origin+'/setup',{method:'POST',headers:{origin:h.origin,cookie:h.owner,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes',redirect:'manual'})
   await context.route('**/*',async route=>{const path=new URL(route.request().url()).pathname;if(path.startsWith('/fonts/')||path.startsWith('/brand/')||/\.(css|js)$/.test(path))try{return await route.fulfill({body:await readFile(join(process.cwd(),'public',path.slice(1))),contentType:path.endsWith('.css')?'text/css':path.endsWith('.js')?'application/javascript':path.endsWith('.svg')?'image/svg+xml':'font/woff2'})}catch{}await route.continue()})
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
   for(const [role,p] of [['manager',manager],['original-assignee',alex]]) {
    const [name,...value]=p.cookie.split('=');await context.addCookies([{name,value:value.join('='),url:h.origin}]);await page.goto(h.origin+'/app/schedule?week='+week,{waitUntil:'networkidle'})
    const card=page.locator('#changes');await card.scrollIntoViewIfNeeded()
    await card.getByText('Alex training',{exact:false}).waitFor();await card.getByText('Ben appointment',{exact:false}).waitFor()
    assert.equal(await card.locator('li').filter({hasText:/^Acknowledged/}).count(),3)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    if(process.env.HISTORY_SCREENS){await mkdir(process.env.HISTORY_SCREENS,{recursive:true});await page.screenshot({path:join(process.env.HISTORY_SCREENS,`${role}-${width}.png`),fullPage:true})}
   }
   assert.deepEqual(errors,[])
  }finally{await context.close();await h.close()}
 }}finally{await browser.close()}
}
