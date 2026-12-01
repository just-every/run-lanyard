import {nonWorkCosts} from './labor-nonwork'
// COST-001: native estimates are distinct from approved hours and provider pay.
import {type Actor,type Context,type State,type Row,canonical,instant,keys,manager,need,put,sha,text} from './model'
import {date,dayAfter,mayReadPerson} from './aca'
import {costFacts,workedRows,type CostFact} from './labor-cost-facts'
import {priced} from './workforce'
import {localDate} from './settings'
import {restricted} from './access'

export function burdenOf(forecast?:Row) {
 return {percent:forecast?.burdenPercent??0,perHourCents:forecast?.burdenPerHourCents??0,configured:forecast?.burdenPercent!==undefined||forecast?.burdenPerHourCents!==undefined,forecastId:forecast?.id??null,forecastRevision:forecast?.revision??null}
}
export function costTotals(facts:CostFact[],burden=burdenOf()) {
 const sum=(key:'minutes'|'overtimeMinutes'|'doubleMinutes')=>facts.reduce((n,f)=>n+f[key],0)
 const amount=(key:'wageCents'|'overtimeCents'|'holidayCents'|'differentialCents'|'otherPremiumCents')=>facts.some(f=>f[key]===null)?null:facts.reduce((n,f)=>n+f[key]!,0)
 const wageCents=amount('wageCents'),overtimeCents=amount('overtimeCents'),holidayCents=amount('holidayCents'),differentialCents=amount('differentialCents'),otherPremiumCents=amount('otherPremiumCents'),components=[wageCents,overtimeCents,holidayCents,differentialCents,otherPremiumCents]
 const knownCents=facts.reduce((n,f)=>n+(f.wageCents??0)+(f.overtimeCents??0)+(f.holidayCents??0)+(f.differentialCents??0)+(f.otherPremiumCents??0),0),earningsCents=components.some(v=>v===null)?null:components.reduce<number>((n,v)=>n+v!,0)
 const minutes=sum('minutes'),burdenCents=earningsCents===null?null:Math.round(earningsCents*burden.percent/100+minutes*burden.perHourCents/60)
 return {minutes,wageCents,overtimeMinutes:sum('overtimeMinutes'),doubleMinutes:sum('doubleMinutes'),overtimeCents,holidayCents,differentialCents,otherPremiumCents,burdenCents,totalCents:earningsCents===null?null:earningsCents+burdenCents!,knownCents,unpricedSources:new Set(facts.filter(f=>[f.wageCents,f.overtimeCents,f.holidayCents,f.differentialCents,f.otherPremiumCents].includes(null)).map(f=>f.sourceId)).size,sourceCount:new Set(facts.map(f=>f.sourceId)).size}
}

