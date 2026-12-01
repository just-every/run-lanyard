// OPT-001: bounded native generation from explicitly selected saved service dates.
// No provider claim, preference objective or automatic publication is made here.
import {type State,type Actor,type Row,type Context,manager,need,keys,text,integer,sha,canonical,put} from './model'
import {datePlus,savedVersions,demandScope} from './demand'
import {localDate,instantAt} from './settings'
import {conflicts,draftAssignedShift,draftWeek} from './roster'
import {policyOn,policyWarnings} from './policy'
import {scheduledComparisonCost} from './fairness-optimizer'
import {planningBudget,planningDemand} from './planning-inputs'
import {restricted} from './access'

export const generationInput=(p:Record<string,any>)=>{
 const week=text(p.week,'week',10),monday=new Date(week+'T00:00:00Z')
 need(/^\d{4}-\d{2}-\d{2}$/.test(week)&&Number.isFinite(monday.getTime())&&monday.toISOString().slice(0,10)===week&&monday.getUTCDay()===1,'Choose a Monday week')
 const dates=typeof p.dates==='string'?p.dates.split(',').map(x=>x.trim()):p.dates
 need(Array.isArray(dates)&&dates.length>0&&dates.length<=7,'Select one to seven service dates')
 need(dates.every(d=>Array.from({length:7},(_,i)=>datePlus(week,i)).includes(d))&&new Set(dates).size===dates.length,'Select distinct dates within the week')
 const number=(key:string,min:number,max:number)=>integer(Number(p[key]),key,min,max)
 const minShiftMinutes=number('minShiftMinutes',15,720),maxShiftMinutes=number('maxShiftMinutes',minShiftMinutes,720),breakAfterMinutes=number('breakAfterMinutes',15,720),breakMinutes=number('breakMinutes',0,120)
 need([minShiftMinutes,maxShiftMinutes,breakAfterMinutes,breakMinutes].every(x=>x%15===0),'Use whole quarter-hour shift and break inputs')
 need(breakMinutes<minShiftMinutes,'Break must be shorter than the minimum shift')
 need(p.mode===undefined||p.mode===''||p.mode==='fill-gaps','Unknown demand generation mode')
 return {week,site:text(p.site,'site',80,true),dates:[...dates].sort() as string[],minShiftMinutes,maxShiftMinutes,breakAfterMinutes,breakMinutes,
  ...(p.mode==='fill-gaps'?{mode:'fill-gaps' as const}:{})}
}
type Input=ReturnType<typeof generationInput>
const shiftInput=(x:Row)=>({staffId:x.staffId,start:x.start,end:x.end,breakMinutes:x.breakMinutes,label:x.label??'',site:x.site??'',job:x.job??''})
const rowDigest=(rows:Row[])=>sha(canonical(rows.map(x=>canonical(shiftInput(x))).sort()))
const draftOpenRows=(s:State,id:string)=>s.openshifts.filter(x=>x.rosterId===id&&x.status==='draft')
const draftRowsDigest=(s:State,id:string,shifts:Row[])=>sha(canonical({shifts:[...shifts].sort((a,b)=>a.id.localeCompare(b.id)),openShifts:draftOpenRows(s,id)}))
function authority(s:State,a:Actor,site:string){manager(a);need(!restricted(s,a),'Demand generation is unavailable to custom access levels',403);need(demandScope(s,a,site),'Not found',404)}
// Bind to source and eligibility facts without feedback, worked-time or clock inputs.
// The generated draft itself is excluded; its exact rows are separately bound below.
async function facts(s:State,week:string,ignoreDraft?:string,fillGaps=false){
 const collections=['availability','leave','patterns','workforce','jobs','orgmemberships','locations','policies','minors','paygroups','fairworkpolicies','mealrules','forecasts','sales','demandrules','demandforecasts','holidays','holidayrules','accessgrants','accesslevels'] as const
 return sha(canonical({timezone:s.timezone,staff:s.staff,inputs:Object.fromEntries(collections.map(k=>[k,s[k]])),
  rosters:s.rosters.filter(r=>r.id!==ignoreDraft&&['draft','published'].includes(r.status)),
  shifts:s.shifts.filter(x=>x.rosterId!==ignoreDraft&&['draft','published'].includes(x.status)),openshifts:s.openshifts.filter(x=>x.rosterId!==ignoreDraft),week,
  ...(fillGaps?{rateSnapshots:s.rateSnapshots}:{})}))
}
function preserved(s:State,p:Input){
 const draft=s.rosters.find(r=>r.week===p.week&&r.status==='draft'),published=s.rosters.find(r=>r.week===p.week&&r.status==='published')
 if(p.mode==='fill-gaps')return {draft,rows:draft?s.shifts.filter(x=>x.rosterId===draft.id&&x.status==='draft'):[]}
 const candidates=s.shifts.filter(x=>[draft?.id,published?.id].includes(x.rosterId)&&['draft','published'].includes(x.status)).sort((a,b)=>Number(b.status==='draft')-Number(a.status==='draft'))
 const seen=new Set<string>(),rows=candidates.filter(x=>{const key=canonical(shiftInput(x));if(seen.has(key))return false;seen.add(key);return true})
 return {draft,rows:rows.filter(x=>x.site!==p.site||!p.dates.includes(localDate(x.start,s.timezone)))}
}
export const generationCost=scheduledComparisonCost
export async function generateDemand(s:State,a:Actor,input:Record<string,any>){
 const p=generationInput(input);authority(s,a,p.site)
 const source=preserved(s,p),generated:Row[]=[],issues:string[]=[],rejections=new Set<string>(),versions:Row[]=[]
 const fillGaps=p.mode==='fill-gaps'
 if(fillGaps&&!source.draft)issues.push('Copy another week or prepare the current week before filling demand gaps')
 if(fillGaps&&source.draft&&source.draft.timezone!==s.timezone)issues.push('Prepare this draft in the current venue time zone before filling demand gaps')
 const review=source.draft?.generationReview
 if(fillGaps&&review&&(review.input.site!==p.site||review.input.dates.some((date:string)=>!p.dates.includes(date))))issues.push('Include the cafe and dates already reviewed for this draft before filling more gaps')
 const openCount=s.openshifts.filter(x=>x.week===p.week&&x.status==='draft').length
 const budgetSource=s.forecasts.find(f=>f.week===p.week&&f.site===p.site)
 if(!budgetSource||budgetSource.budgetPercent===null)issues.push('Review a saved weekly labor budget before generation')
 if(budgetSource&&(budgetSource.burdenPercent||budgetSource.burdenPerHourCents||budgetSource.jobBudgets?.length))issues.push('Configured burden or job caps require cost treatment beyond this generator; generation refused')
 if(s.fairworkpolicies.some(r=>r.site===p.site))issues.push('Fair-workweek consequences require separate supported policy enforcement; generation refused')
 if(s.mealrules.some(r=>r.site===p.site&&r.enabled))issues.push('Automatic meal deductions are unsupported for generated shifts')
 for(const date of p.dates){
  const v=savedVersions(s,p.site,date)[0]
  if(!v||v.status!=='complete'||!v.assumptions.roles.length||v.hours.length!==24||v.hours.some((h:any)=>h.salesCents===null||h.roles===null)){issues.push(`${date}: complete saved hourly forecast and role requirements required, including explicit zero-demand hours`);continue}
  versions.push(v)
  const rule=policyOn(s,p.site,date)
  if(!rule||rule.preset==='custom'||rule.breakVersion||rule.alternate){issues.push(`${date}: required policy is missing, unmaintained or requires unsupported break placement or alternate-workday enforcement`);continue}
 }
 const all=()=>[...source.rows,...generated]
 const service=()=>planningDemand(s,p.week,p.site,all(),p.dates)
 const beforeFill=fillGaps?service():undefined
 if(!issues.length){
  // Greedy coverage improvement on a quarter-hour grid. A bounded local method,
  // not a certificate that every feasible assignment has been searched.
  for(let step=0;step<250-source.rows.length-openCount;step++){
   const before=service(),target=before.intervals.find(x=>x.uncoveredMinutes>0.01)
   if(!target)break
   const job=s.jobs.find(j=>j.name===target.position)
   if(!job){issues.push(`${target.date} ${target.position}: no matching qualified job is configured`);break}
   const atHour=instantAt(target.date,`${String(target.hour).padStart(2,'0')}:00`,s.timezone)
   const dayIntervals=before.intervals.filter(x=>x.date===target.date)
   const scores=new Map<string,{gain:number;excess:number}|null>()
   const score=(row:Row,rows:Row[])=>{
    const key=row.start+'|'+row.end
    if(!scores.has(key)){
     const after=planningDemand(s,p.week,p.site,rows,[target.date])
     const addsExcess=fillGaps&&after.intervals.some((x,i)=>x.excessMinutes>dayIntervals[i].excessMinutes+.001)
     const gain=dayIntervals.reduce((n,x,i)=>n+x.uncoveredMinutes-after.intervals[i].uncoveredMinutes,0)
     scores.set(key,addsExcess||gain<=.01?null:{gain,excess:after.excessMinutes!})
    }
    return scores.get(key)
   }
   let best:{row:Row;gain:number;excess:number;cost:number}|undefined
   for(const person of s.staff.filter(x=>x.active&&!x.erased_at).sort((a,b)=>a.id.localeCompare(b.id))){
    // Avoid dividing one person's day into adjacent shifts to evade a reviewed break.
    if(all().some(x=>x.staffId===person.id&&localDate(x.start,s.timezone)===target.date))continue
    for(const offset of fillGaps?[0,15,30,45]:[0])for(let duration=p.minShiftMinutes;duration<=p.maxShiftMinutes;duration+=15){
     const start=new Date(Date.parse(atHour)+offset*60000).toISOString(),end=new Date(Date.parse(start)+duration*60000).toISOString()
     if(localDate(new Date(Date.parse(end)-1).toISOString(),s.timezone)!==target.date)continue
     const breakMinutes=duration>=p.breakAfterMinutes?p.breakMinutes:0
     const row:Row={id:`generated-${step}`,revision:1,staffId:person.id,start,end,breakMinutes,minutes:duration-breakMinutes,site:p.site,job:job.id,label:'Demand-generated service',status:'draft'}
     const rows=[...all(),row],coverage=score(row,rows)
     if(!coverage)continue
     const bad=conflicts({s} as Context,rows,p.week)
     if(bad.length){for(const e of bad)rejections.add(e.reason);continue}
     const warnings=policyWarnings(s,rows,p.week)
     if(warnings.length){for(const e of warnings)rejections.add(e.site===p.site?e.message:'Preserved work has unresolved required policy checks');continue}
     const cost=generationCost(s,rows.filter(x=>x.site===p.site),fillGaps).costCents,budget=planningBudget(s,p.week,p.site,cost)
     if(cost===null||budget.withinBudget!==true){rejections.add(cost===null?'Unpriced assignment':'Reviewed labor budget exceeded');continue}
     const {gain,excess}=coverage
     if(!best||gain>best.gain+.01||Math.abs(gain-best.gain)<.01&&(excess<best.excess-.01||Math.abs(excess-best.excess)<.01&&cost<best.cost))best={row,gain,excess,cost}
    }
   }
   if(!best){issues.push(`${target.date} ${target.position} at hour ${target.hour}: coverage infeasible with the reviewed inputs and bounded search`);break}
   generated.push(best.row)
  }
 }
 if(!generated.length&&!source.rows.length&&!s.openshifts.some(x=>x.week===p.week&&x.status==='draft'))issues.push('No assigned service to prepare; use the separate schedule cancellation review')
 const coverage=service(),cost=generationCost(s,all().filter(x=>x.site===p.site),fillGaps),budget=planningBudget(s,p.week,p.site,cost.costCents)
 if(coverage.uncoveredMinutes!==null&&coverage.uncoveredMinutes>.01&&!issues.length)issues.push('Coverage exceeds the supported 250-shift draft bound')
 if(!issues.length&&(cost.costCents===null||budget.withinBudget!==true))issues.push('Known costs within the reviewed weekly budget are required')
 let refreshReview=false
 if(fillGaps&&source.draft&&review?.input.mode==='fill-gaps'&&!generated.length&&!issues.length){
  const draftId=source.draft.id
  refreshReview=review.facts!==await facts(s,p.week,draftId,true)||review.rows!==await draftRowsDigest(s,draftId,source.rows)
  if(refreshReview&&(conflicts({s} as Context,source.rows,p.week).length||policyWarnings(s,source.rows,p.week).length))issues.push('Resolve draft eligibility and required policy conflicts before renewing the demand review')
 }
 const method=fillGaps?'Add shifts on quarter-hour boundaries without increasing excess in any role and hour. Each new shift goes to someone without another shift starting that day.':'Bounded greedy demand coverage on quarter-hour boundaries; one generated shift per person per service date'
 const basis=await facts(s,p.week,undefined,fillGaps),result={...p,method,versions:versions.map(v=>({id:v.id,revision:v.revision,version:v.version,digest:v.digest,date:v.date})),generated:generated.map(shiftInput),preserved:source.rows.filter(x=>x.site===p.site).map(shiftInput),preservedOtherSites:null,service:coverage,cost,budget,infeasible:issues,rejections:[...rejections].sort(),feasible:issues.length===0,basis,
  ...(beforeFill?{uncoveredBeforeMinutes:beforeFill.uncoveredMinutes,refreshReview}:{})}
 return {...result,digest:await sha(canonical(result))}
}
export async function demandGenerationCommand(c:Context,name:string,p:Record<string,any>){
 if(name!=='demand.generate.prepare')return undefined
 keys(p,['week','site','dates','minShiftMinutes','maxShiftMinutes','breakAfterMinutes','breakMinutes','mode','digest'])
 const preview=await generateDemand(c.s,c.a,p)
 need(preview.digest===text(p.digest,'generation review',64),'Generation facts changed; preview and review again',409)
 need(preview.feasible,preview.infeasible.join('; '),409)
 const source=preserved(c.s,preview)
 const fillGaps=preview.mode==='fill-gaps'
 let result
 if(fillGaps){
  const draft=source.draft
  need(draft&&(preview.generated.length||preview.refreshReview),'No demand gaps to add to the draft',409)
  const shifts=[...source.rows,...preview.generated.map(row=>draftAssignedShift(c,draft,row))]
  result={...draft,shifts,openShifts:draftOpenRows(c.s,draft.id),conflicts:[],policyWarnings:[],approvalRequired:'roster.publish'}
 }else{
  result=draftWeek(c,preview.week,[...source.rows.map(shiftInput),...preview.generated])
 }
 const rows=fillGaps?await draftRowsDigest(c.s,result.id,result.shifts):await rowDigest(result.shifts)
 const review={input:generationInput(p),facts:await facts(c.s,preview.week,result.id,fillGaps),rows,previewDigest:preview.digest}
 const current=c.s.rosters.find(r=>r.id===result.id)!
 put(c,'rosters',{...current,preparedBy:c.a.id,preparedAt:c.now,generationReview:review},current)
 const roster=c.s.rosters.find(r=>r.id===result.id)!
 const scoped=(rows:Row[])=>c.a.role==='owner'?rows:rows.filter(x=>x.site===preview.site)
 return {...result,shifts:scoped(result.shifts),openShifts:fillGaps?scoped(result.openShifts):result.openShifts,revision:roster.revision,approval:{id:roster.id,revision:roster.revision},generationReview:review}
}
export async function generationPublication(c:Context,name:string,p:Record<string,any>){
 if(name!=='roster.publish')return
 const r=c.s.rosters.find(r=>r.id===p.id),review=r?.generationReview
 if(!review)return
 authority(c.s,c.a,review.input.site)
 const fillGaps=review.input.mode==='fill-gaps'
 need(await facts(c.s,r!.week,r!.id,fillGaps)===review.facts,'Generation facts changed; preview and prepare again before publication',409)
 const rows=c.s.shifts.filter(x=>x.rosterId===r!.id&&x.status==='draft')
 need((fillGaps?await draftRowsDigest(c.s,r!.id,rows):await rowDigest(rows))===review.rows,'Generated draft changed; preview and prepare again',409)
 need(!policyWarnings(c.s,rows,r!.week).length,'Required policy checks refuse this generated draft',409)
}
