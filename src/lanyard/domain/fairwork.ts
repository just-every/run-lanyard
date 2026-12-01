import {type Actor,type Context,type Row,type State,keys,text,integer,need,put,get,exact,self,work} from './model'
import {localDate} from './settings'
import {fairworkCoverage} from './fairwork-catalog'
const number=(v:unknown,label:string)=>integer(typeof v==='string'?Number(v):v,label,0,10000000)

function currentProposal(s:State,review:Row,now:string){
 if(!review.consentRequired||!review.proposed||s.fairworkreviews.some(r=>r.shiftId===review.shiftId&&r.sequence>review.sequence))return false
 return Date.parse(now)<Math.min(Date.parse(review.before.start),Date.parse(review.proposed.start))
  &&s.shifts.some(x=>x.id===review.shiftId&&x.revision===review.shiftRevision&&x.staffId===review.staffId&&x.site===review.site&&x.status==='published')
  &&s.fairworkpolicies.some(x=>x.id===review.policyId&&x.revision===review.policyRevision)
  &&s.staff.some(x=>x.id===review.staffId&&x.active&&!x.erased_at)
}

function consentView(consent:Row,review:Row,current:boolean):Row{
 return {...consent,shiftId:review.shiftId,shiftRevision:review.shiftRevision,
  before:{...review.before,breakMinutes:review.proposed.breakMinutes},proposed:review.proposed,current}
}

export function fairworkConsentFor(s:State,a:Actor,now:string){
 if(a.role==='agent')return {consent:[],requestable:[]}
 const owner=a.role==='owner'
 const requests=s.fairworkconsents.filter(r=>owner||(a.staffId&&r.staffId===a.staffId))
 const consent=requests.flatMap(request=>{
  const review=s.fairworkreviews.find(r=>r.id===request.reviewId&&r.revision===request.reviewRevision)
  return review?[consentView(request,review,currentProposal(s,review,now))]:[]
 }).sort((a,b)=>b.requestedAt.localeCompare(a.requestedAt))
 const requestable=owner?s.fairworkreviews.filter(r=>!requests.some(x=>x.reviewId===r.id)&&currentProposal(s,r,now)).map(r=>r.id):[]
 return {consent,requestable}
}

