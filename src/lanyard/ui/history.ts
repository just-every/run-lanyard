import branding from '../../branding.json'
import {localDay,html,t as tr} from '../localization'
import {revisionDiff} from '../domain/history'
import {h,rows,card,person,hidden} from './shared'
import {clock,dateKey,zoneName} from './format'
import {confirmedOn,link,shiftLink,shiftTime} from './grid'
import {type Week} from './week'

const verb:Record<string,string>={created:'Published',moved:'Moved',reassigned:'Reassigned',republished:'Republished unchanged',canceled:'Canceled',swapped:'Swapped',covered:'Covered after call-out',acknowledged:'Acknowledged'}
function noticeText(s:any,value:string){
 if(value==='not sent: in-app schedule only until NOTICE-001')return tr(s,'No notice sent. In-app schedule only.')
 return value.replace(/In Lanyard: (superseded|employee acknowledged|available; not acknowledged); external delivery not attempted/g,source=>tr(s,source.replace('Lanyard','{brand}'),{brand:branding.name}))
}

function interval(s:any,x:any,tz:string){
 return `${localDay(s,dateKey(x.start,tz))} · ${shiftTime(s,x,tz)}`
}
const stamp=(s:any,at:string,tz:string)=>`${localDay(s,dateKey(at,tz))}, ${clock(at,tz)} ${zoneName(tz)}`

function historyEvent(s:any,e:any,tz:string){
 const was=e.from?.start&&(e.from.start!==e.start||e.from.end!==e.end)
 const previous=was?html(s)` (was ${h(interval(s,e.from,tz))})`:''
 const from=e.from?.staffId&&e.from.staffId!==e.staffId?html(s)` (from ${h(person(s,e.from.staffId))})`:''
 const employee=e.staffId&&e.action!=='acknowledged'?` · ${h(person(s,e.staffId))}`:''
 const shift=e.shiftRevision?html(s)` · Shift revision ${h(e.shiftRevision)}`:''
 const action=e.shiftRevision?tr(s,'Acknowledged shift'):tr(s,verb[e.action]??e.action)
 const notice=e.notice?html(s)`<small>Notice · ${h(noticeText(s,e.notice))}</small>`:''
 return html(s)`<li><strong>${h(action)}</strong> · Week revision ${e.weekRevision}${shift}
  <span>${h(interval(s,e,tz))}${e.site?` · ${h(e.site)}`:''}${employee}${from}${previous}</span>
  <span>${h(e.by)} · ${h(stamp(s,e.at,tz))}${e.reason?` · “${h(e.reason)}”`:''}</span>${notice}</li>`
}

function lineItem(s:any,w:Week,line:string,events:any[],current:any){
 const last=events[events.length-1],who=last.staffId??last.from?.staffId
 const changed=events.some(e=>!['created','acknowledged','republished'].includes(e.action))
 const receipt=current?.confirmedAt&&events.find(e=>e.action==='acknowledged'&&e.at===current.confirmedAt&&e.staffId===current.staffId)
 const status=current?(current.confirmedAt?confirmedOn(s,receipt):tr(s,'Needs confirmation')):tr(s,verb[last.action])
 return html(s)`<li><details${changed?' open':''}>
  <summary><span><strong>${h(interval(s,current??last,w.tz))}</strong>${last.site?` · ${h(last.site)}`:''}${who?` · ${h(person(s,who))}`:''}
   <span class="line-status">${h(status)}</span></span></summary>
  ${current?html(s)`<a class="text-link" href="${h(shiftLink(w,current))}#current-${h(line)}">Review current shift</a>`:''}
  <ol class="history" id="history-${h(line)}">${events.map(e=>historyEvent(s,e,w.tz)).join('')}</ol>
 </details></li>`
}

