import {type Actor,type Context,type Row,type State,canonical,exact,get,instant,integer,keyed,keys,manager,need,overlap,text,work} from './model'
import {mayReadPerson} from './aca'
import {restricted} from './access'
import {mealMinutes} from './breaks'
import {provisional} from './closerules'
import {fit} from './cover'
import {lineageOf,publishExtension} from './history'
import {project} from './overtime'
import {weeklyMaximumConflicts} from './patterns'
import {minimumRestIssue} from './policy'
import {localCandidates,localDate} from './settings'
import {siteOf} from './team'
import {currentOf} from './transfers'
import {rateBasis,withoutRates} from './workforce'

function manages(s:State,a:Actor,site:string) {
 manager(a)
 need(!restricted(s,a),'Live shift extensions require native cafe authority',403)
 const home=s.staff.find(p=>p.id===a.staffId)
 need(a.role==='owner'||(home&&(home.site??'')===site),'Only a manager of this cafe',403)
}

function checkFairwork(s:State,site:string) {
 need(!s.fairworkpolicies.some(p=>p.site===site&&p.covered),
  'Live extensions are unavailable at this cafe because fair-workweek changes require a separate consent and premium review.',409)
}

const elapsed=(start:string,end:string)=>Math.floor((Date.parse(end)-Date.parse(start))/60000)

function extension(s:State,a:Actor,r:Row,at:string,end:string,breakMinutes:number) {
 const site=siteOf(s,r),today=localDate(at,s.timezone)
 const roster=s.rosters.find(x=>x.id===r.rosterId&&x.status==='published')
 if(r.status!=='published'||!roster||
  r.start>at||r.end<=at||end<=r.end||
  localDate(r.end,s.timezone)!==today||localDate(end,s.timezone)!==today)return null
 if(r.callout&&r.callout.coveredBy!==r.staffId)return null
 if(r.breakMinutes+breakMinutes>1440)return null
 const addedMinutes=elapsed(r.end,end)-breakMinutes
 if(addedMinutes<=0)return null
 const person=s.staff.find(x=>x.id===r.staffId&&x.active&&!x.erased_at)
 const clock=s.clocks.find(x=>x.shiftId===r.id&&x.staffId===r.staffId&&x.status==='open'&&x.start<=at)
 if(!person||!clock||provisional(s,clock,at))return null
 if(s.timesheets.some(t=>t.staffId===r.staffId&&t.status!=='superseded'&&overlap(t,{start:clock.start,end})))return null
 const current=currentOf(s,clock)
 if(current.site!==site||current.job!==(r.job??''))return null
 const cap=s.closerules.find(x=>x.site===site)?.capHours
 if(cap&&Date.parse(end)-Date.parse(clock.start)>cap*3600000)return null
 // A published area plan ends at the original boundary and requires its own review.
 if(s.shiftwork.some(x=>x.lineage===lineageOf(r)&&x.segments?.length))return null
 const change=work({start:r.start,end,breakMinutes:r.breakMinutes+breakMinutes})
 const proposed={...r,...change},match=fit(s,r.staffId,proposed)
 if((match.reason&&match.reason!=='overtime')||minimumRestIssue(s,r.staffId,proposed))return null
 const otherShifts=s.shifts.filter(x=>x.rosterId===roster.id&&x.status==='published'&&x.staffId===r.staffId&&x.id!==r.id)
 if(weeklyMaximumConflicts(s,[...otherShifts,proposed],roster.week).length)return null

 const recorded=(clock.breaks??[]).filter((b:any)=>b.start<at).map((b:any)=>({...b,end:b.end&&b.end<at?b.end:at}))
 const plannedMeal=Math.min(elapsed(clock.start,r.end),Math.max(r.breakMinutes,mealMinutes(recorded,at)))
 const before=project(s,r.staffId,today,at,[],[r.id],{id:clock.id,end:r.end,breakMinutes:plannedMeal})
 const after=project(s,r.staffId,today,at,[],[r.id],{id:clock.id,end,breakMinutes:plannedMeal+breakMinutes})
 need('policy' in before&&'policy' in after,'Could not classify the live extension',409)
 const wagesVisible=mayReadPerson(s,a,r.staffId)
 const baseCents=wagesVisible?rateBasis(s,r.staffId,{...r,start:r.end,end,minutes:addedMinutes}).costCents:null
 const premiumCents=!wagesVisible||before.premiumCents===null||after.premiumCents===null?null:after.premiumCents-before.premiumCents
 const quote={shiftId:r.id,revision:r.revision,name:person.name,job:s.jobs.find(j=>j.id===r.job)?.name??person.position??'',
  previousEnd:r.end,end,breakMinutes,addedMinutes,dayMinutes:after.days[today]??0,weekMinutes:after.projectedMinutes,
  dailyOvertimeMinutes:after.dailyOvertimeMinutes-before.dailyOvertimeMinutes,
  weeklyOvertimeMinutes:after.weeklyOvertimeMinutes-before.weeklyOvertimeMinutes,
  consecutiveBasis:after.policy.overtimeBasis==='consecutive hours and weekly'||before.policy.overtimeBasis==='consecutive hours and weekly',
  doubleMinutes:after.doubleMinutes-before.doubleMinutes,baseCents,premiumCents,
  totalCents:baseCents===null||premiumCents===null?null:baseCents+premiumCents,
  wagesVisible,classificationIncomplete:after.policy.classificationIncomplete||before.policy.classificationIncomplete}
 return {change,quote}
}

type Quote=NonNullable<ReturnType<typeof extension>>['quote']
async function review(s:State,a:Actor,quote:Quote,secret:string) {
 // Competing approvals from the same comparison must return for review after the first write.
 return keyed(secret,canonical({purpose:'shift.extend',actor:a.id,version:s.version,quote}))
}

export async function extensionPreview(s:State,a:Actor,at:string,site:string,time:string,meal:string,secret:string) {
 site=text(site,'cafe',80,true)
 manages(s,a,site)
 checkFairwork(s,site)
 const today=localDate(at,s.timezone),ends=localCandidates(`${today}T${time}`,s.timezone)
 need(ends.length===1&&ends[0]>at,'Choose a later, unambiguous end time today')
 const breakMinutes=integer(Number(meal||'0'),'additional unpaid break minutes',0,1440)
 const candidates=s.shifts.filter(r=>siteOf(s,r)===site).flatMap(r=>extension(s,a,r,at,ends[0],breakMinutes)?.quote??[])
 candidates.sort((x,y)=>x.name.localeCompare(y.name)||x.previousEnd.localeCompare(y.previousEnd))
 return {site,end:ends[0],candidates:await Promise.all(candidates.map(async q=>({...q,review:await review(s,a,q,secret)})))}
}

export async function extendShift(c:Context,name:string,p:Record<string,any>) {
 if(name!=='shift.extend')return undefined
 manager(c.a)
 keys(p,['id','revision','end','breakMinutes','review'])
 const r=get(c.s,'shifts',p.id)
 const site=siteOf(c.s,r)
 manages(c.s,c.a,site)
 checkFairwork(c.s,site)
 exact(r,p)
 const end=instant(p.end,'end'),breakMinutes=integer(p.breakMinutes,'additional unpaid break minutes',0,1440)
 const selected=extension(c.s,c.a,r,c.now,end,breakMinutes)
 need(selected,'This shift can no longer be extended to that time. Compare again.',409)
 need(c.secret&&p.review===await review(c.s,c.a,selected.quote,c.secret),'The comparison changed. Review the current estimates before approving.',409)
 const published=publishExtension(c,r,selected.change)
 return selected.quote.wagesVisible?published:withoutRates(published)
}
