import {type State,type Context,type Row,keys,text,need,integer,put,get,exact,window,overlap,canonical,self} from './model'
import {sickEligibility,sickWorkCovered,sickWorkerCommand,sickBankRule} from './sick-eligibility'
import {sickReasons} from './sick-purposes'
import {sickPreset,sickCoverage} from './sick-presets'
import {date,dayAfter} from './aca'
import {localDate} from './settings'
import {priced,rateAt} from './workforce'
import {sickTransferCommand} from './sick-transfers'
import {heldByPeriod} from './periods'
import {requestFlags} from './leaverules'
export const sickRule=(plan:Row,on:string)=>[...(plan.versions??[]),plan].filter(r=>r.from<=on).sort((a,b)=>a.from.localeCompare(b.from)||a.revision-b.revision).at(-1)
export function sickWork(s:State,staffId:string,site:string){
 return s.timesheets.filter(t=>t.staffId===staffId&&t.status==='approved').flatMap(t=>(t.workSegments?.length?t.workSegments:[{...t,rateBasis:priced(s,staffId,t)}]).flatMap((w:any)=>(w.rateBasis.site||s.staff.find(p=>p.id===staffId)?.site||'')===site?w.rateBasis.segments.map((p:any)=>({kind:'work',id:t.id,revision:t.revision,date:p.date,minutes:p.minutes,site,job:w.job??'',area:w.area??''})):[]))
}
/** Rebuild from current approved source revisions; pending and superseded time never accrue.
 * Fractional minutes use 1/840 minute units (LCM 30,35,40); no per-punch rounding loss.
 * Annual accrual/use counters reset Jan 1, balance carries to the next year's cap. */