function comparison(s:any,w:Week,from:any,to:any) {
 const shifts=(r:any)=>rows(s,'shifts').filter(x=>x.rosterId===r.id&&['published','superseded'].includes(x.status))
 const diff=revisionDiff(s,shifts(from),shifts(to))
 const describe=(x:any)=>html(s)`${h(person(s,x.staffId))} · ${h(x.site)} · ${h(interval(s,x,w.tz))} · ${h(x.minutes)} min`
 const totals=(values:Record<string,number>,label:(id:string)=>string)=>Object.entries(values).map(([key,minutes])=>
  html(s)`<li>${h(label(key))} · ${minutes>0?'+':''}${minutes} min</li>`).join('')
 const people=totals(diff.minutesByPerson,id=>person(s,id)),sites=totals(diff.minutesBySite,site=>site||tr(s,'All locations'))
 const changes=[
  ...diff.changed.map(row=>html(s)`<li><strong>Changed</strong><br>${describe(row.before)}<br>→ ${describe(row.after)}</li>`),
  ...diff.removed.map(row=>html(s)`<li><strong>Removed</strong><br>${describe(row)}</li>`),
  ...diff.added.map(row=>html(s)`<li><strong>Added</strong><br>${describe(row)}</li>`),
 ]
 return html(s)`<div class="revision-diff">
  <h3>Week revision ${w.publications.indexOf(from)+1} → ${w.publications.indexOf(to)+1}</h3>
  <p>${diff.changed.length} changed · ${diff.added.length} added · ${diff.removed.length} removed</p>
  <ul>${changes.join('')}</ul>
  ${people?html(s)`<h4>Net change by person</h4><ul>${people}</ul>`:''}
  ${sites?html(s)`<h4>Net change by location</h4><ul>${sites}</ul>`:''}
  ${people||sites?'':html(s)`<p>No net change in scheduled hours.</p>`}
 </div>`
}

function revisionTools(s:any,w:Week,q:URLSearchParams) {
 const revisions=w.publications,n=revisions.length
 const csv=html(s)`<a class="text-link" href="/api/lanyard/weeks/${h(w.week)}/changes.csv">Export change log (CSV)</a>`
 if(n<2)return html(s)`<p class="note">1 published revision · ${csv}</p>`
 const first=revisions[0],last=revisions[n-1]
 const requested=q.has('compareFrom')||q.has('compareTo')
 const from=revisions.find(r=>r.id===q.get('compareFrom')),to=revisions.find(r=>r.id===q.get('compareTo'))
 const options=(selected:any)=>revisions.map((r,i)=>html(s)`<option value="${h(r.id)}"${selected===r?' selected':''}>${i+1} · ${h(stamp(s,r.publishedAt,w.tz))}</option>`).join('')
 const pair=link(w,{compareFrom:first.id,compareTo:last.id})
 const result=!requested?'':from&&to&&from!==to?comparison(s,w,from,to):html(s)`<p role="alert">Choose two different published revisions of this week.</p>`
 return html(s)`<div id="comparison" tabindex="-1">
  <p class="note">${n} published revisions · <a class="text-link" href="${h(pair)}#comparison">Compare first and latest</a> · ${csv}</p>
  <form method="get" action="/app/schedule#comparison" class="compare-week">
   ${hidden('week',w.week)}${hidden('site',w.site||'all')}
   <label>From week revision<select name="compareFrom">${options(from??first)}</select></label>
   <label>To week revision<select name="compareTo">${options(to??last)}</select></label>
   <button type="submit">Compare revisions</button>
  </form>${result}</div>`
}

export function historyCard(s:any,w:Week,canManage:boolean,q:URLSearchParams) {
 if(!w.history.size)return ''
 const current=new Map(rows(s,'shifts').filter(x=>x.rosterId===w.published?.id&&x.status==='published').map(x=>[x.lineage??x.id,x]))
 const lines=[...w.history].sort(([a,aa],[b,bb])=>Number(current.has(b))-Number(current.has(a))||aa.at(-1).start.localeCompare(bb.at(-1).start))
 const items=lines.map(([line,events])=>lineItem(s,w,line,events,current.get(line))).join('')
 const tools=canManage&&w.publications.length?revisionTools(s,w,q):''
 return card(canManage?tr(s,'Schedule changes'):tr(s,'Changes to my shifts'),html(s)`${tools}
  <p class="note">Shift confirmation records receipt of a schedule. Notice acknowledgments are separate. Neither records work.</p>
  <ul class="change-list">${items}</ul>`,'','changes')
}