/** Pure site calculation, also shared by entered-sales ratios and dashboard. */
export function laborCosts(s:State,week:string,site:string,asOf:string,draft=false,reader?:Actor) {
 const roster=s.rosters.find(r=>r.week===week&&r.status===(draft?'draft':'published'))
 const scheduledRows=s.shifts.filter(x=>x.status==='published'&&s.rosters.find(r=>r.id===x.rosterId)?.week!==week||roster&&x.rosterId===roster.id&&x.status===roster.status).map(x=>{const basis=priced(s,x.staffId,x);return {...x,rateBasis:basis,...(basis.workSegments?.length?{workSegments:basis.workSegments}:{})}})
 const visible=(f:CostFact)=>f.site===site&&(!reader||mayReadPerson(s,reader,f.staffId))
 const scheduled=costFacts(s,scheduledRows,week,asOf,true).filter(visible),actual=costFacts(s,workedRows(s,asOf),week,asOf).filter(visible),approved=costFacts(s,workedRows(s,asOf,true),week,asOf).filter(visible)
 const forecast=s.forecasts.find(f=>f.week===week&&(f.site??'')===site),burden=burdenOf(forecast)
 const group=(list:CostFact[])=>costTotals(list,burden)
 const days=Array.from({length:7},(_,i)=>{
  const date=dayAfter(week,i),s=group(scheduled.filter(f=>f.date===date)),a=group(actual.filter(f=>f.date===date)),p=group(approved.filter(f=>f.date===date))
  const forecastCents=forecast?forecast.days[i]*100:null,budgetCents=forecastCents!==null&&forecast?.budgetPercent!=null?Math.round(forecastCents*forecast.budgetPercent/100):null
  return {date,scheduled:s,actual:a,approved:p,forecastCents,budgetCents,overBudget:budgetCents!==null&&s.totalCents!==null?s.totalCents>budgetCents:null}
 })
 const scheduledTotal=group(scheduled),actualTotal=group(actual),approvedTotal=group(approved)
 const jobs=[...new Set([...scheduled,...actual,...approved].map(f=>f.job).concat((forecast?.jobBudgets??[]).map((b:any)=>b.job)))].sort().map(job=>{
  const cap=forecast?.jobBudgets?.find((b:any)=>b.job===job),scheduledJob=group(scheduled.filter(f=>f.job===job)),actualJob=group(actual.filter(f=>f.job===job)),approvedJob=group(approved.filter(f=>f.job===job))
  const exceeded=(total:ReturnType<typeof costTotals>,limit:number|null)=>limit===null||total.totalCents===null?null:total.totalCents>limit
  return {job,name:s.jobs.find(j=>j.id===job)?.name??'No assigned job',scheduled:scheduledJob,actual:actualJob,approved:approvedJob,budgetCents:cap?.weeklyCents??null,overBudget:exceeded(scheduledJob,cap?.weeklyCents??null),actualOverBudget:exceeded(actualJob,cap?.weeklyCents??null),days:Array.from({length:7},(_,i)=>{const on=dayAfter(week,i),total=group(scheduled.filter(f=>f.job===job&&f.date===on)),actualDay=group(actual.filter(f=>f.job===job&&f.date===on)),limit=cap?.days[i]??null;return {date:on,budgetCents:limit,scheduled:total,actual:actualDay,overBudget:exceeded(total,limit),actualOverBudget:exceeded(actualDay,limit)}})}
 })
 const budgetCents=forecast?.budgetPercent!=null?Math.round(forecast.days.reduce((n:number,v:number)=>n+v,0)*forecast.budgetPercent):null
 const tips=(list:CostFact[])=>{
  const timeIds=new Set(list.map(f=>f.sourceId)),roots=new Set(s.timesheets.filter(t=>timeIds.has(t.id)).map(t=>t.rootId||t.id))
  const sources=[...roots].flatMap(id=>{const t=s.timesheets.find(t=>t.id===id),current=s.timesheets.find(t=>timeIds.has(t.id)&&(t.rootId||t.id)===id);if(!t||!current)return [];const first=current.workSegments?.[0]??current,atSite=first.site||s.staff.find(p=>p.id===current.staffId)?.site||'',date=localDate(first.start,s.timezone);if(atSite!==site||date<week||date>dayAfter(week,6))return [];return (t.answers??[]).filter((a:any)=>a.kind==='tips'&&typeof a.value==='number').map((a:any)=>({sourceId:t.id,revision:t.revision,date,site:atSite,questionId:a.questionId,questionRevision:a.version,cents:a.value}))})
  return {declaredCents:sources.length?sources.reduce((n,x)=>n+x.cents,0):null,sources}
 }
 const paidNonWork=nonWorkCosts(s,reader,week,site,asOf,burden),employerCostCents=paidNonWork===null||paidNonWork.totalCents===null||actualTotal.totalCents===null?null:actualTotal.totalCents+paidNonWork.totalCents
 return {paidNonWork,employerCostCents,week,site,asOf,view:draft?'draft':'published',roster:roster?{id:roster.id,revision:roster.revision}:null,burden,scheduled:scheduledTotal,actual:actualTotal,approved:approvedTotal,days,jobs,budgetCents,overBudget:budgetCents!==null&&scheduledTotal.totalCents!==null?scheduledTotal.totalCents>budgetCents:null,variance:{actualMinusScheduledCents:actualTotal.totalCents===null||scheduledTotal.totalCents===null?null:actualTotal.totalCents-scheduledTotal.totalCents,approvedMinusScheduledCents:approvedTotal.totalCents===null||scheduledTotal.totalCents===null?null:approvedTotal.totalCents-scheduledTotal.totalCents,pendingMinutes:actualTotal.minutes-approvedTotal.minutes},tips:{actual:tips(actual),approved:tips(approved),approvedPoolCents:null},facts:{scheduled,actual,approved},providerReconciled:null,issues:[...new Set([...scheduled,...actual,...approved].flatMap(f=>f.issues))],label:'USD estimate from retained job rates and configured policy. Approved means approved time, not paid wages. Provider reconciliation remains unavailable.'}
}

function costScope(s:State,a:Actor,week:string,site:string) {
 manager(a)
 if(a.role==='manager'){
  const person=s.staff.find(p=>p.id===a.staffId)
  need(person?.active&&person.role==='manager'&&!person.erased_at&&!restricted(s,a),'Labor cost access is unavailable',403)
  need(site===(person.site??''),'Not found',404)
 }
 date(week,'week');need(new Date(week+'T00:00:00Z').getUTCDay()===1,'Week must start on Monday')
}

type Overrun={week:string;site:string;job:string;jobName:string;date:string|null;capCents:number;workedCents:number;minutes:number;basis:string;staffIds:string[]}
type OverrunReview=Overrun&{id:string;revision:number;reviewedBy:string;reviewedByName:string;reviewedAt:string;reason:string}
type JobCap={job:string;weeklyCents:number;days:(number|null)[]}

