// PAY-001: an opt-in classified ledger retains policy, rate and source identity.
import {type Context,type Row,canonical,need,staff} from './model'
import {policyClassification,policyOn} from './policy'
import {covered} from './policy-coverage'
import {payPieces,workweek} from './payschedules'
import {instantAt,localDate} from './settings'
import {periodOf,heldByPeriod} from './periods'
import {dayAfter} from './aca'
import {setupOn as tipCreditOn} from './tipcredit'
const key=(r:any)=>canonical([r.rootId,r.job,r.area,r.site,r.date,r.earningCode,r.rateCents,r.workflow])

function mixedRatePremium(c:Context,report:ReturnType<typeof policyClassification>,current:Map<string,Row>){
 const {staffId,week,end,parts,minutes,overtimeMinutes,doubleMinutes,weightedRateCents}=report
 need(weightedRateCents!==null,'Mixed-rate overtime needs retained job rates for every worked minute',409)
 need(overtimeMinutes===minutes-2400&&!doubleMinutes&&parts.every(p=>!p.dailyOvertimeMinutes&&covered(policyOn(c.s,p.site,p.date),staffId,'federalOvertime')),'Mixed-rate overtime is supported only for federal weekly overtime; review other overtime separately',409)
 const sources=parts.map(p=>current.get(p.timeId))
 need(!sources.some(t=>t?.differentialBasis?.some((p:any)=>workweek(c.s,staffId,p.date)===week&&p.minutes&&p.additions.some((a:any)=>a.unitCents!==0)))&&
  !parts.some(p=>tipCreditOn(c.s,p.site,p.date)?.tippedJobs.includes(p.job)),
 'Mixed-rate overtime with differentials or tip credits needs reviewed regular-rate treatment',409)
 const last=parts.findLast(p=>p.overtimeMinutes),time=current.get(last.timeId)!,rateMinutes=parts.reduce((sum,p)=>sum+p.minutes*p.cents,0)
 return {weightedOvertime:true,staffId,payrollId:staff(c,staffId).payroll_id,workflow:'W-2',week,date:end,
  start:instantAt(week,'00:00',c.s.timezone),end:instantAt(dayAfter(end),'00:00',c.s.timezone),periodId:periodOf(c.s,time)?.id??'',
  earningCode:'weekly overtime premium',minutes:0,premiumMinutes:overtimeMinutes,rateCents:Math.round(weightedRateCents),multiplier:.5,
  costCents:Math.round(rateMinutes*overtimeMinutes/(minutes*120)),premiumAdjustment:false}
}

