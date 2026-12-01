import {minorIssues} from './minors'
// Call-out cover: the person (or a manager) calls out of a published shift, Lanyard
// offers it to every qualified teammate who stays inside overtime, each answers,
// and a manager approves one accepted offer. Only the cover's clock-in closes it.
import {type Context,type Row,type State,keys,text,need,manager,self,get,exact,put,overlap} from './model'
import {workweek} from './payschedules'
import {qualification,rateBasis,profileOf} from './workforce'
import {available,onLeave,insufficientTravel,travelConflict} from './roster'
import {localDate} from './settings'
import {patternFit,patternOn} from './patterns'
import {replacementOrder,tiers} from './offerorder'
import {siteOf} from './team'
import {coverageCase} from './coverage'
import {lineageOf} from './history'
import {classificationRow,project,recordedWork,WEEK} from './overtime'
import {addsWeeklyRestIssue,minimumRestIssue} from './policy'
import {eligibleLocation} from './organization'

/** Republished copies can carry the same call-out. Keep one absence across those copies. */
export function calloutAbsence(s:State,r:Row) {
 const callout=r.callout
 if(!callout?.staffId||!['published','superseded'].includes(r.status))return
 return {shiftId:r.id,key:JSON.stringify([lineageOf(r),callout.at,callout.staffId]),staffId:callout.staffId,site:siteOf(s,r),start:r.start,end:r.end,minutes:r.minutes}
}

const DAY_LIMIT=8*60
type Fit={staffId:string;before:number;after:number;projectionWeek?:string;reason?:'overtime'|'double time'|'overtime review required'|'daily hours limit'|'minimum rest'|'already on'|'unavailable'|'time off'|'not qualified'|'maximum hours'|'minor rule'|typeof travelConflict;minorRule?:string;shiftId?:string;overlap?:number}

export function personalCallout(callout:Record<string,any>,staffId?:string) {
 return {staffId:callout.staffId===staffId?staffId:undefined,note:callout.staffId===staffId?callout.note:undefined,at:callout.at,covered:Boolean(callout.coveredBy)}
}

/** Minutes a person is already published for in the shift's workweek and on its day. */
function load(s:State,staffId:string,shift:Row,skip:string[]) {
 const day=localDate(shift.start,s.timezone),week=workweek(s,staffId,day)
 const mine=s.shifts.filter(x=>x.staffId===staffId&&x.status==='published'&&x.id!==shift.id&&!skip.includes(x.id))
 const inWeek=mine.filter(x=>workweek(s,staffId,localDate(x.start,s.timezone))===week)
 return {week:inWeek.reduce((n,x)=>n+x.minutes,0),day:inWeek.filter(x=>localDate(x.start,s.timezone)===day).reduce((n,x)=>n+x.minutes,0),mine}
}
/** One teammate measured against the shift (ignoring shifts they would give up, for a swap): qualified, or the reason they are left out. */
export function fit(s:State,staffId:string,shift:Row,skip:string[]=[]):Fit {
 const {week,day,mine}=load(s,staffId,shift,skip),f:Fit={staffId,before:week,after:week+shift.minutes}
 const minors=minorIssues(s,staffId,shift,undefined,skip);if(minors.length)return {...f,reason:'minor rule',minorRule:minors.join('; ')}
 if(qualification(s,staffId,shift))return {...f,reason:'not qualified'}
 const clash=mine.find(x=>overlap(x,shift))
 if(clash)return {...f,reason:'already on',shiftId:clash.id,overlap:(Math.min(Date.parse(clash.end),Date.parse(shift.end))-Math.max(Date.parse(clash.start),Date.parse(shift.start)))/60000}
 if(insufficientTravel(s,{...shift,site:siteOf(s,shift),staffId},mine))return {...f,reason:travelConflict}
 if(!available(s,staffId,shift))return {...f,reason:'unavailable'}
 if(onLeave(s,staffId,shift))return {...f,reason:'time off'}
 if(f.after>(profileOf(s,staffId)?.maxHours??168)*60)return {...f,reason:'maximum hours'}
 if(f.after>WEEK||day+shift.minutes>DAY_LIMIT)return {...f,reason:'overtime'}
 return f
}
/** Call-out offers use actual work and remaining shifts, across every cafe. */
export function replacementReview(s:State,staffId:string,shift:Row,at:string) {
 const candidate=classificationRow(s,staffId,{...shift,site:siteOf(s,shift)})
 const projectionWeek=workweek(s,staffId,localDate(shift.start,s.timezone))
 const dates:string[]=candidate.rateBasis.segments.map((p:{date:string})=>p.date)
 const weeks=[...new Set([projectionWeek,...dates.map(d=>workweek(s,staffId,d))])]
 const before=project(s,staffId,projectionWeek,at,[],[shift.id])
 const forecasts=weeks.map(week=>project(s,staffId,week,at,[candidate],[shift.id]))
 const [projection]=forecasts
 const f:Fit={staffId,projectionWeek,before:before.projectedMinutes,after:projection.projectedMinutes}
 const a=fit(s,staffId,candidate)
 if(a.reason&&a.reason!=='overtime'&&a.reason!=='maximum hours')return {fit:{...a,...f},projection}
 const refuse=(reason:Fit['reason'])=>({fit:{...f,reason},projection})
 const person=s.staff.find(p=>p.id===staffId),caller=s.staff.find(p=>p.id===(shift.callout?.staffId??shift.staffId))
 if(!person?.active||person.erased_at||caller?.position&&caller.position!==person.position)return refuse('not qualified')
 if(candidate.workSegments?.some((area:any)=>qualification(s,staffId,{...candidate,...area})))return refuse('not qualified')
 const recorded=recordedWork(s,staffId,at)
 if(recorded.some(x=>overlap(x,candidate)))return refuse('already on')
 const restWork=[...recorded,...s.shifts.filter(x=>x.staffId===staffId&&x.status==='published'&&x.start>=at&&x.id!==shift.id)]
 if(minimumRestIssue(s,staffId,candidate,[],restWork,true)||addsWeeklyRestIssue(s,candidate,restWork))return refuse('minimum rest')
 if(forecasts.some(after=>after.projectedMinutes>60*Math.min(profileOf(s,staffId)?.maxHours??168,patternOn(s,staffId,after.week)?.maxHours??168)))return refuse('maximum hours')
 if(forecasts.some(after=>'policy' in after&&after.policy.classificationIncomplete))return refuse('overtime review required')
 if(forecasts.some(after=>'doubleMinutes' in after&&after.doubleMinutes))return refuse('double time')
 if(forecasts.some(after=>after.overtimeMinutes))return refuse('overtime')
 if(forecasts.some(after=>!('policy' in after)&&Object.values(after.days).some(m=>m>DAY_LIMIT)))return refuse('daily hours limit')
 return {fit:f,projection}
}
/** Teammates in the caller's position (everyone, if positions are not set): qualified by least hours after,
 * left out by reason, then by overlap and projected hours. */