/** Owner-reviewed applicability, consequence previews and personal consent. */
export function fairworkCommand(c:Context,name:string,p:Record<string,any>){
 if(!name.startsWith('fairwork.'))return undefined
 if(name==='fairwork.consent.respond'){
  keys(p,['id','revision','decision'])
  const staffId=self(c.a),id=text(p.id,'consent request')
  const request=c.s.fairworkconsents.find(r=>r.id===id&&r.staffId===staffId)
  need(request,'Only the affected employee can respond to this request',403)
  exact(request,p)
  const review=get(c.s,'fairworkreviews',request.reviewId)
  need(request.status==='pending'&&review.revision===request.reviewRevision&&currentProposal(c.s,review,c.now),'This shift change request is no longer current',409)
  need(['accepted','declined'].includes(p.decision),'Choose accept or decline')
  const result=put(c,'fairworkconsents',{...request,status:p.decision,decidedBy:c.a.id,decidedAt:c.now},request)
  return consentView(result,review,true)
 }
 need(c.a.role==='owner','Owner required for fair-workweek review',403)
 if(name==='fairwork.consent.request'){
  keys(p,['id','revision'])
  const review=get(c.s,'fairworkreviews',p.id)
  exact(review,p)
  need(currentProposal(c.s,review,c.now),'Choose a current saved shift change requiring consent',409)
  need(!c.s.fairworkconsents.some(r=>r.reviewId===review.id),'Consent has already been requested for this review',409)
  const request=put(c,'fairworkconsents',{reviewId:review.id,reviewRevision:review.revision,staffId:review.staffId,site:review.site,status:'pending',requestedBy:c.a.id,requestedAt:c.now})
  return consentView(request,review,true)
 }
 if(name==='fairwork.save'){
  keys(p,['site','revision','preset','industry','employees','locations','localEmployees','subjectToBusinessTax','reason'])
  const site=text(p.site,'site',80),old=c.s.fairworkpolicies.find(r=>r.site===site)
  if(old)exact(old,p)
  const preset=text(p.preset,'jurisdiction',100),industry=text(p.industry,'industry',80),employees=number(p.employees,'worldwide employees'),locations=number(p.locations,'worldwide locations'),localEmployees=number(p.localEmployees,'local employees')
  need(localEmployees<=employees,'Local employees exceed worldwide employees')
  const subjectToBusinessTax=p.subjectToBusinessTax===true||p.subjectToBusinessTax==='on'
  const coverage=fairworkCoverage(preset,industry,employees,locations,localEmployees,subjectToBusinessTax)
  const policy=put(c,'fairworkpolicies',{site,preset,industry,employees,locations,localEmployees,subjectToBusinessTax,...coverage,reason:text(p.reason,'review reason',500),by:c.a.id,at:c.now,versions:old?[...(old.versions??[]),(({versions,...v})=>v)(old)]:[]},old)
  // Restore the prior employer choice when a preset no longer activates the flag.
  const offer=c.s.offerrules.find(r=>r.site===site),activate=Boolean(coverage.covered&&coverage.rule?.accessToHours)
  if(activate||offer?.fairworkPolicyId){
   const priorAccess=offer?.fairworkPolicyId?Boolean(offer.fairworkPriorAccess):Boolean(offer?.accessToHours)
   put(c,'offerrules',{...offer,site,order:offer?.order??'all',accessToHours:activate||priorAccess,fairworkPolicyId:activate?policy.id:null,fairworkPriorAccess:activate?priorAccess:null,savedBy:c.a.id,savedAt:c.now},offer)
  }
  c.entity=policy.id;return policy
 }
 if(name==='fairwork.preview'){
  keys(p,['shiftId','shiftRevision','action','start','end','reason','exception'])
  need(!p.exception,'Exceptions are not authorized by this review; no obligation is waived',409)
  const shift=get(c.s,'shifts',p.shiftId);exact(shift,{revision:number(p.shiftRevision,'shift revision')})
  need(shift.status==='published','Choose a current published shift',409)
  const policy=c.s.fairworkpolicies.find(r=>r.site===shift.site);need(policy,'Review this cafe coverage first',409)
  need(['change','cancel'].includes(p.action),'Choose change or cancel')
  const proposed=p.action==='cancel'?null:work({start:p.start,end:p.end,breakMinutes:shift.breakMinutes})
  need(!proposed||proposed.start!==shift.start||proposed.end!==shift.end,'Change the shift time')
  const rule=policy.covered?policy.rule:null,noticeMinutes=Math.floor((Math.min(Date.parse(shift.start),proposed?Date.parse(proposed.start):Infinity)-Date.parse(c.now))/60000)
  need(noticeMinutes>=0,'Review a change before the shift starts',409)
  const insideNotice=Boolean(rule?.noticeDays&&noticeMinutes<rule.noticeDays*1440)
  const added=proposed?Math.max(0,proposed.minutes-shift.minutes):0,lost=proposed?Math.max(0,shift.minutes-proposed.minutes):shift.minutes
  const neighbors=c.s.shifts.filter(x=>x.status==='published'&&x.staffId===shift.staffId&&x.id!==shift.id)
  const gaps=proposed?neighbors.flatMap(x=>x.end<=proposed.start?[{shiftId:x.id,minutes:(Date.parse(proposed.start)-Date.parse(x.end))/60000}]:proposed.end<=x.start?[{shiftId:x.id,minutes:(Date.parse(x.start)-Date.parse(proposed.end))/60000}]:[]):[]
  const shortRest=rule?.restMinutes?gaps.filter(g=>{const other=neighbors.find(x=>x.id===g.shiftId)!;const first=other.end<=proposed!.start?other:proposed!,second=other.end<=proposed!.start?proposed!:other;return g.minutes<rule.restMinutes&&localDate(first.start,c.s.timezone)!==localDate(second.start,c.s.timezone)}):[]
  // Core employer-requested change only. Statutory exceptions require a separate reviewed implementation.
  const premiumInputs=insideNotice?[...(added>(rule.id==='Oregon'?30:0)||proposed&&proposed.minutes===shift.minutes?[{kind:'change',minutes:60,multiplier:1}]:[]),...(lost>0?[{kind:'lost-hours',minutes:lost,multiplier:0.5}]:[])]:[]
  const record=put(c,'fairworkreviews',{sequence:c.s.version+1,staffId:shift.staffId,site:shift.site,policyId:policy.id,policyRevision:policy.revision,policy:{...policy,versions:undefined},shiftId:shift.id,shiftRevision:shift.revision,before:{start:shift.start,end:shift.end,minutes:shift.minutes},proposed,action:p.action,insideNotice,noticeMinutes,consentRequired:Boolean(rule&&(insideNotice&&proposed||shortRest.length)),shortRest,premiumInputs,postings:c.s.postings.filter(r=>r.rosterId===shift.rosterId).map(r=>({id:r.id,revision:r.revision,postedAt:r.postedAt})),reason:text(p.reason,'review reason',500),by:c.a.id,at:c.now,status:'review-only',boundary:'Preview only. Publishing a change requires a separate action.'})
  return record
 }
 return undefined
}
