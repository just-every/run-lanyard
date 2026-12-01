import {homebaseImport,homebaseJournal} from './homebase-import'
import {commandDocs} from './commands'
import {webhookSettings} from './webhooks'
import {historyImport} from './history-import'
import {h,rows,form,field,hidden,textarea,disclosure,card,status,empty,outcome,moment,titleRow,venue} from './shared'
const counts=(c:Record<string,unknown>)=>`<dl class="counts">${Object.entries(c).map(([k,v])=>`<div><dt>${h(k.replace(/([A-Z])/g,' $1').toLowerCase())}</dt><dd>${h(v)}</dd></div>`).join('')}</dl>`
export function movein(s:any,extras:any,now:number) {
 const result=outcome(extras), preview=result?.fingerprint&&result?.counts?result:null
 const csv=extras.result?.csv ?? result?.csv ?? extras.csv ?? ''
 let body=titleRow('Import staff',s,now)+'<p><a class="text-link" href="#historical-timesheets">Import historical timesheets</a></p>'
 const upload=form('import.preview','import',`<label>Staff CSV file<input type="file" name="staffFile" accept=".csv,text/csv" required></label>`,'Preview import','enctype="multipart/form-data"','primary')
 const paste=form('import.preview','import',textarea('csv','Staff CSV',csv,'required rows="9" spellcheck="false"'),'Preview pasted CSV','enctype="multipart/form-data"','secondary')
 body+=card('Preview a staff CSV',`<p>Choose a Deputy team-member export or a Lanyard Staff CSV. Imported people start inactive.</p>${upload}${disclosure('Paste CSV instead',paste)}`)
 body+=card('Import from When I Work',form('import.preview','import',hidden('format','when-i-work')+`<label>When I Work Users export<input type="file" name="exportFile" accept=".csv,.xlsx" required></label><p class="note">Choose the file from Users → Export Users. Lanyard imports names, emails and employee IDs as inactive staff.</p>`,'Preview When I Work import','enctype="multipart/form-data"','primary'))
 if(preview?.format === 'when-i-work') {
   const file = result.exportFile
   const reviewed = hidden('format','when-i-work')+(file ? hidden('exportFile',file.data ?? file) : hidden('csv',csv))
   const review = `<p class="note">Fingerprint <code>${h(preview.fingerprint)}</code></p><label class="check"><input type="checkbox" required> Apply this exact preview.</label>`
   let apply = form('import.apply','import',hidden('fingerprint',preview.fingerprint)+reviewed+review,'Apply reviewed import','enctype="multipart/form-data"','primary')
   if(preview.diagnostics.some((d:any)=>d.severity==='error')) apply = '<p>Fix the rows marked as errors and preview the file again.</p>'
   else if(preview.existingJobId) apply = form('import.journal','import',hidden('jobId',preview.existingJobId),'View the existing job','','secondary')
   else if(preview.conflicts.length) apply = '<p>Resolve the listed staff conflicts and preview the file again.</p>'
   const totals = counts({ sourceRows: preview.sourceRows, mappedPeople: preview.staff.length })
   const unmapped = preview.unmappedColumns?.length
     ? `<h3>Columns kept only in the original file</h3><ul>${preview.unmappedColumns.map((column:any)=>`<li>Column ${h(column.column)} · ${h(column.name)}</li>`).join('')}</ul>` : ''
   const diagnostics = preview.diagnostics?.length
     ? `<h3>Diagnostics</h3><ul>${preview.diagnostics.map((d:any)=>`<li>${h(typeof d==='string'?d:[d.severity==='error'?'Error':'Warning',d.sourceId,d.field,d.message].filter(Boolean).join(' · '))}</li>`).join('')}</ul>` : ''
   const conflicts = preview.conflicts?.length && !preview.existingJobId
     ? `<h3>Conflicts</h3><ul>${preview.conflicts.map((d:any)=>`<li>${h(`Line ${d.line} · ${d.email} · ${d.reason==='erased_identity'?'This identity was erased.':'This email or employee ID is already used in Lanyard.'}`)}</li>`).join('')}</ul>` : ''
   const people = disclosure('People in this file',`<ul>${(preview.staff??[]).map((p:any)=>`<li>${h(p.name)} · ${h(p.email)} · Payroll ID ${h(p.payroll_id)}</li>`).join('')}</ul>`)
   body+=card('Review the When I Work import',totals+unmapped+diagnostics+conflicts+people+apply)
 }
 else if(preview) {
  const apply=form('import.apply','import',hidden('fingerprint',preview.fingerprint)+hidden('reviewedCsv',preview.reviewedCsv)+`<label>Exact reviewed CSV<textarea rows="6" readonly>${h(csv)}</textarea></label><p class="note">Fingerprint <code>${h(preview.fingerprint)}</code></p><label class="check"><input type="checkbox" required> Apply this exact preview.</label>`,'Apply reviewed import','','primary')
  const diagnostics=preview.diagnostics?.length?`<h3>Diagnostics</h3><ul>${preview.diagnostics.map((d:any)=>`<li>${h(typeof d==='string'?d:[d.severity==='error'?'Error':'Warning',d.sourceId,d.field,d.message].filter(Boolean).join(' · '))}</li>`).join('')}</ul>`:''
  const deputyScope=preview.unmappedColumns?`${preview.unmappedColumns.length?`<h3>Columns kept only in the original CSV</h3><p>${h(preview.unmappedColumns.join(', '))}</p>`:''}<p>Set home cafes, roles, pay rates and missing payroll IDs in People before activating staff. Export schedules, time, leave and payroll history separately from Deputy.</p>`:''
  const conflicts=preview.conflicts?.length?`<h3>Conflicts</h3><ul>${preview.conflicts.map((d:any)=>`<li>Line ${h(d.line)} · ${h(d.staffId)} · ${d.reason==='erased_identity'?'This staff identity was erased.':'Matches an existing staff ID, email or payroll ID.'}</li>`).join('')}</ul>`:''
  const people=disclosure('People in this file',`<ul>${(preview.staff??[]).map((p:any)=>`<li>${h(p.name)} · ${h(p.email)} · Payroll ID ${h(p.payroll_id)}</li>`).join('')}</ul>`)
  const job=preview.existingJob
  const action=job?`<p>${job.state==='completed'?'This file has already been imported.':`This file has an existing import job. Status ${status(job.state)}`}</p>${form('import.journal','import',hidden('jobId',job.id),'View job journal','','secondary')}`
   :conflicts?'<p>Resolve these conflicts in the CSV and preview it again before applying.</p>':apply
  body+=card('Review the preview',`<p>${h(preview.format)}</p>${counts(preview.counts)}${diagnostics}${deputyScope}${conflicts}${people}${action}`)
 }
 body+=homebaseImport(result?.homebasePreview, result?.fileData)
 const jobs=[...rows(s,'importJobs')]; if(result?.job&&!jobs.some(j=>j.id===result.job.id)) jobs.unshift(result.job)
 body+=card('Import jobs',jobs.length?`<table class="list"><thead><tr><th>Job</th><th>State</th><th>Progress</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${jobs.map(j=>`<tr><td><code>${h(j.id.slice(0,8))}</code></td><td>${status(j.state)}${j.error?`<p role="alert" class="note">${h(j.error)}</p>`:''}</td><td>Checkpoint ${h(j.checkpoint)} of ${h(j.total)}</td><td><div class="row-actions">${form('import.journal','import',hidden('jobId',j.id),'View journal','','secondary small')}${['applying','undoing','rolling_back','failed','interrupted'].includes(j.state)?form('import.resume','import',hidden('jobId',j.id),'Resume import','','secondary small'):''}${j.state==='completed'?form('import.undo','import',hidden('jobId',j.id),'Undo import','','secondary small'):''}${!['completed','undone','rolled_back','undoing','rolling_back'].includes(j.state)?form('import.rollback','import',hidden('jobId',j.id),'Roll back partial import','','secondary small'):''}</div></td></tr>`).join('')}</tbody></table><p class="note">Resume continues in small batches. Undo and rollback keep later edits and dependent work, and keep the journal and original file.</p>`:empty('No import jobs yet. Preview a staff file to begin.'))
 body+=disclosure('Find an existing import job',form('import.journal','import',field('jobId','Job ID','','text','required'),'View job journal','','secondary'))
 if(result?.batches||result?.originals) {
   const originals = result.originals?.map(({ original, ...file }:any) => ({ ...file, original: original.status === 'retained' ? { status: original.status } : original }))
   const downloads = originals?.filter((file:any) => file.original.status === 'retained').map((file:any) =>
     form('import.journal','import',hidden('jobId',result.job.id)+hidden('downloadOriginal',file.key),`Download ${file.name}`,'','secondary')).join('') ?? ''
   const homebase = result.homebaseColumns ? homebaseJournal(result.homebaseColumns,result.originals) : undefined
   body+=card('Job journal',`${homebase ?? downloads}<pre>${h(JSON.stringify({job:result.job,originals,batches:result.batches},null,2))}</pre>`)
 }
 return body+historyImport(s,result)
}
export function agent(s:any,extras:any,now:number) {
 const result=outcome(extras),token=result?.token??result?.key?.token,tz=venue(s),keys=rows(s,'agentKeys')
 const cafes=[...new Set(rows(s,'staff').map(p=>p.site).filter(Boolean))].sort()
 const grant=`<fieldset><legend>Optional comparison access</legend><label class="check"><input type="checkbox" name="scopes" value="comparison.read"> Allow comparison.read</label><p>Repeated aggregate cost reads can narrow down individual pay. This scope shows alternatives and fairness counts with aggregate USD totals; costs involving fewer than three employees are withheld as small-cell. It also lets the key read cafe forecasts and record a learning proposal for human review. A key cannot save or override forecasts, approve, decline, revert or publish.</p><fieldset><legend>Named cafes (no all-cafes grant)</legend>${cafes.map(site=>`<label class="check"><input type="checkbox" name="cafes" value="${h(site)}"> ${h(site)}</label>`).join('')||'<p>Name a cafe on a staff record before granting comparison access.</p>'}</fieldset><label class="check"><input type="checkbox" name="comparisonConsent"> I understand the repeated aggregate cost disclosure and consent to this scope for the selected cafes.</label><label class="check" style="min-height:44px"><input type="checkbox" name="companyAgents" style="min-width:24px;min-height:24px"> Also allow signed company agents sponsored by this owner to use this grant for these cafes. Revoking or expiring this credential removes that access.</label></fieldset>`
 const reads=rows(s,'events').filter(e=>e.action==='comparison.read')
 const activity=s.actor.role==='owner'?card('Comparison read activity',reads.length?`<ul>${reads.map(e=>{let subject:any={};try{subject=JSON.parse(e.entityId)}catch{}const key=keys.find(k=>k.id===subject.keyId);return `<li>${h(key?.label??subject.keyId)} · ${h(subject.site)} · ${h(subject.kind==='demand'?`forecast ${subject.date}`:subject.kind==='learning'?`learning ${subject.weeks} weeks`:`week ${subject.week}`)} · ${moment(e.at,tz)}</li>`}).join('')}</ul>`:empty('No scoped comparison reads yet.')):''

 return `${titleRow('Agent access',s,now)}<p><a href="/agents" style="display:inline-flex;align-items:center;min-height:44px">Company policy, Pause, reviews and audit</a></p><p class="lede">An agent you give a key to can prepare schedule drafts, timesheets and payroll batches. A person publishes, approves and exports.</p>${token?card('Copy this credential now',`<p>This token is shown once. Store it somewhere safe.</p><pre class="credential">${h(token)}</pre>`):''}${card('Create a credential',form('agent.create','agent',hidden('requestId',crypto.randomUUID())+field('label','Credential label','','text','required maxlength="80"')+grant,'Create agent credential','','primary'))}${card('Credentials',keys.length?`<table class="list stack"><thead><tr><th>Label</th><th>Expires</th><th>Status</th><th><span class="sr-only">Revoke</span></th></tr></thead><tbody>${keys.map(k=>`<tr><td>${h(k.label)}<small><code>${h(k.id)}</code></small><small>${h((k.scopes??[]).join(', ')||'Preparation only')} ${h((k.cafes??[]).join(', '))}</small></td><td>${moment(new Date(k.expiresAt).toISOString(),tz)}</td><td>${status(k.revokedAt||k.revoked_at?'Revoked':k.expiresAt<=Date.now()?'Expired':'Active')}</td><td>${!k.revokedAt&&!k.revoked_at?form('agent.revoke','agent',hidden('id',k.id),'Revoke','','secondary small'):''}</td></tr>`).join('')}</tbody></table>`:empty('No agent credentials. Create one when an agent needs delegated access.'))}${activity}${commandDocs()}`
}