export function sickBalance(s:State,staffId:string,plan:Row,on:string,exclude?:string){
 // Immediate banks do not accrue from work. NYC supplements renew each January;
 // the separate prenatal bank renews after 52 weeks from its first approved use.
 if(['nyc-supplemental','ny-prenatal'].includes(plan.bank)){
  const rule=sickRule(plan,on),start=s.employment.find(e=>e.staffId===staffId)?.startDate
  const year=on.slice(0,4),approved=s.sickuses.filter(u=>u.staffId===staffId&&u.policyId===plan.id&&u.status==='approved'&&u.date<=on).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id))
  let periodStart=year+'-01-01',uses=approved.filter(u=>u.date.startsWith(year))
  if(rule?.grantDays){
   periodStart='';uses=[]
   for(const u of approved){if(!periodStart||u.date>=dayAfter(periodStart,rule.grantDays)){periodStart=u.date;uses=[]}uses.push(u)}
   if(periodStart&&on>=dayAfter(periodStart,rule.grantDays)){periodStart='';uses=[]}
  }
  const retained=uses.length>0
  uses=uses.filter(u=>u.id!==exclude)
  const eligible=rule&&start&&start<=on&&(retained||s.staff.find(w=>w.id===staffId)?.site===plan.site||sickWork(s,staffId,plan.site).some(w=>w.date<=on&&w.date.startsWith(year)))
  const eligibility=sickEligibility(s,staffId,plan,on)
  const granted=eligible&&eligibility.status==='covered'?rule.grantMinutes:0,annualUsed=uses.reduce((n,u)=>n+u.minutes,0)
  const sources:any[]=eligible?[{kind:'grant',date:rule.grantDays?(periodStart||on):[year+'-01-01',start,rule.from].sort().at(-1),creditedMinutes:granted,presetVersion:rule.version},...uses.map(u=>({...u,kind:'use'}))]:[]
  const pending=s.sickuses.filter(u=>u.staffId===staffId&&u.policyId===plan.id&&u.status==='pending').reduce((n,u)=>n+u.minutes,0)
  return {staffId,policyId:plan.id,site:plan.site,asOf:on,preset:rule?.preset,paid:rule?.paid!==false,label:rule?.label??'Not effective',code:rule?.code,balanceMinutes:granted-annualUsed,annualAccrued:0,annualUsed,pendingMinutes:pending,reconciliationRequired:granted<annualUsed,bankBasis:undefined,eligibility,periodStart:rule?.grantDays?periodStart:null,periodEnd:rule?.grantDays&&periodStart?dayAfter(periodStart,rule.grantDays):null,sources}
 }
 const transfers=s.sicktransfers.filter(t=>t.policyId===plan.id&&t.status==='approved'&&(t.donorId===staffId||t.recipientId===staffId)).map(t=>({kind:t.donorId===staffId?'donation given':'donation received',id:t.id,revision:t.revision,date:t.date,minutes:t.minutes}))
 const events=[...transfers,...sickWork(s,staffId,plan.site),...s.sickuses.filter(u=>u.staffId===staffId&&u.policyId===plan.id&&u.status==='approved'&&u.id!==exclude).map(u=>({...u,kind:'use'}))].filter(e=>e.date<=on&&sickRule(plan,e.date)).sort((a,b)=>a.date.localeCompare(b.date)||(a.kind==='work'?-1:1)-(b.kind==='work'?-1:1)||a.id.localeCompare(b.id))
 const firstRule=[...(plan.versions??[]),plan].sort((a,b)=>a.from.localeCompare(b.from))[0]
 let balance=0,annualAccrued=0,annualUsed=0,fraction=0,year=Number(firstRule.from.slice(0,4));const sources:any[]=[]
 const carryTo=(target:number)=>{while(year<target){year++;const retained=sickRule(plan,`${year}-01-01`)??sickRule(plan,`${year-1}-12-31`),rule=retained?sickBankRule(s,staffId,plan,retained,on):undefined;if(rule&&rule.carry!==null)balance=Math.min(balance,rule.carry);annualAccrued=0;annualUsed=0;sources.push({kind:'carry',date:`${year}-01-01`,balanceMinutes:balance,presetVersion:rule?.version})}}
 for(const e of events){carryTo(Number(e.date.slice(0,4)));const retained=sickRule(plan,e.date)!,rule=sickBankRule(s,staffId,plan,retained,on)
  if(e.kind==='work'&&!sickWorkCovered(rule,staffId)){sources.push({...e,creditedMinutes:0,balanceMinutes:balance,policyRevision:rule.revision,presetVersion:rule.version,eligibility:'employer-reviewed exclusion'});continue}
  if(e.kind==='work'){fraction+=e.minutes*(840/rule.denominator);const earned=Math.floor((fraction+1e-8)/840);fraction-=earned*840;const credited=Math.max(0,Math.min(earned,rule.annualAccrual===null?Infinity:rule.annualAccrual-annualAccrued,rule.bankCap===null?Infinity:rule.bankCap-balance));balance+=credited;annualAccrued+=credited;sources.push({...e,creditedMinutes:credited,balanceMinutes:balance,policyRevision:rule.revision,presetVersion:rule.version,...(rule.bankBasis?{bankBasis:rule.bankBasis}:{})})}
  else if(e.kind==='donation received'||e.kind==='donation given'){balance+=e.kind==='donation received'?e.minutes:-e.minutes;sources.push({...e,balanceMinutes:balance})}
  else{balance-=e.minutes;annualUsed+=e.minutes;sources.push({...e,balanceMinutes:balance})}
 }
 carryTo(Number(on.slice(0,4)))
 const retainedCurrent=sickRule(plan,on),current=retainedCurrent?sickBankRule(s,staffId,plan,retainedCurrent,on):undefined,pending=s.sickuses.filter(u=>u.staffId===staffId&&u.policyId===plan.id&&u.status==='pending').reduce((n,u)=>n+u.minutes,0)
 return {staffId,policyId:plan.id,site:plan.site,asOf:on,preset:current?.preset,paid:current?.paid!==false,label:current?.label??'Not effective',code:current?.code,balanceMinutes:balance,annualAccrued,annualUsed,pendingMinutes:pending,reconciliationRequired:balance<0,permittedReasons:current?sickReasons(current,on):[],purposeRules:current?.purposeRules,bankBasis:current?.bankBasis,eligibility:sickEligibility(s,staffId,plan,on),sources,...(plan.bank==='vacation'?{bank:plan.bank,increment:current?.increment}: {})}
}
export function sickReports(s:State,on:string,staffId?:string){return s.sickpolicies.flatMap(p=>s.staff.filter(w=>!w.erased_at&&(!staffId||w.id===staffId)).map(w=>sickBalance(s,w.id,p,on)).filter(r=>r.sources.some(x=>x.kind!=='carry')||r.pendingMinutes||s.staff.find(w=>w.id===r.staffId)?.site===p.site))}
function useAllowed(s:State,u:any,minutes:number){
 const plan=get(s,'sickpolicies',u.policyId),retained=sickRule(plan,u.date);need(retained,'Leave policy is not effective',409);const rule=sickBankRule(s,u.staffId,plan,retained,u.date)
 const start=s.employment.find(e=>e.staffId===u.staffId)?.startDate
 need(!rule.wait||start&&u.date>=dayAfter(start,rule.wait),'Waiting period is not complete or employment start date is missing',409)
 const eligibility=sickEligibility(s,u.staffId,plan,u.date);need(eligibility.status==='covered',eligibility.label,409)
 need(minutes%rule.increment===0,'Use the policy usage increment',409)
 need(!u.policyRevision||u.policyRevision===rule.revision,'Leave policy changed; reject and resubmit the request',409)
 const balance=sickBalance(s,u.staffId,plan,u.date,u.id)
 need(balance.balanceMinutes>=minutes,'Insufficient accrued leave balance',409)
 need(rule.annualUse===null||balance.annualUsed+minutes<=rule.annualUse,'Annual paid-leave use limit exceeded',409)
 if(plan.bank==='vacation'){
  const laterDates=new Set(s.sickuses.filter(x=>x.id!==u.id&&x.policyId===plan.id&&x.staffId===u.staffId&&x.status==='approved'&&x.date>u.date).map(x=>x.date))
  const projected={...s,sickuses:[...s.sickuses.filter(x=>x.id!==u.id),{...u,id:u.id??'',status:'approved',minutes}]}
  for(const date of laterDates){
   const after=sickBalance(projected,u.staffId,plan,date),laterRule=sickRule(plan,date)!
   need(after.balanceMinutes>=0&&(laterRule.annualUse===null||after.annualUsed<=laterRule.annualUse),'This request would overdraw previously approved vacation PTO',409)
  }
 }
}
export function vacationApprovalIssue(s:State,use:Row){
 try{
  useAllowed(s,use,use.minutes)
  need(rateAt(s,use.staffId,'',use.date).cents!==null,'Set the employee rate first',409)
  return null
 }catch(error){
  if(error instanceof Error&&'status' in error&&error.status===409)return error.message
  throw error
 }
}
function recordPaidDecision(c:Context,u:Row,decision:string,reference:string){
 if(decision==='approved'){
  useAllowed(c.s,u,u.minutes)
  need(!c.s.sickuses.some(x=>x.id!==u.id&&x.reference===reference)&&!c.s.holidaypay.some(x=>x.reference===reference),'Paid-service reference is already used',409)
  const credit=c.s.acaCredits.find(x=>x.reference===reference)
  need(u.paid!==false||!credit,'Unpaid leave cannot use a paid-service credit reference',409)
  need(!credit||credit.staffId===u.staffId&&credit.date===u.date&&credit.minutes===u.minutes,'Paid-service reference conflicts with ACA credit',409)
 }
 const rate=u.paid===false?{cents:0}:rateAt(c.s,u.staffId,'',u.date)
 if(decision==='approved')need(rate.cents!==null,'Set the employee rate first',409)
 return put(c,'sickuses',{...u,status:decision,reference,rateCents:rate.cents,costCents:rate.cents===null?null:Math.round(u.minutes*rate.cents/60),decidedBy:c.a.id,decidedAt:c.now},u)
}
export function decideVacation(c:Context,use:Row,decision:string){
 need(use.bank==='vacation'&&use.status==='pending','Vacation request already decided',409)
 recordPaidDecision(c,use,decision,decision==='approved'?'vacation:'+use.id:'')
}
export function sickCommand(c:Context,name:string,p:Record<string,any>){
 const vacation=name==='vacationpolicy.save'||name==='vacation.request'
 if(!name.startsWith('sick')&&!vacation)return
 if(name==='sickworker.save')return sickWorkerCommand(c,name,p)
 if(name.startsWith('sicktransfer.'))return sickTransferCommand(c,name,p)
 if(name==='sickpolicy.save'||name==='vacationpolicy.save'){
  need(c.a.role==='owner','Owner required',403)
  const policyFields=['id','revision','site','from','code','denominator','annualAccrual','bankCap','carry','annualUse','wait','increment']
  keys(p,vacation?policyFields:[...policyFields,'preset','reasons','normalDayMinutes','employeeCount','incomeAboveMillion','incomeAtLeastMillion','fullTimeEquivalents','portland','domesticWorkers','chainLocations','donations'])
  const presetId=vacation?'employer':p.preset
  const site=text(p.site,'cafe',80,vacation),bank=vacation?'vacation':presetId==='NYC_UPFRONT'?'nyc-supplemental':presetId==='NY_PRENATAL'?'ny-prenatal':'accrued',old=c.s.sickpolicies.find(x=>x.site===site&&(x.bank??'accrued')===bank);need(!p.id||old?.id===p.id,'Add a separate policy for a different leave bank',409);if(old){need(p.id===old.id,'Reload the existing policy',409);exact(old,p)}
  const from=date(p.from,'effective date');need(bank!=='nyc-supplemental'||from>='2026-02-22','NYC supplemental entitlement starts February 22, 2026');need(bank!=='ny-prenatal'||from>='2025-01-01','New York prenatal entitlement starts January 1, 2025');need(!old||from>old.from,'New versions take effect after the prior version',409)
  if(vacation&&old)need(!c.s.sickuses.some(u=>u.policyId===old.id&&u.status==='approved'&&u.date>=from),'Choose an effective date after already approved vacation PTO',409)
  const normalDayMinutes=integer(Number(p.normalDayMinutes??480),'longest normal workday minutes',1,1440)
  const preset=sickPreset(presetId,normalDayMinutes)
  need(preset||presetId==='employer','Choose a listed preset or employer-configured')
  const cap=(v:any,label:string)=>v===''||v===null||v===undefined?null:integer(Number(v),label,0,60000)
  const custom=preset??{denominator:integer(Number(p.denominator),'worked minutes per leave minute',1,840),annualAccrual:cap(p.annualAccrual,'annual accrual cap'),bankCap:cap(p.bankCap,'bank cap'),carry:cap(p.carry,'carryover cap'),annualUse:cap(p.annualUse,'annual use cap'),wait:integer(Number(p.wait),'waiting days',0,365),increment:integer(Number(p.increment),'usage increment',1,480),reasons:['employer-approved'],source:'Employer configuration',version:'employer',paid:true,label:'Employer-configured, unmaintained'}
  const coverage=sickCoverage(presetId,p,need,integer)
  const {versions,...prior}:any=old??{}
  return put(c,'sickpolicies',{...custom,...(vacation?{label:'Vacation PTO',version:'vacation',reasons:[]}:{}),coverage,workerCoverage:old&&old.preset===presetId?old.workerCoverage:[],donations:['OR','OR_UNPAID'].includes(presetId)&&p.donations==='yes',preset:presetId,bank,site,from,code:text(p.code,'mapped paid-leave code',80),by:c.a.id,at:c.now,versions:old?[...(versions??[]),prior]:[]},old)
 }
 if(name==='sick.request'||name==='vacation.request'){
  keys(p,vacation?['policyId','start','end','minutes']:['policyId','start','end','minutes','purpose'])
  const staffId=self(c.a)!,plan=get(c.s,'sickpolicies',p.policyId),w=window(p,1),on=localDate(w.start,c.s.timezone)
  need(vacation===(plan.bank==='vacation'),'Choose a policy for this leave type',409)
  if(vacation){
   const home=c.s.staff.find(w=>w.id===staffId)?.site??''
   need(plan.site===home||sickWork(c.s,staffId,plan.site).some(work=>work.date<=on),'Not found',404)
  }
  need(localDate(new Date(Date.parse(w.end)-1).toISOString(),c.s.timezone)===on,'Request one venue date at a time')
  const retained=sickRule(plan,on);need(retained,'Policy is not effective',409);const rule=sickBankRule(c.s,staffId,plan,retained,on)
  if(!vacation)need(sickReasons(rule,on).includes(p.purpose),'Choose a listed permitted reason effective on the absence date')
  const minutes=integer(Number(p.minutes),'paid-leave minutes',1,1440);need(minutes<=(Date.parse(w.end)-Date.parse(w.start))/60000,'Paid minutes exceed the absence')
  need(!c.s.leave.some(l=>l.staffId===staffId&&['approved','pending'].includes(l.status)&&overlap(l,w)),'Leave overlaps an existing request',409)
  const facts={staffId,policyId:plan.id,site:plan.site,date:on,...w,minutes,paid:rule.paid!==false,bankBasis:rule.bankBasis??'',...(vacation?{bank:plan.bank,category:'vacation'}:{purpose:p.purpose})};useAllowed(c.s,facts,minutes)
  const flags=vacation?requestFlags(c,{staffId,...w}):[]
  const leave=put(c,'leave',{staffId,...w,reason:vacation?'Vacation PTO':rule.paid===false?'Unpaid leave':'Paid leave',status:'pending',requestedBy:c.a.id,requestedAt:c.now,...(vacation?{vacationMinutes:minutes}:{}),...(flags.length?{flags}:{})})
  return put(c,'sickuses',{...facts,leaveId:leave.id,status:'pending',policyRevision:rule.revision,presetVersion:rule.version,code:rule.code,requestedBy:c.a.id,requestedAt:c.now})
 }
 need(c.a.role==='owner','Only the owner reviews private paid-leave use',403)
 if(name==='sick.decide'){
  keys(p,['id','revision','decision','reference']);const u=get(c.s,'sickuses',p.id);need(u.bank!=='vacation','Review vacation requests in Schedule',409);exact(u,p);need(u.status==='pending','Request already decided',409);need(u.staffId!==c.a.staffId&&u.requestedBy!==c.a.id,'You cannot decide your own leave',403);need(['approved','rejected'].includes(p.decision),'Choose approve or reject')
  const leave=get(c.s,'leave',u.leaveId),reference=p.decision==='approved'?text(p.reference,'paid-service source reference',120):''
  if(p.decision==='approved')need(!c.s.shifts.some(x=>x.staffId===u.staffId&&x.status==='published'&&overlap(x,u)),'Remove the conflicting published shift before approving leave',409)
  put(c,'leave',{...leave,status:p.decision,decidedBy:c.a.id,decidedAt:c.now},leave)
  return recordPaidDecision(c,u,p.decision,reference)
 }
 if(name==='sick.correct'){
  keys(p,['id','revision','minutes','reason']);const u=get(c.s,'sickuses',p.id);exact(u,p);need(u.status==='approved','Only approved use can be corrected',409);need(u.staffId!==c.a.staffId,'You cannot correct your own leave',403)
  const minutes=integer(Number(p.minutes),'paid minutes',0,1440);need(minutes<=(Date.parse(u.end)-Date.parse(u.start))/60000,'Paid minutes exceed the absence');if(minutes)useAllowed(c.s,u,minutes)
  const {versions,...prior}=u
  if(u.bank==='vacation'){
   const leave=get(c.s,'leave',u.leaveId)
   put(c,'leave',{...leave,vacationMinutes:minutes},leave)
  }
  return put(c,'sickuses',{...u,minutes,costCents:Math.round(minutes*u.rateCents/60),versions:[...(versions??[]),prior],correctedBy:c.a.id,correctedAt:c.now,reason:text(p.reason,'correction reason',500)},u)
 }
}
export function sickLines(c:Context){
 return c.s.sickuses.filter(u=>u.status==='approved'&&u.paid!==false&&!heldByPeriod(c.s,u)).map(u=>{const prior=c.s.batches.filter(b=>['exported','acknowledged'].includes(b.status)).flatMap(b=>b.lines).filter((l:any)=>l.sickUseId===u.id),report=sickBalance(c.s,u.staffId,get(c.s,'sickpolicies',u.policyId),u.date)
  return {sickLine:true,sickUseId:u.id,revision:u.revision,staffId:u.staffId,payrollId:c.s.staff.find(p=>p.id===u.staffId)?.payroll_id,start:u.start,end:u.end,minutes:u.minutes-prior.reduce((n:number,l:any)=>n+l.minutes,0),costCents:u.costCents-prior.reduce((n:number,l:any)=>n+l.costCents,0),payCode:u.code,policyId:u.policyId,policyRevision:u.policyRevision,presetVersion:u.presetVersion,balanceMinutes:report.balanceMinutes,sourceReference:u.reference,...(u.bank==='vacation'?{leaveType:'vacation',site:u.site}:{})}
 }).filter(l=>l.minutes||l.costCents)
}
export function sickCsv(s:State,on:string){
 const cell=(v:any)=>{const raw=String(v??''),safe=typeof v!=='number'&&/^[\s]*[=+@-]/.test(raw)?"'"+raw:raw;return '"'+safe.replaceAll('"','""')+'"'}
 const lines=[['payroll_id','staff_id','site','as_of','preset','policy_id','balance_minutes','annual_accrued_minutes','annual_used_minutes','pending_minutes','paid','pay_code','source_id','source_revision','source_minutes','credited_minutes','bank_basis']]
 for(const r of sickReports(s,on)){const person=s.staff.find(p=>p.id===r.staffId)!;const base=[person.payroll_id??'',r.staffId,r.site,on,r.preset,r.policyId,r.balanceMinutes,r.annualAccrued,r.annualUsed,r.pendingMinutes,r.paid,r.code];lines.push([...base,'','','','',r.bankBasis??''] as string[]);for(const e of r.sources){
   const rule=sickRule(get(s,'sickpolicies',r.policyId),e.date),source=[...base]
   source[4]=rule?.preset;source[10]=e.paid??(rule?.paid!==false);source[11]=e.code??rule?.code
   lines.push([...source,e.id??'',e.revision??'',e.minutes??'',e.creditedMinutes??'',e.bankBasis??''] as string[])
  }}
 return lines.map(l=>l.map(cell).join(',')).join('\r\n')+'\r\n'
}