export function shortlist(s:State,shift:Row,at:string,callerId=shift.staffId) {
 const caller=s.staff.find(p=>p.id===callerId),site=siteOf(s,shift)
 const order=['overtime','double time','overtime review required','daily hours limit','minimum rest','already on','time off','unavailable','not qualified','maximum hours','minor rule',travelConflict]
 const team=s.staff.filter(p=>p.id!==callerId&&p.id!==shift.staffId&&p.active&&!p.erased_at&&eligibleLocation(s,p.id,site)&&(!caller?.position||p.position===caller.position)).map(p=>replacementReview(s,p.id,shift,at).fit)
 // AVAIL-001: whoever's effective pattern marks the whole shift preferred ranks first.
 const preferred=(f:Fit)=>patternFit(s,f.staffId,shift)?.preferred?0:1
 return {qualified:team.filter(f=>!f.reason).sort((a,b)=>preferred(a)-preferred(b)||a.after-b.after),leftOut:team.filter(f=>f.reason).sort((a,b)=>order.indexOf(a.reason!)-order.indexOf(b.reason!)||(a.overlap??0)-(b.overlap??0)||a.after-b.after)}
}
/** A manager acts on the same cafe scope as the live attendance board. */
function manages(c:Context,r:Row) {
 manager(c.a)
 if(c.a.role==='manager')need((c.s.staff.find(p=>p.id===c.a.staffId)?.site??'')===siteOf(c.s,r),'Only a manager of this cafe',403)
}
/** Each offer pins the assignment revision and expires at its real shift end.
 * With no saved cafe rule, the preferred-first shortlist is offered in that order;
 * an explicitly saved COVER-004 tier rule keeps its own ranking and opening times. */
