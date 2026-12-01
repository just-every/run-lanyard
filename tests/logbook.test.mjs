import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {run} from './harness.mjs'
import setup from '../examples/fernleaf-field-services/setup-answers.json' with {type:'json'}
import lanyard from '../examples/fernleaf-field-services/customization.json' with {type:'json'}
import customization from '../src/lanyard/customization.json' with {type:'json'}

test('LOG-001: a cafe manager writes a closing entry and an incident with five 10 MB attachments, enforcing bounds and reader access, mentioning the opening manager and linking the shift and person; the opening manager reads and acknowledges it; a search by category and month finds the incident and it exports; another cafe’s manager and staff see nothing; a correction keeps the original', () => run(async h => {
  const first = new Date();first.setUTCDate(1);first.setUTCMonth(first.getUTCMonth()-1)
  const monday = new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),1+(8-first.getUTCDay())%7))
  const logDate=monday.toISOString().slice(0,10),logMonth=logDate.slice(0,7),nextDate=new Date(monday.getTime()+86400000).toISOString().slice(0,10)
  const shift=staffId=>({staffId,start:logDate+'T14:00:00Z',end:logDate+'T22:00:00Z',breakMinutes:30,label:'Morning service'})
  const alex = await h.person('Alex'), priya = await h.person('Priya', 'manager'), omar = await h.person('Omar', 'manager'), mia = await h.person('Mia', 'manager')
  for (const [p, site] of [[alex, 'Ocean Beach'], [priya, 'Ocean Beach'], [omar, 'Ocean Beach'], [mia, 'Mission']]) await h.cmd('staff.save', { id: p.id, revision: p.revision, name: p.name, email: p.email, payrollId: p.payrollId, role: p.role, active: true, site })
  await h.cmd('availability.save', { staffId: alex.id, start: logDate+'T00:00:00Z', end: new Date(monday.getTime()+7*86400000).toISOString() })
  const week = await h.cmd('roster.prepare', { week: logDate, shifts: [{ ...shift(alex.id), site: 'Ocean Beach' }] })
  await h.cmd('roster.publish', { id: week.id, revision: week.revision }, priya.cookie)
  const alexShift = (await h.state(priya.cookie)).shifts.find(x => x.staffId === alex.id && x.status === 'published')
  await h.cmd('log.save', { site: 'Ocean Beach', date: logDate, category: 'sales', text: 'Closing: $2,140 in sales, patio busy' }, priya.cookie)
  const body = new FormData()
  for (const [k, v] of Object.entries({ site: 'Ocean Beach', date: logDate, category: 'incident', text: 'Alex slipped by the dish pit; ice applied', mentions: omar.id, shiftId: alexShift.id, staffId: alex.id })) body.append(k, v)
  for (let i = 0; i < 5; i++) body.append('attachments', new Blob([new Uint8Array(10_000_000).fill(i + 1)], { type: 'image/jpeg' }), i ? `incident-${i}.jpg` : 'floor.jpg')
  const encoded = new Response(body), posted = await h.mf.dispatchFetch(h.origin + '/app/action?name=log.save&returnTo=%2Fapp%2Ftime', { method: 'POST', headers: { origin: h.origin, cookie: priya.cookie, 'content-type': encoded.headers.get('content-type') }, body: await encoded.arrayBuffer() })
  assert.match(await posted.text(), /Saved\./)
  await h.cmd('log.save', { site: 'Ocean Beach', date: logDate, category: 'staffing', text: 'Other cafe' }, mia.cookie, 403)
  await h.cmd('log.save', { site: 'Ocean Beach', date: logDate, category: 'staffing', text: 'Bad mention', mentions: [mia.id] }, priya.cookie, 409)
  const incident = (await h.state(omar.cookie)).logbook.find(r => r.category === 'incident')
  assert.deepEqual([incident.mentions, incident.links, incident.attachments.map(f => [f.name, f.size])], [[omar.id], { shiftId: alexShift.id, staffId: alex.id }, Array.from({length:5}, (_,i) => [i ? `incident-${i}.jpg` : 'floor.jpg', 10_000_000])])
  for (let i = 0; i < 5; i++) {
    const file = incident.attachments[i], response = await h.mf.dispatchFetch(h.origin + `/api/lanyard/logbook/${incident.id}/files/${file.id}`, {headers:{cookie:omar.cookie}}), bytes = new Uint8Array(await response.arrayBuffer())
    assert.equal(response.status, 200); assert.equal(bytes.length, 10_000_000); assert.ok(bytes.every(b => b === i + 1))
    assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'))
  }
  assert.match((await h.send('/app/time', undefined, omar.cookie)).text, /mentions you/)
  // Bounds apply to both the HTTP form and the command; rejected entries write nothing.
  const input = { site:'Ocean Beach', date:logDate, category:'incident', text:'Rejected' }, small = {name:'a.txt',type:'text/plain',data:Buffer.from('a').toString('base64')}
  await h.cmd('log.save', {...input, attachments:Array(6).fill(small)}, priya.cookie, 400)
  for (const [count, size] of [[6,1],[1,10_000_001]]) {
    const form = new FormData();for (const [k,v] of Object.entries(input)) form.append(k,v)
    for (let i=0;i<count;i++) form.append('attachments',new Blob([new Uint8Array(size)]),'too-big.txt')
    const encoded = new Response(form), response = await h.mf.dispatchFetch(h.origin+'/app/action?name=log.save',{method:'POST',headers:{origin:h.origin,cookie:priya.cookie,'content-type':encoded.headers.get('content-type')},body:await encoded.arrayBuffer()})
    assert.equal(response.status,200) // Form errors render the app with an error message.
    assert.match(await response.text(),/role="alert"/)
  }
  assert.equal((await h.state(priya.cookie)).logbook.length,2)
  await h.cmd('log.save', {...input, attachments:[]}, alex.cookie,403)
  assert.equal((await h.send(`/api/lanyard/logbook/${incident.id}/files/${incident.attachments[0].id}`,undefined,alex.cookie)).status,404)
  const agent = await h.cmd('agent.create',{label:'Preparation only'})
  assert.deepEqual((await h.send('/api/lanyard/agent/context',undefined,'',{authorization:`Bearer ${agent.token}`})).value.logbook,[])
  // The opening manager acknowledges it; the author cannot.
  await h.cmd('log.read', { id: incident.id, revision: incident.revision }, priya.cookie, 409)
  const read = await h.cmd('log.read', { id: incident.id, revision: incident.revision }, omar.cookie)
  assert.deepEqual(read.reads.map(x => [x.staffId, x.revision]), [[omar.id, incident.revision]])
  assert.ok(Number.isFinite(Date.parse(read.reads[0].at)))
  // Another cafe's manager and staff see nothing.
  assert.deepEqual([(await h.state(mia.cookie)).logbook, (await h.state(alex.cookie)).logbook], [[], []])
  assert.equal((await h.send(`/api/lanyard/logbook/${incident.id}/export`, undefined, mia.cookie)).status, 404)
  assert.equal((await h.send(`/api/lanyard/logbook/${incident.id}/files/${incident.attachments[0].id}`, undefined, mia.cookie)).status, 404)
  assert.deepEqual((await h.send(`/api/lanyard/logbook?category=incident&month=${logMonth}`, undefined, mia.cookie)).value, [])
  await h.cmd('log.read', {id:read.id,revision:read.revision}, omar.cookie,409)
  await h.cmd('log.save', {id:read.id,revision:incident.revision,date:logDate,category:'incident',text:'Stale'},priya.cookie,409)
  // A correction is a new version; the search finds the incident by category and month and it exports with its history.
  await h.cmd('log.save', { id: read.id, revision: read.revision, date: logDate, category: 'incident', text: 'Alex slipped by the dish pit; ice applied, no clinic visit', mentions: [omar.id], shiftId: alexShift.id, staffId: alex.id }, priya.cookie)
  const found = (await h.send(`/api/lanyard/logbook?category=incident&month=${logMonth}`, undefined, priya.cookie)).value
  assert.deepEqual(found.map(r => [r.id, r.text, r.versions.map(v => v.text)]), [[incident.id, 'Alex slipped by the dish pit; ice applied, no clinic visit', ['Alex slipped by the dish pit; ice applied']]])
  assert.deepEqual((await h.send('/api/lanyard/logbook?category=incident&month=1900-01', undefined, priya.cookie)).value, [])
  assert.deepEqual(found[0].versions[0].attachments,incident.attachments)
  const exported = await h.send(`/api/lanyard/logbook/${incident.id}/export`, undefined, omar.cookie)
  for (const line of [`${customization.workplace?.singular ?? 'Cafe'}: Ocean Beach`, 'Person: Alex', 'Attachment: floor.jpg', 'Read by Omar', 'Earlier version', 'not sent anywhere']) assert.ok(exported.text.includes(line), line)
  const replaced = await h.cmd('log.save',{id:found[0].id,revision:found[0].revision,date:logDate,category:'incident',text:found[0].text,attachments:[small]},priya.cookie)
  assert.equal(replaced.attachments.length,1);assert.equal(replaced.versions.length,2)
  const replacedExport = await h.send(`/api/lanyard/logbook/${incident.id}/export`, undefined, omar.cookie)
  assert.ok(replacedExport.text.includes(`Attachment: floor.jpg (10000000 bytes, SHA-256 ${incident.attachments[0].sha256})`))
  const historicalFile=await h.mf.dispatchFetch(h.origin+`/api/lanyard/logbook/${incident.id}/files/${incident.attachments[0].id}`,{headers:{cookie:omar.cookie}})
  assert.equal(historicalFile.status,200)
  assert.equal(createHash('sha256').update(new Uint8Array(await historicalFile.arrayBuffer())).digest('hex'),incident.attachments[0].sha256)
  const acknowledged = await h.cmd('log.read',{id:replaced.id,revision:replaced.revision},omar.cookie)
  assert.equal(acknowledged.reads.at(-1).revision,replaced.contentRevision)
  await h.cmd('log.read',{id:acknowledged.id,revision:acknowledged.revision},omar.cookie,409)
  for(const category of ['maintenance','staffing','menu']) await h.cmd('log.save',{...input,category,text:category},priya.cookie)
  const exception = await h.cmd('time.request',{start:shift(alex.id).start,end:shift(alex.id).end,breakMinutes:30,reason:'Forgot punch',attest:true},alex.cookie)
  const linked = await h.cmd('log.save',{...input,timesheetId:exception.id},priya.cookie)
  assert.equal(linked.links.timesheetId,exception.id)
  assert.match((await h.send(`/api/lanyard/logbook/${linked.id}/export`,undefined,omar.cookie)).text,/missed punch/)
  const later = await h.cmd('log.save',{...input,date:nextDate,text:'Next day incident'},priya.cookie)
  const cafeSearch=(await h.send(`/api/lanyard/logbook?site=Ocean%20Beach&category=incident&month=${logMonth}`,undefined,h.owner)).value
  assert.equal(cafeSearch[0].id,later.id)
  assert.deepEqual((await h.send('/api/lanyard/logbook?site=Mission',undefined,h.owner)).value,[])
  const sales = found.length && (await h.state(priya.cookie)).logbook.find(r => r.category === 'sales')
  assert.equal((await h.send(`/api/lanyard/logbook/${sales.id}/export`, undefined, priya.cookie)).status, 409)
  await h.cmd('log.save', {...input,date:'2026-13-10'},priya.cookie,400)
  await h.finishSetup()
  const allSites = (await h.send('/app/time?logsite=',undefined,h.owner)).text
  const otherSite = await h.cmd('log.save',{...input,site:'Mission',text:'Mission inventory',mentions:[],shiftId:'',staffId:''})
  assert.ok(otherSite.id)
  const siteFiltered = (await h.send('/app/time?logsite=%3AMission',undefined,h.owner)).text
  assert.match(allSites,/Next day incident/)
  assert.match(siteFiltered,/Mission inventory/)
  assert.doesNotMatch(siteFiltered,/Next day incident/)
}))