/** One review item per exceeded cap, based on completed work in the venue's week. */
async function workedOverruns(s:State,a:Actor,week:string,site:string,asOf:string) {
 const forecast=s.forecasts.find(f=>f.week===week&&(f.site??'')===site)
 if(!forecast)return []
 const caps:JobCap[]=forecast.jobBudgets??[]
 if(!caps.length)return []
 const facts=costFacts(s,workedRows(s,asOf,false,true),week,asOf).filter(f=>f.site===site)
 const burden=burdenOf(forecast)
 const forecastVersions:Row[]=[...(forecast.versions??[]),forecast]
 return (await Promise.all(caps.flatMap(cap=>{
  const jobFacts=facts.filter(f=>f.job===cap.job)
  const jobName=s.jobs.find(j=>j.id===cap.job)?.name??'No assigned job'
  const jobCaps=forecastVersions.map(f=>(f.jobBudgets as JobCap[]|undefined)?.find(b=>b.job===cap.job))
  const periods=[{date:null,capCents:cap.weeklyCents,day:null},...cap.days.map((capCents,day)=>({date:dayAfter(week,day),capCents,day}))]
  return periods.map(async period=>{
   if(period.capCents===null)return
   const sources=period.date?jobFacts.filter(f=>f.date===period.date):jobFacts
   if(!sources.every(f=>mayReadPerson(s,a,f.staffId)))return
   const {totalCents,minutes}=costTotals(sources,burden)
   if(!minutes||totalCents===null||totalCents<=period.capCents)return
   const overrun={week,site,job:cap.job,date:period.date,capCents:period.capCents,workedCents:totalCents,minutes}
   const staffIds=[...new Set(sources.map(f=>f.staffId))]
   const revisions=[...new Set(sources.map(f=>canonical([f.sourceId,f.revision])))].sort()
   // A reinstated cap needs a new decision. Preserve earlier receipts for caps
   // that have stayed in effect, including through unrelated forecast edits.
   const values=jobCaps.map(b=>period.day===null?b?.weeklyCents:b?.days[period.day])
   const run=values.findLastIndex(value=>value!==period.capCents)+1
   const capRevision=values.slice(0,run).includes(period.capCents)?forecastVersions[run].revision:undefined
   const basis=await sha(canonical({overrun,revisions,...(capRevision===undefined?{}:{capRevision})}))
   return {...overrun,jobName,staffIds,basis} satisfies Overrun
  })
 }))).filter((item):item is Overrun=>item!==undefined)
}

export async function laborCostReport(s:State,a:Actor,week:string,site:string,asOf:string,draft=false) {
 costScope(s,a,week,site)
 asOf=instant(asOf,'as of');need(Date.parse(asOf)<=Date.now(),'Cost estimates cannot observe future work')
 const overruns=await workedOverruns(s,a,week,site,asOf)
 const reviews=(s.laboroverrunreviews as OverrunReview[])
  .filter(r=>r.week===week&&r.site===site&&r.reviewedAt<=asOf&&r.staffIds.every(id=>mayReadPerson(s,a,id)))
  .sort((x,y)=>y.reviewedAt.localeCompare(x.reviewedAt))
 const byBasis=new Map(reviews.map(r=>[r.basis,publicReview(r)]))
 const current=new Set(overruns.map(r=>r.basis))
 return {...laborCosts(s,week,site,asOf,draft,a),
  overruns:overruns.map(({staffIds,...item})=>({...item,review:byBasis.get(item.basis)??null})),
  previousOverrunReviews:reviews.filter(r=>!current.has(r.basis)).map(publicReview)}
}

const publicReview=({staffIds,...review}:OverrunReview)=>review
export async function laborOverrunReview(c:Context,name:string,p:Record<string,unknown>,displayName?:string) {
 if(name!=='cost.overrun.review')return
 keys(p,['week','site','basis','reason'])
 const week=text(p.week,'week',10),site=text(p.site,'site',80,true)
 costScope(c.s,c.a,week,site)
 const basis=text(p.basis,'overrun basis',64),reason=text(p.reason,'review reason',300)
 const overrun=(await workedOverruns(c.s,c.a,week,site,c.now)).find(r=>r.basis===basis)
 need(overrun,'This overrun changed. Reload Schedule before recording your review.',409)
 need(!c.s.laboroverrunreviews.some(r=>r.basis===basis),'This overrun has already been reviewed. Reload Schedule.',409)
 const reviewedByName=c.s.staff.find(person=>person.id===c.a.staffId)?.name??displayName??'Owner'
 return publicReview(put(c,'laboroverrunreviews',{...overrun,reviewedBy:c.a.id,reviewedByName,reviewedAt:c.now,reason}) as OverrunReview)
}
