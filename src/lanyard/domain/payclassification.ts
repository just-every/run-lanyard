// PAY-001: an opt-in classified ledger retains policy, rate and source identity.
import {type Context,type Row,canonical,need,staff} from './model'
import {policyClassification,policyOn} from './policy'
import {covered} from './policy-coverage'
import {groupOn,overtimeDestination,payPieces,payRange,workweek} from './payschedules'
import {instantAt,localDate} from './settings'
import {periodOf,heldByPeriod} from './periods'
import {dayAfter} from './aca'
import {setupOn as tipCreditOn} from './tipcredit'
const key=(r:any)=>canonical([r.rootId,r.job,r.area,r.site,r.date,r.earningCode,r.rateCents,r.workflow])
const weekKey=(staffId:string,week:string)=>staffId+'|'+week

function mixedRatePremium(c:Context,report:ReturnType<typeof policyClassification>,current:Map<string,Row>,prior:any[]){
 const {staffId,week,end,parts,minutes,overtimeMinutes,doubleMinutes,weightedRateCents}=report
 need(!overtimeMinutes||weightedRateCents!==null,'Mixed-rate overtime needs retained job rates for every worked minute',409)
 need(overtimeMinutes===Math.max(0,minutes-2400)&&!doubleMinutes&&parts.every(p=>!p.dailyOvertimeMinutes&&(!overtimeMinutes||covered(policyOn(c.s,p.site,p.date),staffId,'federalOvertime'))),'Mixed-rate overtime is supported only for federal weekly overtime; review other overtime separately',409)
 const sources=parts.map(p=>current.get(p.timeId))
 need(!overtimeMinutes||(!sources.some(t=>t?.differentialBasis?.some((p:any)=>workweek(c.s,staffId,p.date)===week&&p.minutes&&p.additions.some((a:any)=>a.unitCents!==0)))&&
  !parts.some(p=>tipCreditOn(c.s,p.site,p.date)?.tippedJobs.includes(p.job))),
 'Mixed-rate overtime with differentials or tip credits needs reviewed regular-rate treatment',409)
 const rateMinutes=parts.reduce((sum,p)=>sum+p.minutes*p.cents,0)
 const totalCents=minutes?Math.round(rateMinutes*overtimeMinutes/(minutes*120)):0
 const costCents=totalCents-prior.reduce((sum,l)=>sum+l.costCents,0)
 if(prior.length&&!costCents)return undefined
 const group=groupOn(c.s,staffId,end)
 const destination=group?overtimeDestination(c.s,group,end):c.s.periods.find(p=>!p.groupId&&p.start<=end&&end<=p.end)
 need(!group||destination?.status==='locked','Lock the workweek-end pay period or its next adjustment period before exporting the weekly premium',409)
 const sourcePeriods=[...new Set(parts.flatMap(p=>{
  const t=current.get(p.timeId)!
  const period=group?payRange(group,p.date).start:periodOf(c.s,t)?.start
  return period?[period]:[]
 }))]
 return {weightedOvertime:true,staffId,payrollId:staff(c,staffId).payroll_id,workflow:'W-2',week,date:end,
  start:instantAt(week,'00:00',c.s.timezone),end:instantAt(dayAfter(end),'00:00',c.s.timezone),periodId:destination?.id??'',
  earningCode:'weekly overtime premium',minutes:0,premiumMinutes:overtimeMinutes-prior.reduce((sum,l)=>sum+l.premiumMinutes,0),
  rateCents:weightedRateCents===null?'':Math.round(weightedRateCents),multiplier:.5,costCents,premiumAdjustment:prior.length>0,
  trace:{sourcePeriods,targetRevision:destination?.revision??null,sources:parts.map(p=>({
   timeId:p.timeId,revision:current.get(p.timeId)!.revision,date:p.date,job:p.job,site:p.site,area:p.area??'',minutes:p.minutes,
   rateCents:p.cents,rateReference:p.rateReference??null,policyRefs:p.rules
  }))}}
}