function outreach(c:Context,r:Row,list:ReturnType<typeof shortlist>) {
 const log=tiers(c.s,replacementOrder(c.s,siteOf(c.s,r)),list.qualified,r,c.now)
 return log.tiers.flatMap((t,tier)=>t.staffIds.map(id=>{const f=list.qualified.find(v=>v.staffId===id)!;return put(c,'offers',{shiftId:r.id,shiftRevision:r.revision,fromStaffId:r.staffId,staffId:id,before:f.before,after:f.after,projectionWeek:f.projectionWeek,status:'sent',createdAt:c.now,sentAt:t.opensAt,tier:tier+1,opensAt:t.opensAt,expiresAt:r.end})}))
}
export function cover(c:Context,name:string,p:Record<string,any>) {
 if(name==='shift.callout') {
  keys(p,['id','revision','note']);const r=get(c.s,'shifts',p.id);exact(r,p)
  if(c.a.role==='owner'||c.a.role==='manager')manages(c,r)
  else need(r.staffId===self(c.a),'Only your own shift',403)
  need(c.a.role!=='agent','Staff or manager required',403);need(r.status==='published','Only a published shift can be called out',409)
  need(!r.callout,'This shift is already called out',409);need(r.end>c.now,'This shift has already ended',409)
  const list=shortlist(c.s,r,c.now),note=text(p.note,'note',280,true)
  const shift=put(c,'shifts',{...r,site:siteOf(c.s,r),callout:{staffId:r.staffId,note,at:c.now,by:c.a.id,qualified:list.qualified,leftOut:list.leftOut}},r)
  const offers=outreach(c,shift,list)
  c.entity=shift.id
  if(c.a.role==='owner'||c.a.role==='manager')return {shift,offers}
  return {shift:{...shift,callout:personalCallout(shift.callout,c.a.staffId)},offers:[]}
 }
 if(name==='cover.respond') {
  keys(p,['id','revision','decision','note']);const o=get(c.s,'offers',p.id);exact(o,p);need(o.staffId===self(c.a),'Only your own offer',403)
  const r=get(c.s,'shifts',o.shiftId);need(r.end>c.now,'This offer expired at shift end',409)
  need(r.status==='published'&&o.shiftRevision===r.revision,'The offered shift changed; ask for a fresh offer',409)
  need(['accepted','declined'].includes(p.decision),'Invalid decision');need(o.status==='sent','This offer is already answered or closed',409);need(!o.opensAt||o.opensAt<=c.now,'This offer has not reached you yet',409)
  return put(c,'offers',{...o,status:p.decision,note:text(p.note,'note',280,true),respondedAt:c.now},o)
 }
 if(name==='cover.reopen') {
  keys(p,['id','revision']);const r=get(c.s,'shifts',p.id);manages(c,r);exact(r,p)
  need(r.status==='published'&&r.callout&&['waiting','reopened'].includes(coverageCase(c.s,r,c.now).status),'This coverage case is not waiting or reopened',409)
  // Retain the assignment and all approvals. Each explicit reoffer closes only
  // outstanding offers and records the fresh shortlist against a new revision.
  const list=shortlist(c.s,r,c.now,r.callout.staffId)
  for(const x of c.s.offers.filter(x=>x.shiftId===r.id&&['sent','accepted'].includes(x.status)))put(c,'offers',{...x,status:'closed',closedAt:c.now},x)
  const shift=put(c,'shifts',{...r,callout:{...r.callout,qualified:list.qualified,leftOut:list.leftOut,reoffers:[...(r.callout.reoffers??[]),{at:c.now,by:c.a.id,staffId:r.staffId,shiftRevision:r.revision}]}},r)
  const offers=outreach(c,shift,list)
  c.entity=shift.id;return {shift,offers}
 }
 if(name==='cover.approve') {
  manager(c.a);keys(p,['id','revision']);const o=get(c.s,'offers',p.id);exact(o,p);need(o.status==='accepted','Only an accepted offer can be approved',409)
  const r=get(c.s,'shifts',o.shiftId);manages(c,r)
  need(r.end>c.now,'This offer expired at shift end',409)
  need(r.status==='published'&&r.callout&&o.shiftRevision===r.revision,'The offered shift changed; ask for a fresh offer',409)
  need(!r.callout.coveredBy||coverageCase(c.s,r,c.now).status==='reopened','This shift is no longer waiting for cover',409)
  need(o.staffId!==r.staffId&&o.staffId!==r.callout.staffId,'Offer must be for another replacement',409)
  need(c.s.staff.some(p=>p.id===o.staffId&&p.active&&!p.erased_at),'Replacement is no longer active',409)
  const {fit:current}=replacementReview(c.s,o.staffId,r,c.now);need(!current.reason,`No longer qualified: ${current.reason}`,409)
  for(const x of c.s.offers.filter(x=>x.shiftId===r.id&&x.id!==o.id&&['sent','accepted'].includes(x.status)))put(c,'offers',{...x,status:'closed',closedAt:c.now},x)
  // Prior approved offers remain approved: a new approval never rewrites history.
  put(c,'offers',{...o,status:'approved',approvedBy:c.a.id,approvedByName:c.a.staffId?c.s.staff.find(p=>p.id===c.a.staffId)?.name??'Former manager':'Owner',approvedAt:c.now},o)
  const approvals=c.s.offers.filter(v=>v.shiftId===r.id&&v.status==='approved').sort((a,b)=>a.approvedAt.localeCompare(b.approvedAt)).map(v=>({offerId:v.id,staffId:v.staffId,fromStaffId:v.fromStaffId,shiftRevision:v.shiftRevision,approvedBy:v.approvedBy,approvedByName:v.approvedByName,approvedAt:v.approvedAt,acknowledgedAt:v.respondedAt}))
  return put(c,'shifts',{...r,staffId:o.staffId,rateBasis:rateBasis(c.s,o.staffId,r),confirmedAt:o.respondedAt,confirmedBy:o.staffId,callout:{...r.callout,coveredBy:o.staffId,approvedBy:c.a.id,approvedAt:c.now,approvals}},r)
 }
 return undefined
}
