import {siteOf} from './team'
import {unbase64} from './payxlsx'
import {payrollInputCommand,payrollInputLines,makeUpLines} from './payinputs'
import {classifiedLines} from './payclassification'
import {templateCommand,templateSnapshot,mappedFile,mappedWorkbook,reviewedFile} from './paytemplates'
import {sickLines} from './sick'
import {differentialLines} from './differentials'
// Willow payroll's reviewed file + immutable SHA + unique source claims.
// Each correction exports only the signed difference from prior claimed time.
import {type Actor,type Context,type Row,type State,keys,text,need,prepare,manager,staff,get,exact,put,sha,canonical} from './model'
import {payrollPasskeyRequired} from './settings'
import {allowed,restricted} from './access'
import {premiumLines,arrivalLines} from './premiums'
import {holidayLines,nonWorkLines} from './holiday-pay'
import {priced} from './workforce'
import {regularLines} from './segmentpay'
import {provisional} from './closerules'
import {overtimeInputs} from './payschedules'
import {heldByPeriod} from './periods'
import {payrollTimesheets} from './payroll-selection'
function cell(value:unknown,numeric=false) { let s=String(value??'');if(!numeric&&/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s }
// pay_code: "regular" is net worked time; "meal premium" and "rest premium" are BREAK-001 premium inputs
// (minutes of premium pay at the regular rate, not worked time), exported as signed differences like hours.
export function csv(lines:Row[]|any[]) {
 const sick=lines.some(l=>l.sickLine)
 const differential=lines.some(l=>l.differentialLine)
 const holiday=lines.some(l=>l.holidayLine),premium=lines.some(l=>l.premiumLine)
 const traced=lines.some(l=>l.overtimeKey)
 const segmented=lines.some(l=>l.area!==undefined)
 return 'payroll_id,time_id,revision,start_utc,end_utc,minutes,hours,corrects,pay_code'+(segmented?',job_id,work_area,location,source_start_utc,source_end_utc':'')+(traced?',workweek_start,pay_period_id,source_period_starts,premium_multiplier,adjustment_label':'')+(premium?',premium_earnings_cents,premium_rule_id,premium_rule_revision,premium_source_ids':'')+(sick?',leave_earnings_cents,leave_balance_minutes,leave_policy_id,leave_rule_version':'')+(differential?',differential_cents,differential_rule_id,differential_rule_revision':'')+(holiday?',earnings_cents,premium_rate_cents,holiday_date,holiday_rule_revision':'')+'\r\n'+lines.map(l=>[cell(l.payrollId),cell(l.timeId),cell(l.revision,true),cell(l.start),cell(l.end),cell(l.minutes,true),cell((l.minutes/60).toFixed(4),true),cell(l.corrects),cell(l.payCode??'regular'),...(segmented?[cell(l.job),cell(l.area),cell(l.site),cell(l.sourceStart??l.start),cell(l.sourceEnd??l.end)]:[]),...(traced?[cell(l.trace?.week),cell(l.trace?.targetPeriodId),cell(l.trace?.sourcePeriods?.join(';')),cell(l.multiplier??'',true),cell(l.label)]:[]),...(premium?[cell(l.premiumLine?l.costCents:'',true),cell(l.premiumLine?l.ruleId:''),cell(l.premiumLine?l.ruleRevision:''),cell(l.premiumLine?(l.trace?.sources??[]).map((x:any)=>x.id+':'+x.revision).join(';'):'')]:[]),...(sick?[cell(l.sickLine?l.costCents:'',true),cell(l.sickLine?l.balanceMinutes:'',true),cell(l.sickLine?l.policyId:''),cell(l.sickLine?l.presetVersion:'')]:[]),...(differential?[cell(l.differentialLine?l.costCents:'',true),cell(l.differentialLine?l.ruleId:''),cell(l.differentialLine?l.ruleRevision:'',true)]:[]),...(holiday?[cell(l.costCents??'',true),cell(l.unitCents??l.rateCents??'',true),cell(l.date),cell(l.ruleRevision??'',true)]:[])].join(',')).join('\r\n')+'\r\n'
}
/** Premium minutes already exported for a timesheet's lineage, by pay code. */
const exportedPremium=(c:Context,rootId:string,code:string)=>c.s.batches.filter(b=>b.status==='exported'||b.status==='acknowledged').flatMap(b=>b.lines).filter((l:any)=>l.rootId===rootId&&l.payCode===code).reduce((n:number,l:any)=>n+l.minutes,0)
/** BREAK-001: each premium code's difference from what this lineage already exported. */
function breakPremiumLines(c:Context,t:Row,base:Record<string,any>) {
 const codes=['meal premium','rest premium']
 return codes.map(code=>({...base,payCode:code,minutes:(t.premiums??[]).filter((p:any)=>p.code===code).reduce((n:number,p:any)=>n+p.minutes,0)-exportedPremium(c,t.rootId,code)})).filter(l=>l.minutes!==0)
}
function payrollSourceAllowed(s:State,a:Actor,line:Record<string,any>) {
 const site=siteOf(s,line)
 if(restricted(s,a))return allowed(s,a,'payroll.export',site,line.staffId)&&allowed(s,a,'wages.view',site,line.staffId)
 return a.role==='manager'&&site===(s.staff.find(person=>person.id===a.staffId)?.site??'')
}

export function canEnrollPayrollPasskey(s:State,a:Actor) {
 if(!a.staffId||a.role==='owner'||a.role==='agent')return false
 if(!restricted(s,a))return a.role==='manager'
 return s.accessgrants.some(grant=>grant.staffId===a.staffId&&
  allowed(s,a,'payroll.export',grant.site)&&allowed(s,a,'wages.view',grant.site))
}

export function payrollBatchAllowed(s:State,a:Actor,batch:Row) {
 return a.role==='owner'||!batch.exportTemplate&&batch.lines.length>0&&
  batch.lines.every((line:any)=>!line.sickLine&&payrollSourceAllowed(s,a,line))
}

export function payrollExportDraft(s:State,a:Actor,p:Record<string,unknown>) {
 keys(p,['id','revision'])
 const batch=get(s,'batches',p.id)
 need(payrollBatchAllowed(s,a,batch),'Payroll export permission required for this batch',403)
 exact(batch,p);need(batch.status==='draft','Batch already exported',409)
 return batch
}

export async function payroll(c:Context,name:string,p:Record<string,any>) {
 const inputResult=payrollInputCommand(c,name,p);if(inputResult!==undefined)return inputResult
 const templateResult=templateCommand(c,name,p);if(templateResult!==undefined)return templateResult
 if(name==='payroll.prepare') {
  prepare(c.a);keys(p,['ids','templateId']);need(p.ids===undefined||(Array.isArray(p.ids)&&p.ids.length>0&&p.ids.length<=500),'Provide 1–500 timesheet IDs')
  const exportTemplate=p.templateId?templateSnapshot(c,p.templateId):undefined
  const ids=p.ids?.map((v:unknown)=>text(v,'time ID'));if(ids)need(new Set(ids).size===ids.length,'Duplicate timesheet IDs')
  // TIME-004: time in an open defined pay period waits for the period's lock.
  const nativeManager=c.a.role==='manager'&&!restricted(c.s,c.a)
  const inScope=(line:Record<string,any>)=>!nativeManager||payrollSourceAllowed(c.s,c.a,line)
  if(ids)need(c.s.timesheets.filter(t=>ids.includes(t.id)).every(inScope),'Payroll export permission required for this time',403)
  const available=payrollTimesheets(c.s,ids)
  const unclaimed=available.unclaimed.filter(inScope),selected=available.selected.filter(inScope)
  if(ids)for(const id of ids)need(selected.some(t=>t.id===id),unclaimed.some(t=>t.id===id)?'Selected time is in an open pay period; lock the period first':'Selected time is not approved or is already exported',409)
  // TIME-007: a provisionally closed punch is never exported; it is listed as held until confirmed or corrected and approved.
  const canSeeHeld=(line:Record<string,any>)=>c.a.role!=='manager'||payrollSourceAllowed(c.s,c.a,line)
  const held=[...c.s.clocks.filter(k=>canSeeHeld(k)&&provisional(c.s,k,c.now)).map(k=>({clockId:k.id,staffId:k.staffId,start:k.start,reason:'provisional close'})),...unclaimed.filter(t=>canSeeHeld(t)&&heldByPeriod(c.s,t)).map(t=>({timeId:t.id,staffId:t.staffId,start:t.start,reason:'pay period open'}))]
  const nonwork=[...(c.a.role==='owner'?sickLines(c):[]),...nonWorkLines(c),...arrivalLines(c),...(exportTemplate?[...payrollInputLines(c),...makeUpLines(c)]:[])].filter(inScope),adjustments=(await overtimeInputs(c)).filter(inScope)
  for(const l of adjustments)need(staff(c,l.staffId).payroll_id,'Set the staff payroll ID first',409)
  need((selected.length>0||adjustments.length>0||nonwork.length>0)&&selected.length<=500,`No approved unexported time, or too many entries${held.length?`; ${held.length} provisionally closed punch${held.length===1?'':'es'} held until confirmed`:''}`,409)
  const lines=selected.flatMap((t:Row)=>{const person=staff(c,t.staffId);need(person.payroll_id,'Set the staff payroll ID first',409);const base={timeId:t.id,revision:t.revision,site:siteOf(c.s,t),staffId:t.staffId,payrollId:person.payroll_id,start:t.start,end:t.end,sourceStart:t.start,sourceEnd:t.end,corrects:t.corrects,rootId:t.rootId,rateBasis:priced(c.s,t.staffId,t)};return [...regularLines(c,t,base),...breakPremiumLines(c,t,base),...holidayLines(c,t,base),...premiumLines(c,t,base),...differentialLines(c,t,base)]})
  for(const l of nonwork)need(l.payrollId,'Set the staff payroll ID first',409)
  lines.push(...adjustments,...nonwork)
  need(lines.every(inScope),'Payroll export permission required for these sources',403)
  const classificationLines=exportTemplate?.classification==='policy'?classifiedLines(c,lines,exportTemplate):undefined
  if(!classificationLines)need(!lines.some((l:any)=>!l.payCode&&c.s.batches.some(b=>['exported','acknowledged'].includes(b.status)&&(b.classificationLines??[]).some((x:any)=>x.classifiedWorked&&x.rootId===l.rootId))),'Use a policy-classified template for corrections to classified payroll',409)
  const r=put(c,'batches',{status:'draft',lines,held,...(exportTemplate?{exportTemplate}:{}),...(classificationLines?{classificationLines}:{}),...(exportTemplate?.format==='xlsx'?{fileBase64:mappedWorkbook(c,classificationLines??lines,exportTemplate)}:{}),csvPreview:exportTemplate?mappedFile(c,classificationLines??lines,exportTemplate):csv(lines),preparedBy:c.a.id,preparedAt:c.now})
  return {...r,approvalRequired:'payroll.export',approval:{id:r.id,revision:r.revision}}
 }
 if(name==='payroll.export') {
  manager(c.a);const b=payrollExportDraft(c.s,c.a,p)
  if(c.a.role!=='owner'&&payrollPasskeyRequired(c.s)) {
   need(c.a.staffId&&c.verifyPayrollPasskey,'Verify this payroll batch with your registered passkey before exporting.',403)
   await c.verifyPayrollPasskey(b.id,b.revision,c.a.staffId)
  }
  const checked=new Set<string>(),adjustments=await overtimeInputs(c)
  for(const line of b.lines) {
   if(line.payInputId){need(c.a.role==='owner'&&payrollInputLines(c).some(l=>canonical(l)===canonical(line)),'Employer-approved payroll input changed; prepare again',409);continue}
   if(line.makeupKey){need(c.a.role==='owner'&&makeUpLines(c).some(l=>canonical(l)===canonical(line)),'Tip make-up sources changed; prepare again',409);continue}
   if(line.sickUseId){need(sickLines(c).some(l=>canonical(l)===canonical(line)),'Paid-leave sources changed; prepare again',409);continue}
   if(line.arrivalPremiumId){need(arrivalLines(c).some(l=>l.arrivalPremiumId===line.arrivalPremiumId&&canonical(l)===canonical(line)),'Arrival premium sources changed; prepare again',409);continue}
   if(line.holidayPayId){const current=nonWorkLines(c).find(l=>l.holidayPayId===line.holidayPayId);need(current&&canonical(current)===canonical(line),'Holiday pay sources, period or payroll identity changed; prepare again',409);const r=get(c.s,'holidaypay',line.holidayPayId);put(c,'holidaypay',{...r,batchId:b.id},r);continue}
   if(line.overtimeKey){need(staff(c,line.staffId).payroll_id===line.payrollId,'Reviewed payroll identity changed; prepare a new batch',409);need(adjustments.some(l=>l.overtimeKey===line.overtimeKey&&l.minutes===line.minutes&&l.sourceDigest===line.sourceDigest),'Workweek overtime sources or destination changed; prepare a new batch',409);continue}
   const t=get(c.s,'timesheets',line.timeId),person=staff(c,line.staffId)
   need(t.status==='approved'&&t.revision===line.revision&&person.payroll_id===line.payrollId,'Reviewed payroll sources changed; prepare a new batch',409)
   need(!heldByPeriod(c.s,t),'This time\'s pay period was reopened; lock it before exporting',409)
   // A premium line rides on its timesheet's regular line, which claims the revision.
   if(line.differentialLine){need(differentialLines(c,t,{timeId:t.id,revision:t.revision,staffId:t.staffId,payrollId:person.payroll_id,start:t.start,end:t.end,sourceStart:t.start,sourceEnd:t.end,corrects:t.corrects,rootId:t.rootId,rateBasis:priced(c.s,t.staffId,t)}).some(l=>canonical(l)===canonical(line)),'Differential sources changed; prepare again',409);continue}
   if(line.premiumLine){need(premiumLines(c,t,{timeId:t.id,revision:t.revision,staffId:t.staffId,payrollId:person.payroll_id,start:t.start,end:t.end,sourceStart:t.start,sourceEnd:t.end,corrects:t.corrects,rootId:t.rootId,rateBasis:priced(c.s,t.staffId,t)}).some(l=>canonical(l)===canonical(line)),'Premium decision or sources changed; prepare again',409);continue}
   if(line.holidayLine){need(holidayLines(c,t,{timeId:t.id,revision:t.revision,staffId:t.staffId,payrollId:person.payroll_id,start:t.start,end:t.end,sourceStart:t.start,sourceEnd:t.end,corrects:t.corrects,rootId:t.rootId,rateBasis:priced(c.s,t.staffId,t)}).some(l=>canonical(l)===canonical(line)),'Holiday premium inputs changed; prepare a new batch',409);continue}
   if(line.payCode){need(breakPremiumLines(c,t,{}).some(l=>l.payCode===line.payCode&&l.minutes===line.minutes),'Premium inputs changed; prepare a new batch',409);continue}
   premiumLines(c,t,{})
   if(checked.has(t.id))continue
   checked.add(t.id)
   need(!c.s.claims.some(cl=>cl.time_id===t.id&&cl.time_revision===t.revision),'Time revision already claimed by another export',409)
   // A later correction preparation must be decided before exporting its source.
   need(!c.s.timesheets.some(x=>x.corrects===t.id),'A correction is awaiting approval; prepare payroll after its decision',409)
   const prior=c.s.claims.filter(cl=>cl.root_id===t.rootId).reduce((n,cl)=>n+cl.minutes,0)
   need(b.lines.filter((l:any)=>l.timeId===t.id&&!l.payCode).reduce((n:number,l:any)=>n+l.minutes,0)===t.minutes-prior&&JSON.stringify(b.lines.filter((l:any)=>l.timeId===t.id&&!l.payCode).map((l:any)=>[l.job,l.area,l.site,l.minutes]))===JSON.stringify(regularLines(c,t,line).map(l=>[l.job,l.area,l.site,l.minutes])),'Correction delta changed; prepare a new batch',409)
   c.sql.push(c.db.prepare('INSERT INTO l_payroll_claims(time_id,time_revision,batch_id,root_id,minutes) VALUES(?,?,?,?,?)').bind(t.id,t.revision,b.id,t.rootId,t.minutes-prior))
  }
  if(b.classificationLines)need(canonical(classifiedLines(c,b.lines,b.exportTemplate))===canonical(b.classificationLines),'Classified policy or source revisions changed; prepare again',409)
  need((reviewedFile(c,b)??csv(b.lines))===b.csvPreview,'Reviewed file changed',409)
  if(b.fileBase64)need(mappedWorkbook(c,b.classificationLines??b.lines,b.exportTemplate)===b.fileBase64,'Reviewed workbook changed',409)
  return put(c,'batches',{...b,status:'exported',csv:b.csvPreview,sha256:await sha(b.fileBase64?unbase64(b.fileBase64):b.csvPreview),exportedBy:c.a.id,exportedAt:c.now},b)
 }
 if(name==='payroll.acknowledge') {
  manager(c.a);keys(p,['id','revision','reference']);const b=get(c.s,'batches',p.id);need(payrollBatchAllowed(c.s,c.a,b),'Payroll export permission required for this batch',403);exact(b,p);need(b.status==='exported','Only exported payroll can be acknowledged',409)
  return put(c,'batches',{...b,status:'acknowledged',reference:text(p.reference,'reference',120),acknowledgedBy:c.a.id,acknowledgedAt:c.now},b)
 }
 return undefined
}
