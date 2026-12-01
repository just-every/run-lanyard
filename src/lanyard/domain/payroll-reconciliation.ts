import type {Row,State} from './model'
import type {ReportRow} from './reports'
import {regularLineDeltas} from './segmentpay'
import {localDate} from './settings'
import {siteOf} from './team'

export const payrollReconciliationKind='payroll-reconciliation'
type Filters={from:string;through:string;site:string|null;job:string|null;person:string|null}
type TimeSource={timeId:string;timeRevision:number;minutes:number}
type ClaimSource=TimeSource&{batchId:string;batchRevision:number}
type WorkLine={job?:string;site?:string;minutes:number}
export type PayrollReconciliationDetail=Filters&{
 approvedMinutes:number;exportedMinutes:number;balanceMinutes:number;pendingMinutes:number;adjustmentMinutes:number
 approvedSources:TimeSource[];claims:ClaimSource[]
}

export function payrollReconciliation(s:State,filters:Filters):ReportRow[] {
 const {from,through,site,job,person}=filters
 const scoped=site!==null||Boolean(job)
 const inScope=(line:Pick<WorkLine,'site'|'job'>)=>(site===null||(line.site??'')===site)&&(!job||line.job===job)
 const times=new Map(s.timesheets.filter(t=>!person||t.staffId===person).map(t=>[t.id,t]))
 const inPeriod=new Set([...times.values()].filter(t=>{
  const date=localDate(t.start,s.timezone)
  return date>=from&&date<=through
 }).map(t=>t.id))
 const people=new Map<string,PayrollReconciliationDetail>()
 function employee(id:string) {
  let detail=people.get(id)
  if(!detail){
   detail={...filters,approvedMinutes:0,exportedMinutes:0,balanceMinutes:0,pendingMinutes:0,adjustmentMinutes:0,approvedSources:[],claims:[]}
   people.set(id,detail)
  }
  return detail
 }

 const batches=new Map(s.batches.filter(b=>['exported','acknowledged'].includes(b.status)).map(b=>[b.id,b]))
 const priorLines=new Map<string,(WorkLine&{timeId:string;revision:number})[]>()
 if(scoped)for(const batch of batches.values())for(const line of batch.lines){
  if(line.payCode||!times.has(line.timeId))continue
  const previous=priorLines.get(line.rootId)??[]
  previous.push(line)
  priorLines.set(line.rootId,previous)
 }
 const claimedMinutes=new Map<string,number>()
 const sourceScope=(line:WorkLine,t:Row)=>inScope({site:line.site??t.site??siteOf(s,t),job:line.job??t.job})
 for(const claim of s.claims){
  const t=times.get(claim.time_id),batch=batches.get(claim.batch_id)
  if(!t||!batch)continue
  claimedMinutes.set(claim.root_id,(claimedMinutes.get(claim.root_id)??0)+claim.minutes)
  if(!inPeriod.has(t.id))continue
  let minutes=claim.minutes
  if(scoped){
   const lines=priorLines.get(claim.root_id)??[]
   const matching=lines.filter(line=>line.timeId===t.id&&line.revision===claim.time_revision&&sourceScope(line,t))
   if(!matching.length)continue
   minutes=matching.reduce((n,line)=>n+line.minutes,0)
  }
  const detail=employee(t.staffId)
  detail.exportedMinutes+=minutes
  // Acknowledging an exported batch advances its revision exactly once.
  detail.claims.push({timeId:t.id,timeRevision:claim.time_revision,batchId:batch.id,batchRevision:batch.revision-(batch.status==='acknowledged'?1:0),minutes})
 }

 for(const t of times.values()){
  if(t.status!=='approved'||!inPeriod.has(t.id))continue
  const cafe=t.site??siteOf(s,t)
  const work:WorkLine[]=t.workSegments?.length?t.workSegments:[{site:cafe,job:t.job,minutes:t.minutes}]
  const matching=work.filter(inScope)
  if(matching.length){
   const detail=employee(t.staffId),minutes=matching.reduce((n,line)=>n+line.minutes,0)
   detail.approvedSources.push({timeId:t.id,timeRevision:t.revision,minutes})
   detail.approvedMinutes+=minutes
  }
  // The next signed export uses the whole lineage, even when the prior
  // claim falls outside the selected dates, cafe or job.
  const root=t.rootId||t.id
  let pending=t.minutes-(claimedMinutes.get(root)??0)
  if(scoped){
   const lines=regularLineDeltas(t,{site:siteOf(s,t)},priorLines.get(root)??[],pending)
   pending=lines.filter(line=>sourceScope(line,t)).reduce((n,line)=>n+line.minutes,0)
  }
  if(pending){
   const detail=employee(t.staffId)
   detail.pendingMinutes+=pending
   detail.adjustmentMinutes+=Math.min(0,pending)
  }
 }
 return [...people].map(([staffId,detail])=>{
  const balance=detail.approvedMinutes-detail.exportedMinutes
  detail.balanceMinutes=balance
  const status=detail.adjustmentMinutes<0?'Adjustment due':balance!==detail.pendingMinutes?'Source allocation difference':balance>0?'Minutes remaining':'Balanced'
  return {kind:payrollReconciliationKind,date:from,site:site??'',job:job??'',staffId,sourceId:staffId,revision:s.version,status,minutes:balance,overtimeMinutes:null,amountCents:null,incomplete:false,detail:JSON.stringify(detail)}
 })
}