/** Narrow partner credentials live with the owner's other installation settings. */
export function partnerSettings(s:any,extras:any) {
 if(s.actor.role!=='owner')return ''
 const token=outcome(extras)?.token
 const cafes=[...new Set(rows(s,'staff').filter(p=>p.active&&!p.erasedAt).map(p=>p.site).filter(Boolean))].sort(),keys=rows(s,'partnerKeys')
 const choices=`<label>Cafe<select aria-label="Cafe" name="site" required><option value="">Choose a cafe</option>${cafes.map(site=>`<option value="${h(site)}">${h(site)}</option>`).join('')}</select></label>`
 const create=form('partner.create','settings',hidden('requestId',crypto.randomUUID())+field('label','Partner credential label','','text','required maxlength="80"')+choices,'Create partner credential','','primary')
 const list=keys.length?`<table class="list stack"><thead><tr><th>Partner</th><th>Expires</th><th>Status</th><th>Actions</th></tr></thead><tbody>${keys.map(k=>`<tr><td>${h(k.label)}<small>${h(k.site)} · ${h(k.apiVersion)} · roster drafts only</small></td><td>${moment(new Date(k.expiresAt).toISOString(),venue(s))}</td><td>${status(k.revokedAt?'Revoked':k.expiresAt<=Date.now()?'Expired':'Active')}</td><td><div class="row-actions">${!k.revokedAt?form('partner.rotate','settings',hidden('id',k.id)+hidden('requestId',crypto.randomUUID()),'Rotate credential','','secondary small')+form('partner.revoke','settings',hidden('id',k.id),'Revoke credential','','secondary small'):''}</div></td></tr>`).join('')}</tbody></table>`:empty('No partner credentials yet.')
 return card('Partner Access',`<h3>Partner roster API</h3><p>A v1 credential prepares roster drafts for one named cafe. It cannot publish, prepare time or payroll, or read contacts and wages. A human reviews and publishes separately. Credentials expire after 30 days. Rotation immediately revokes the old credential.</p>${token?`<p>Copy this credential now. It is shown once.</p><pre class="credential">${h(token)}</pre>`:''}${create}${list}${webhookSettings(s,extras,cafes)}`,'','partner-access')
}