const fernleafNow = '2026-10-14T01:00:00Z'

test('Fernleaf adoption: installed branding, crew logbook search and export, and reviewed call-out hours', () => run(async h => {
  await h.finishSetup()
  const lobby = await h.send('/')
  const signIn = await h.send('/signin')
  for (const page of [lobby, signIn]) {
    assert.equal(page.status, 200)
    assert.match(page.text, /Fernleaf Field Services/)
    assert.match(page.text, /#254D3A/i)
  }

  const crews = ['North Portland Grounds', 'Eastside Landscape', 'Irrigation & Response']
  const assign = (p, site) => h.cmd('staff.save', {
    id: p.id, revision: p.revision, name: p.name, email: p.email,
    payrollId: p.payrollId, role: p.role, active: true, site,
  })
  const lead = await h.person('Morgan', 'manager')
  const otherLead = await h.person('Riley', 'manager')
  const responseLead = await h.person('Skyler', 'manager')
  const staff = await h.person('Casey')
  await assign(lead, crews[0])
  await assign(otherLead, crews[1])
  await assign(responseLead, crews[2])
  await assign(staff, crews[0])
  const people = await h.send('/app/people?site=all', undefined, h.owner)
  assert.match(people.text, /Home crew/)
  assert.match(people.text, /All crews/)
  const app = await h.send('/app/time', undefined, lead.cookie)
  assert.match(app.text, /<title>Time · Fernleaf Field Services<\/title>/)
  assert.match(app.text, /--rer-brand-accent:#254D3A/i)
  assert.match(app.text, /<label>Crew<select name="site"><option value="North Portland Grounds"(?: selected)?>North Portland Grounds<\/option><\/select>/)
  assert.match(app.text, /<option value="site-access"[^>]*>Site access<\/option>/)

  const date = '2026-10-13'
  const input = {site: crews[0], date, category: 'site-access', text: 'West gate locked at Riverside Office Park'}
  const submit = async (name, tab, cookie, fields) => {
    const encoded = new Response(fields)
    const response = await h.mf.dispatchFetch(h.origin + `/app/action?name=${name}&returnTo=%2Fapp%2F${tab}`, {
      method: 'POST', headers: {origin: h.origin, cookie, 'x-test-now': String(Date.parse(fernleafNow)), 'content-type': encoded.headers.get('content-type')},
      body: await encoded.arrayBuffer(),
    })
    const html = await response.text()
    assert.equal(response.status, 200)
    assert.match(html.match(/role="(?:alert|status)">([^<]*)/)?.[1] ?? '', /Saved\./)
  }
  const form = new FormData()
  for (const [key, value] of Object.entries({...input, staffId: staff.id})) form.append(key, value)
  form.append('attachments', new Blob(['gate inspection'], {type: 'text/plain'}), 'gate.txt')
  await submit('log.save', 'time', lead.cookie, form)
  await h.cmd('log.save', {...input, category: 'maintenance', text: 'Blade replaced'}, lead.cookie)
  await h.cmd('log.save', {...input, category: 'unknown'}, lead.cookie, 400)
  await h.cmd('log.save', {...input, date: '2026-99-13'}, lead.cookie, 400)

  const result = await h.send('/api/lanyard/logbook?category=site-access&month=2026-10', undefined, lead.cookie)
  assert.deepEqual(result.value.map(r => r.text), [input.text])
  const entry = result.value[0]
  const search = await h.send('/app/time?logcat=site-access&logmonth=2026-10', undefined, lead.cookie)
  assert.match(search.text, /North Portland Grounds · Site access/)
  assert.match(search.text, /West gate locked/)
  assert.doesNotMatch(search.text, /Blade replaced/)
  assert.match(search.text, /Export entry/)
  const exportPath = `/api/lanyard/logbook/${entry.id}/export`
  const exported = await h.send(exportPath, undefined, lead.cookie)
  assert.equal(exported.status, 200)
  assert.match(exported.headers.get('content-disposition'), /lanyard-logbook-site-access-/)
  assert.match(exported.text, /Fernleaf Field Services logbook entry\r\nCrew: North Portland Grounds\r\nCategory: Site access/)
  assert.match(exported.text, /West gate locked/)
  assert.equal((await h.send(exportPath, undefined, otherLead.cookie)).status, 404)
  assert.equal((await h.send(exportPath, undefined, staff.cookie)).status, 404)
  assert.equal((await h.send(exportPath)).status, 401)
  assert.deepEqual((await h.send('/api/lanyard/logbook?category=site-access', undefined, otherLead.cookie)).value, [])
  const correction = await h.cmd('log.save', {id: entry.id, revision: entry.revision, date, category: 'site-access',
    text: 'Property manager opened the gate', attachments: []}, lead.cookie)
  assert.equal(correction.versions[0].text, input.text)
  const correctedExport = (await h.send(exportPath, undefined, lead.cookie)).text
  assert.match(correctedExport, /Entry: Property manager opened the gate/)
  assert.match(correctedExport, /Earlier version 1[^\r\n]*West gate locked/)
  assert.match(correctedExport, /Person: Casey/)
  assert.match(correctedExport, /Attachment: gate\.txt \(15 bytes, SHA-256 [a-f0-9]{64}\)/)

  for (const site of crews) {
    await submit('clockrule.save', 'people', h.owner, new URLSearchParams({site, position: '', early: 'flag', earlyMinutes: '30', unscheduled: 'pending'}))
  }
  const rules = (await h.state()).clockrules
  assert.deepEqual(rules.map(r => [r.site, r.position, r.early, r.earlyMinutes, r.unscheduled]).sort(),
    crews.map(site => [site, '', 'flag', 30, 'pending']).sort())
  await h.cmd('availability.save', {staffId: staff.id, start: '2026-10-12T07:00:00Z', end: '2026-10-13T07:00:00Z'})
  const roster = await h.cmd('roster.prepare', {week: '2026-10-12', shifts: [
    {staffId: staff.id, site: crews[0], start: '2026-10-12T15:00:00Z', end: '2026-10-12T19:00:00Z', breakMinutes: 0, label: 'Equipment and first stop'},
  ]})
  await h.cmd('roster.publish', {id: roster.id, revision: roster.revision}, lead.cookie)
  const clock = (name, capturedAt, input = {}) => h.cmd(name, {commandId: crypto.randomUUID(), capturedAt, ...input}, staff.cookie)
  await clock('clock.in', '2026-10-12T14:15:00Z')
  const {timesheet: early} = await clock('clock.out', '2026-10-12T19:00:00Z', {breakMinutes: 0})
  await clock('clock.in', date + 'T15:00:00Z')
  const {timesheet} = await clock('clock.out', date + 'T19:00:00Z', {breakMinutes: 0})
  assert.deepEqual([early.start, early.exceptions], ['2026-10-12T14:15:00.000Z', ['early clock-in']])
  assert.deepEqual(timesheet.exceptions, ['unscheduled punch'])
  const approvals = [early, timesheet].map(({id, revision}) => ({id, revision}))
  const review = await h.send('/app/time?week=2026-10-12', undefined, lead.cookie)
  assert.match(review.text, /Flagged: early clock-in/)
  assert.match(review.text, /Flagged: unscheduled punch/)
  const bulk = await h.cmd('time.approveMany', {items: approvals}, lead.cookie)
  assert.deepEqual(bulk.approved, [])
  assert.deepEqual(bulk.skipped.map(x => x.reason), ['Exception: early clock-in', 'Exception: unscheduled punch'])
  await h.cmd('payroll.prepare', {ids: [early.id, timesheet.id]}, h.owner, 409)
  for (const item of approvals) assert.equal((await h.cmd('time.approve', item, lead.cookie)).status, 'approved')
  const payroll = await h.cmd('payroll.prepare', {ids: [early.id, timesheet.id]})
  assert.deepEqual(payroll.lines.map(r => [r.timeId, r.minutes]), [[early.id, 285], [timesheet.id, 240]])
}, {now: fernleafNow, auth: {VENUE_TIMEZONE: setup.VENUE_TIMEZONE}, customization: {branding: {name: setup.APP_NAME, primaryColor: setup.PRIMARY_COLOR}, lanyard}}))