export function classifiedLines(c:Context,lines:any[],template:Row){
 const selected=lines.filter(l=>!l.payCode&&!l.overtimeKey),people=new Set(selected.map(l=>l.staffId))
 for(const l of selected)need(['W-2','1099'].includes(template.employees[l.staffId]?.workflow),'Worker classification is unclassified; owner review is required before output',409)
 const exported=c.s.batches.filter(b=>['exported','acknowledged'].includes(b.status))
 const past=exported.flatMap(b=>b.classificationLines??[]).filter(l=>people.has(l.staffId))
 const pastWorked=past.filter(l=>l.classifiedWorked),pastPremiums=past.filter(l=>l.weightedOvertime)
 const priorWeeks=new Set(pastPremiums.map(l=>l.staffId+'|'+l.week))
 const priorMixedRoots=new Set(pastWorked.filter(l=>priorWeeks.has(l.staffId+'|'+l.week)).map(l=>l.rootId))
 const roots=new Set([...selected,...pastWorked].map(l=>l.rootId))
 // A historical hours-only file cannot establish a provider's applied earning
 // classifications. Refuse an implicit conversion of that external history.
 for(const b of exported)for(const l of b.lines)if(!l.payCode&&roots.has(l.rootId))need(b.classificationLines,'Previously exported hours need reconciliation before classified payroll',409)
 const current=new Map(c.s.timesheets.filter(t=>t.status==='approved'&&roots.has(t.rootId)).map(t=>[t.id,t]))
 const included=new Set([...selected.map(l=>l.timeId+'|'+l.revision),...c.s.claims.map(cl=>cl.time_id+'|'+cl.time_revision)])
 const includedTime=(t?:Row)=>t&&included.has(t.id+'|'+t.revision)
 const completeWeek='Include all unexported time in the mixed-rate workweek before preparing payroll'
 const desired:any[]=[],weeks=new Map<string,{report:ReturnType<typeof policyClassification>;premium?:ReturnType<typeof mixedRatePremium>}>()
 const reviewWeek=(staffId:string,week:string,workflow:string)=>{
  const wk=staffId+'|'+week,existing=weeks.get(wk)
  if(existing)return existing
  const report=policyClassification(c.s,staffId,week)
  need(report.end<localDate(c.now,c.s.timezone),'Close the complete workweek before classified export',409)
  need(!c.s.timesheets.some(x=>x.staffId===staffId&&!['approved','superseded','rejected'].includes(x.status)&&localDate(x.start,c.s.timezone)<=report.end&&localDate(x.end,c.s.timezone)>=week),'Workweek has unapproved time; resolve it before classified export',409)
  need(!c.s.clocks.some(x=>x.staffId===staffId&&!x.end&&localDate(x.start,c.s.timezone)<=report.end),'Workweek has an open punch',409)
  need(!report.classificationIncomplete,report.alternateReviews.some(r=>r.reviewRequired)?'Alternative workday inputs need reviewed shortening or substitution evidence before classified export':report.coverage.issues.length?'Policy applicability needs reviewed workweek reconciliation before classified export':'Consecutive-hours overtime needs qualifying recorded meal evidence before classified export',409)
  need(!exported.some(b=>!b.classificationLines&&b.lines.some((l:any)=>l.overtimeKey===wk)),'Legacy overtime premiums need reconciliation before classified payroll',409)
  const mixed=workflow==='W-2'&&(report.overtimeMinutes||report.doubleMinutes)&&new Set(report.parts.filter(p=>p.minutes).map(p=>p.cents)).size>1
  if(mixed||priorWeeks.has(wk))need(report.parts.every(p=>includedTime(current.get(p.timeId))),completeWeek,409)
  const result={report,premium:mixed?mixedRatePremium(c,report,current):undefined}
  weeks.set(wk,result)
  return result
 }
 for(const t of current.values()){
  const employee=template.employees[t.staffId];need(employee,'Unmapped employee; update the template',409)
  need(['W-2','1099'].includes(employee.workflow),'Worker classification is unclassified; owner review is required before output',409)
  need(!heldByPeriod(c.s,t),'Classified source period must be locked',409)
  const oldWorkflows=new Set(pastWorked.filter(l=>l.rootId===t.rootId).map(l=>l.workflow))
  need(!oldWorkflows.size||oldWorkflows.has(employee.workflow),'Exported employment workflow cannot be changed implicitly',409)
  need(!priorMixedRoots.has(t.rootId)||includedTime(t),completeWeek,409)
  const firstPart=desired.length,dates=new Set(payPieces(c.s,t).map(p=>p.date))
  for(const on of dates){
   const week=workweek(c.s,t.staffId,on),{report,premium}=reviewWeek(t.staffId,week,employee.workflow)
   for(const p of report.parts.filter((p:any)=>p.timeId===t.id&&p.date===on)){
    const categories=employee.workflow==='1099'||premium?[['regular',p.minutes,1]]:[['regular',p.regularMinutes,1],['overtime',p.overtimeMinutes,1.5],['double time',p.doubleMinutes,2]]
    for(const [earningCode,minutes,multiplier] of categories as [string,number,number][]){if(!minutes)continue
     need(p.cents!==null,'Classified payroll needs retained job rates',409)
     desired.push({classifiedWorked:true,timeId:t.id,revision:t.revision,rootId:t.rootId,staffId:t.staffId,payrollId:staff(c,t.staffId).payroll_id,start:t.start,end:t.end,sourceStart:t.start,sourceEnd:t.end,job:p.job,area:p.area??'',site:p.site,date:p.date,week,periodId:periodOf(c.s,t)?.id??'',earningCode,minutes,rateCents:p.cents,rateReference:p.rateReference,multiplier,costCents:Math.round(minutes*p.cents*multiplier/60),workflow:employee.workflow,policyRefs:p.rules,rateBasis:{...t.rateBasis,job:p.job,site:p.site,segments:[{date:p.date,minutes,cents:p.cents}]}})
    }
   }
  }
  need(desired.slice(firstPart).reduce((n,l)=>n+l.minutes,0)===t.minutes,'Classified minutes do not reconcile to approved time',409)
 }
 for(const l of pastPremiums)reviewWeek(l.staffId,l.week,l.workflow)
 const deltas=new Map<string,any>()
 for(const l of desired){const k=key(l),prior=deltas.get(k);if(prior){prior.minutes+=l.minutes;prior.costCents+=l.costCents}else deltas.set(k,{...l})}
 for(const l of pastWorked){
  const k=key(l),prior=deltas.get(k)
  if(prior){prior.minutes-=l.minutes;prior.costCents-=l.costCents}else deltas.set(k,{...l,payrollId:staff(c,l.staffId).payroll_id,minutes:-l.minutes,costCents:-l.costCents})
 }
 const worked=[...deltas.values()].filter(l=>l.minutes||l.costCents)
 // A workweek keeps one premium balance even when a correction moves the
 // overtime to another job or changes the weighted rate.
 const premiums=new Map([...weeks].flatMap(([wk,w])=>w.premium?[[wk,w.premium] as const]:[]))
 for(const l of pastPremiums){
  const wk=l.staffId+'|'+l.week
  const prior=premiums.get(wk)
  if(prior){prior.costCents-=l.costCents;prior.premiumMinutes-=l.premiumMinutes;prior.premiumAdjustment=true}
  else premiums.set(wk,{...l,payrollId:staff(c,l.staffId).payroll_id,costCents:-l.costCents,premiumMinutes:-l.premiumMinutes,premiumAdjustment:true})
 }
 // PAY-009's half-rate input is already included in the fully classified worked
 // lines. Other approved earning sources remain separate non-work inputs.
 return [...worked,...[...premiums.values()].filter(l=>l.costCents),...lines.filter(l=>l.payCode&&!l.overtimeKey).map(l=>({...l,earningCode:l.payCode,workflow:template.employees[l.staffId]?.workflow}))]
}
