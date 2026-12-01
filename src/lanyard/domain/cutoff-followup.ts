import {type Context,type Row,type State,put} from './model'
import {provisional} from './closerules'
import {periodOf} from './periods'

const DEFAULT_CLOSE_RULE={graceMinutes:15,capHours:12}

/** One request per missed clock-out, even if the owner reviews the cutoff again. */
export function reconcileCutoffFollowups(c:Context) {
 const {s,now}=c,requested=new Set(s.cutoffcases.map(r=>r.clockId))
 const cutoffs=s.cutoffs.filter(r=>r.cutoffAt>now&&s.paytemplates.some(t=>t.id===r.templateId&&t.revision===r.templateRevision&&t.approved===true))
 if(!cutoffs.length)return
 for(const clock of s.clocks) {
  if(requested.has(clock.id))continue
  const close=provisional(s,clock,now,DEFAULT_CLOSE_RULE)
  if(!close)continue
  if(!s.staff.some(p=>p.id===clock.staffId&&p.active&&!p.erased_at))continue
  const period=periodOf(s,clock),cutoff=cutoffs.find(r=>r.periodId===period?.id)
  if(!cutoff||period?.status!=='open')continue
  put(c,'cutoffcases',{staffId:clock.staffId,clockId:clock.id,cutoffId:cutoff.id,cutoffRevision:cutoff.revision,cutoffAt:cutoff.cutoffAt,requestedAt:now,eligibleAt:close.due})
 }
}

export const cutoffCaseFor=(s:State,clockId:string|undefined)=>s.cutoffcases.find(r=>r.clockId===clockId)
export const cutoffEligibility=(s:State,clock:Row,request:Row)=>
 request.eligibleAt??provisional(s,clock,request.requestedAt,DEFAULT_CLOSE_RULE)?.due??request.requestedAt

/** Recipient inbox only. Reviewers receive the linked timesheet through the usual Time queue. */
export function cutoffFollowupsFor(s:State,staffId:string|undefined) {
 if(!staffId)return []
 return s.cutoffcases.filter(r=>r.staffId===staffId).map(r=>{
  const clock=s.clocks.find(k=>k.id===r.clockId),time=s.timesheets.find(t=>t.id===clock?.timesheetId)
  return {id:r.id,revision:r.revision,clockId:r.clockId,start:clock?.start,cutoffAt:r.cutoffAt,requestedAt:r.requestedAt,
   status:time?.status==='approved'||time?.status==='superseded'?'approved':time?.status==='returned'?'returned':time?'awaiting_approval':'awaiting_reply',
   timeId:time?.id,approvedAt:time?.approvedAt,receivedClockOut:Boolean(time&&!time.cutoffReply)}
 })
}