export function classifiedLines(c:Context,lines:any[],template:Row){
 const selected=lines.filter(l=>!l.payCode&&!l.overtimeKey),people=new Set(selected.map(l=>l.staffId))
 for(const l of selected)need(['W-2','1099'].includes(template.employees[l.staffId]?.workflow),'Worker classification is unclassified; owner review is required before output',409)
 const exported=c.s.batches.filter(b=>['exported','acknowledged'].includes(b.status))
 const past=exported.flatMap(b=>b.classificationLines??[]).filter(l=>people.has(l.staffId))
 const selectedIds=new Set(selected.map(l=>l.timeId)),selectedRoots=new Set(selected.map(l=>l.rootId))
 const current=new Map(c.s.timesheets.filter(t=>t.status==='approved'&&people.has(t.staffId)).map(t=>[t.id,t]))
 const affected=new Set<string>()
 for(const t of current.values())if(selectedIds.has(t.id))for(const p of payPieces(c.s,t))affected.add(weekKey(t.staffId,workweek(c.s,t.staffId,p.date)))
 for(const l of past)if(l.classifiedWorked&&selectedRoots.has(l.rootId))affected.add(weekKey(l.staffId,l.week))
 const prior=past.filter(l=>affected.has(weekKey(l.staffId,l.week)))
 const pastWorked=prior.filter(l=>l.classifiedWorked),pastPremiums=prior.filter(l=>l.weightedOvertime)
 const roots=new Set([...selected,...pastWorked].map(l=>l.rootId))
 // Hours-only exports do not establish a provider's applied classifications.
 for(const b of exported)for(const l of b.lines)if(!l.payCode&&roots.has(l.rootId))need(b.classificationLines,'Previously exported hours need reconciliation before classified payroll',409)
 const included=new Set([...selected.map(l=>l.timeId+'|'+l.revision),...c.s.claims.map(cl=>cl.time_id+'|'+cl.time_revision)])
 const includedTime=(t?:Row)=>t&&included.has(t.id+'|'+t.revision)
 const completeWeek='Include all unexported time or corrections in the mixed-rate workweek before preparing payroll'
 const desired:any[]=[],weeks=new Map<string,{report:ReturnType<typeof policyClassification>;separatePremium:boolean;premium?:ReturnType<typeof mixedRatePremium>}>()
 const reviewWeek=(staffId:string,week:string,workflow:string)=>{
  const wk=weekKey(staffId,week),existing=weeks.get(wk)
  if(existing)return existing
  const report=policyClassification(c.s,staffId,week)
  need(report.end<localDate(c.now,c.s.timezone),'Close the complete workweek before classified export',409)
  need(!c.s.timesheets.some(x=>x.staffId===staffId&&!['approved','superseded','rejected'].includes(x.status)&&localDate(x.start,c.s.timezone)<=report.end&&localDate(new Date(Date.parse(x.end)-1).toISOString(),c.s.timezone)>=week),'Workweek has unapproved time; resolve it before classified export',409)
  need(!c.s.clocks.some(x=>x.staffId===staffId&&x.status==='open'&&localDate(x.start,c.s.timezone)<=report.end),'Workweek has an open punch',409)
  need(!report.classificationIncomplete,report.alternateReviews.some(r=>r.reviewRequired)?'Alternative workday inputs need reviewed shortening or substitution evidence before classified export':report.coverage.issues.length?'Policy applicability needs reviewed workweek reconciliation before classified export':'Consecutive-hours overtime needs qualifying recorded meal evidence before classified export',409)
  need(!exported.some(b=>!b.classificationLines&&b.lines.some((l:any)=>l.overtimeKey===wk)),'Legacy overtime premiums need reconciliation before classified payroll',409)
  const previous=pastPremiums.filter(l=>weekKey(l.staffId,l.week)===wk)
  const mixed=(report.overtimeMinutes>0||report.doubleMinutes>0)&&new Set(report.parts.filter(p=>p.minutes).map(p=>p.cents)).size>1
  need(!previous.length||workflow==='W-2','Exported employment workflow cannot be changed implicitly',409)
  const separatePremium=workflow==='W-2'&&(mixed||previous.length>0)
  if(separatePremium){
   const timeIds=new Set(report.parts.map(p=>p.timeId))
   need(!exported.some(b=>!b.classificationLines&&b.lines.some((l:any)=>!l.payCode&&timeIds.has(l.timeId))),'Previously exported hours need reconciliation before classified payroll',409)
   need(report.parts.every(p=>includedTime(current.get(p.timeId))),completeWeek,409)
  }
  const result={report,separatePremium,premium:separatePremium?mixedRatePremium(c,report,current,previous):undefined}
  weeks.set(wk,result)
  return result
 }
 for(const t of current.values()){
  if(!roots.has(t.rootId))continue
  const employee=template.employees[t.staffId];need(employee,'Unmapped employee; update the template',409)
  need(['W-2','1099'].includes(employee.workflow),'Worker classification is unclassified; owner review is required before output',409)
  need(!heldByPeriod(c.s,t),'Classified source period must be locked',409)
  const oldWorkflows=new Set(pastWorked.filter(l=>l.rootId===t.rootId).map(l=>l.workflow))
  need(!oldWorkflows.size||oldWorkflows.has(employee.workflow),'Exported employment workflow cannot be changed implicitly',409)
  need(includedTime(t),'Include all corrections to previously exported time in the selected workweek',409)
  const pieces=payPieces(c.s,t).filter(p=>affected.has(weekKey(t.staffId,workweek(c.s,t.staffId,p.date))))
  const firstPart=desired.length,dates=new Set(pieces.map(p=>p.date))
  for(const on of dates){
   const week=workweek(c.s,t.staffId,on)
   const {report,separatePremium}=reviewWeek(t.staffId,week,employee.workflow)
   for(const p of report.parts.filter((p:any)=>p.timeId===t.id&&p.date===on)){
    const categories=employee.workflow==='1099'||separatePremium?[['regular',p.minutes,1]]:[['regular',p.regularMinutes,1],['overtime',p.overtimeMinutes,1.5],['double time',p.doubleMinutes,2]]
    for(const [earningCode,minutes,multiplier] of categories as [string,number,number][]){if(!minutes)continue
     need(p.cents!==null,'Classified payroll needs retained job rates',409)
     desired.push({classifiedWorked:true,timeId:t.id,revision:t.revision,rootId:t.rootId,staffId:t.staffId,payrollId:staff(c,t.staffId).payroll_id,start:t.start,end:t.end,sourceStart:t.start,sourceEnd:t.end,job:p.job,area:p.area??'',site:p.site,date:p.date,week,periodId:periodOf(c.s,t)?.id??'',earningCode,minutes,rateCents:p.cents,rateReference:p.rateReference,multiplier,costCents:Math.round(minutes*p.cents*multiplier/60),workflow:employee.workflow,policyRefs:p.rules,rateBasis:{...t.rateBasis,job:p.job,site:p.site,segments:[{date:p.date,minutes,cents:p.cents}]}})
    }
   }
  }
  const expectedMinutes=selectedIds.has(t.id)?t.minutes:pieces.reduce((n,p)=>n+p.minutes,0)
  need(desired.slice(firstPart).reduce((n,l)=>n+l.minutes,0)===expectedMinutes,'Classified minutes do not reconcile to approved time',409)
 }
 for(const l of pastPremiums)reviewWeek(l.staffId,l.week,l.workflow)
 const deltas=new Map<string,any>()
 for(const l of desired){const k=key(l),prior=deltas.get(k);if(prior){prior.minutes+=l.minutes;prior.costCents+=l.costCents}else deltas.set(k,{...l})}
 for(const l of pastWorked){
  const k=key(l),prior=deltas.get(k)
  if(prior){prior.minutes-=l.minutes;prior.costCents-=l.costCents}else deltas.set(k,{...l,payrollId:staff(c,l.staffId).payroll_id,minutes:-l.minutes,costCents:-l.costCents})
 }
 const worked=[...deltas.values()].filter(l=>l.minutes||l.costCents)
 const premiums=[...weeks.values()].flatMap(w=>w.premium?[w.premium]:[])
 // PAY-009's half-rate input is already included in the fully classified worked
 // lines. Other approved earning sources remain separate non-work inputs.
 return [...worked,...premiums,...lines.filter(l=>l.payCode&&!l.overtimeKey).map(l=>({...l,earningCode:l.payCode,workflow:template.employees[l.staffId]?.workflow}))]
}
