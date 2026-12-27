import {demandGenerationPanel} from './fairness-compare'
import {localDay,localWeekday,html,t as tr} from '../localization'
import {laborCostCard} from './labor-cost'
import {aiScheduleCard} from './ai-schedule'
import {fairnessCard} from './fairness'
// Schedule: the owner-picked week shift calendar, then the week's draft and planning.
import {scheduleHolidays} from './holidays'
import {h,manager,self,form,exact,field,outcome,titleRow,rows,staffOf} from './shared'
import {type Week} from './week'
import {grid,link} from './grid'
import {offerCards} from './callout'
import {swapCards} from './swaps'
import {openShiftCards} from './openshifts'
import {overtimeCard} from './overtime'
import {historyCard} from './history'
import {askbar} from './askbar'
import {planner} from './planner'
import {conflictList,weekControls} from './shell'
import {day} from './format'
import {reviewCard} from './schedule-review'
import {dashboardCard} from './dashboard'
import {shiftworkCard} from './shiftwork'
import {acaWarnings} from './aca'

function draftBanner(s:any,w:Week,back:string,extras:any) {
 const result=outcome(extras),conflicts=result?.conflicts?.length?conflictList(s,result.conflicts,w.tz,result.shifts??[]):''
 if(!w.draft)return ''
 const reason=w.published?field('reason',tr(s,'Reason for this revision (optional)'),'','text','maxlength="280"'):''
 const replacement=w.published&&w.view==='draft'?html(s)`<p class="banner-sub">Publishing the whole week requires fresh confirmation for every shift, including unchanged shifts.</p>`:''
 const publish=manager(s)?form('roster.publish',back,exact(w.draft)+reason,tr(s,'Publish this revision'),'','primary'):''
 const text=w.view==='draft'?html(s)`Draft revision ${h(w.draft.revision)} of the week of ${h(localDay(s,w.week))}${w.published?html(s)` · <a href="${h(link(w,{view:null}))}">Show the published week</a>`:''}`:html(s)`A new draft of this week is ready · <a href="${h(link(w,{view:'draft'}))}">Review draft revision ${h(w.draft.revision)}</a>`
 return html(s)`<div class="banner${conflicts?' warn':''}"><div><p>${text}</p>${replacement}${conflicts?html(s)`<p class="banner-sub">Review these before publishing:</p>${conflicts}`:''}</div>${w.view==='draft'?publish:''}</div>`
}
export function schedule(s:any,w:Week,extras:any,now:number,back:string,q:URLSearchParams,inbox:string) {
 const home=w.site||staffOf(s,s.actor.staffId)?.site,title=manager(s)?`${w.site||tr(s,'All locations')} · ${w.headcount} staff`:html(s)`${home?home+' · ':''}My shifts`
 const noPeople=manager(s)&&!rows(s,'staff').length?html(s)`<div class="banner"><p>Add your team in People first, then build the week here.</p><a class="button primary" href="/app/people#add">Add people</a></div>`:''
 const manage=manager(s),history=historyCard(s,w,manage,q)
 const swaps=swapCards(s,w.tz,back),open=openShiftCards(s,w.tz,back)
 const due=rows(s,'notices').length+rows(s,'eventnotices').filter(n=>n.actionable).length+
  (s.actor.staffId?rows(s,'schedulenotices').filter(n=>n.actionable).length:0)
 const jump=(target:string,label:string)=>html(s)`<a href="#${target}">${h(tr(s,label))}</a>`
 const tools=html(s)`<details class="menu schedule-tools"><summary>${h(tr(s,'Schedule tools'))}<span class="chev" aria-hidden="true"></span></summary>
  <div class="menu-list right">
   ${open?jump('open-shifts','Open shifts'):''}${swaps?jump('swap-requests','Shift swaps'):''}
   ${self(s)?jump('my-availability','My availability and time off'):''}
   ${jump('time-off','Time off')}${jump('availability','Availability')}
   ${history?jump('changes',manage?'Schedule changes':'Changes to my shifts'):''}
   ${manage&&w.published?jump('print','Print and post'):''}
   ${s.actor.staffId?html(s)`<a href="/app/calendar#my-calendar">Manage my calendar subscription</a>`:''}
  </div></details>`
 const toolbar=html(s)`<div class="week-tools">${weekControls(s,w,q)}
  <a class="inbox-link" href="#inboxes">${h(tr(s,'Inbox'))} <strong>${due}</strong></a>${tools}
  ${manage?html(s)`<a class="button primary" href="#plan">${h(tr(s,w.roster?'Edit this week':'Build this week'))}</a>`:''}
 </div>`
 const review=reviewCard(s,s.scheduleReviews?.find((r:any)=>r?.week===w.week),w.tz)
 return html(s)`${titleRow(title,s,now)}${manage?dashboardCard(s):''}${toolbar}
  ${noPeople}${scheduleHolidays(s,w)}${offerCards(s,w.tz,back)}
  ${review}${draftBanner(s,w,back,extras)}
  <section class="schedule" aria-label="Schedule">${grid(s,w,now,back,q)}</section>
  ${manage?'':history}${shiftworkCard(s,w,back)}${askbar(s)}
  <div id="inboxes" tabindex="-1">${inbox}</div>
  <div id="swap-requests">${swaps}</div>${open}${manage?overtimeCard(s,w.week,w.tz,back):''}${acaWarnings(s)}
  <div class="below">${laborCostCard(extras.result?.cost,back)}${planner(s,w,back,extras)}${aiScheduleCard(s,w,back)}${fairnessCard(extras.result?.fairness,extras.result?.fairnessCompare,s)}${extras.result?.fairness?demandGenerationPanel(s,w.week,extras.result.fairness.site,q,extras.result?.generation,extras.result?.demandComparison):''}</div>
  ${manage?history:''}`
}
