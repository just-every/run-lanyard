import {localDay,localWeekday,html,t as tr} from '../localization'
// The week shift calendar: people rows by Mon–Sun under one header, group bands by
// position, the call-out handled in its own cell, and the labor footer.
import {h,avatar,manager,self,form,exact,field,utc,person} from './shared'
import {type Week,type Row} from './week'
import {clock,dateKey,dollars,hours,money,percent,span,weekday,zoneName} from './format'
import {coverPopover,calloutNote,coverageFor} from './callout'
import {contactLink} from './contacts'

const keyOf=(date:string)=>weekday(date).toLowerCase()
// Keep the usual half-hour labels without rounding away other scheduled minutes.
const duration=(s:any,minutes:number)=>minutes%30
 ?html(s)`${Math.floor(minutes/60)} h ${minutes%60} min`:html(s)`${hours(minutes)} hrs`
export function shiftTime(s:any,x:{start:string;end:string},tz:string) {
 const end=dateKey(x.end,tz)
 return dateKey(x.start,tz)===end?span(x.start,x.end,tz):`${clock(x.start,tz)} – ${localDay(s,end)} ${clock(x.end,tz)}`
}
export const link=(w:Week,extra:Record<string,string|null>={})=>{
 const q=new URLSearchParams();q.set('week',w.week);if(w.site)q.set('site',w.site);if(w.view==='draft'&&w.published)q.set('view','draft')
 for(const [k,v] of Object.entries(extra)){if(v===null)q.delete(k);else q.set(k,v)}
 return '/app/schedule?'+q.toString()
}
function startsIn(s:any,x:any,now:number,tz:string) {
 const min=Math.round((Date.parse(x.start)-now)/60000)
 if(min<=0)return html(s)`started ${clock(x.start,tz)}`
 if(min<=120)return html(s)`starts in ${min} min`
 return dateKey(x.start,tz)===dateKey(now,tz)?html(s)`starts ${clock(x.start,tz)}`:html(s)`starts ${localWeekday(s,dateKey(x.start,tz))} ${clock(x.start,tz)}`
}
/** Keep the published day and line when a form returns, including after a stale response. */
export function shiftLink(w:Week,x:any) {
 return link(w,{day:dateKey(x.start,w.tz),shift:x.lineage??x.id,view:null})
}
function changeTime(s:any,w:Week,x:any) {
 const reason=field('reason',tr(s,'Reason for the change'),'','text','required maxlength="280"')
 const times=utc('start',tr(s,'New start'),x.start)+utc('end',tr(s,'New end'),x.end)
 const back=shiftLink(w,x)
 return html(s)`<details class="shift-edit"><summary>Change time</summary>
  <p>Use ${h(zoneName(w.tz))}. Publishing changes this shift only. The new time needs confirmation.</p>
  ${form('shift.change',back,exact(x)+times+reason,tr(s,'Publish time change'))}
 </details><details class="shift-edit"><summary>Cancel shift</summary>
  <p>This removes the shift from the published week and keeps its history.</p>
  ${form('shift.cancel',back,exact(x)+reason,tr(s,'Publish cancellation'),'','quiet')}
 </details>`
}
export function confirmedOn(s:any,receipt:any) {
 return receipt?.weekRevision?tr(s,'Confirmed on week revision {number}',{number:receipt.weekRevision}):tr(s,'Confirmed')
}
function receiptDetails(s:any,w:Week,x:any,receipt:any) {
 if(x.status==='draft')return tr(s,'Draft, not published')
 const week=x.confirmedAt?receipt?.weekRevision:w.weekRevision
 const shift=x.confirmedAt?receipt?.shiftRevision:x.revision
 const version=shift?html(s)`<br>${week?html(s)`Week revision ${week} · `:''}${tr(s,'Shift revision {number}',{number:shift})}
  <small>The shift revision can restart when the week is republished.</small>`:''
 if(!x.confirmedAt)return html(s)`Not confirmed yet${version}`
 const by=receipt?.by??person(s,x.staffId)
 const time=`${localDay(s,dateKey(x.confirmedAt,w.tz))}, ${clock(x.confirmedAt,w.tz)} ${zoneName(w.tz)}`
 return html(s)`<span class="done">Confirmed ✓</span><br>${h(by)} · ${h(time)}${version}`
}
/** One shift block; published blocks the viewer can act on open a small menu. */
function block(s:any,w:Week,x:any,now:number,back:string,guest:boolean) {
 const tz=w.tz,time=html(s)`<span class="t">${h(shiftTime(s,x,tz))}</span>`,label=x.label?html(s)`<span class="l">${h(x.label)}</span>`:''
 if(x.ghost) {
  const cover=x.callout.coveredBy,coverage=coverageFor(s,x),inAt=coverage?.clock
  const state=coverage?.status==='reopened'?tr(s,' · coverage reopened'):coverage?.status==='expired'?tr(s,' · expired without a recorded clock-in'):inAt?html(s)` · <span class="done">in ${h(clock(inAt.start,tz))} ✓</span>`:tr(s,' · closes at clock-in')
  return html(s)`<div class="shift ghost">${time}<span class="l">Called out ${h(clock(x.callout.at,tz))}</span><span class="note-line">${cover?html(s)`Covered by ${h(person(s,cover))}`:tr(s,'Covered')}${state}</span></div>`
 }
 const coverage=coverageFor(s,x),reopened=coverage?.status==='reopened',open=x.callout&&(!x.callout.coveredBy||reopened)&&x.end>new Date(now).toISOString()
 const tone=open?' alert':w.view==='draft'?' draft':guest||(w.site&&x.site&&x.site!==w.site)?' cross':''
 const where=w.site&&x.site&&x.site!==w.site?html(s)`<span class="where">at ${h(x.site)}</span>`:''
 const line=x.lineage??x.id,history=w.history.get(line)
 const receipt=x.confirmedAt&&history?.find(e=>e.action==='acknowledged'&&e.at===x.confirmedAt&&e.staffId===x.staffId)
 const status=x.status==='published'&&!open?html(s)`<span class="shift-receipt${x.confirmedAt?' done':''}">${x.confirmedAt?confirmedOn(s,receipt):tr(s,'Needs confirmation')}</span>`:''
 const mine=self(s)&&x.staffId===s.actor.staffId,canCall=x.status==='published'&&!x.callout&&x.end>new Date(now).toISOString()&&(mine||manager(s))
 const confirm=mine&&x.status==='published'&&!x.confirmedAt&&!x.callout?html(s)`<p>Confirm that you saw this shift. This does not record work.</p>${form('shift.confirm',shiftLink(w,x),exact(x),tr(s,'Confirm shift'),'data-confirm-shift')}`:''
 const actions=[confirm,
  canCall&&manager(s)&&x.start>new Date(now).toISOString()?changeTime(s,w,x):'',
  canCall?form('shift.callout',back,exact(x)+field('note',mine?tr(s,'Note for your manager (optional)'):tr(s,'Note from the call (optional)'),'','text','maxlength="280"'),mine?tr(s,'I can’t make this shift'):tr(s,'Record a call-out'),'','quiet'):''].filter(Boolean)
 const move=history?.findLast(e=>e.action==='moved')
 const previous=move?html(s)`<p>Moved from ${h(localDay(s,dateKey(move.from.start,tz)))} · ${h(shiftTime(s,move.from,tz))}${move.reason?` · “${h(move.reason)}”`:''}</p>`:''
 const latest=history?.findLast(e=>e.weekRevision===w.weekRevision&&['created','republished'].includes(e.action))
 const why=latest?.weekRevision>1&&latest.reason?html(s)`<p>Week revision ${latest.weekRevision} · “${h(latest.reason)}”</p>`:''
 const past=history?html(s)`${previous}${why}<p><a href="#history-${h(line)}">View shift history</a></p>`:''
 const facts=html(s)`<p class="menu-head">${h(person(s,x.staffId))} · ${h(localDay(s,dateKey(x.start,tz)))}</p>
  <p>${h(shiftTime(s,x,tz))}${x.breakMinutes?html(s)` · ${h(x.breakMinutes)} min meal`:''} · ${duration(s,x.minutes)}${x.site?` · ${h(x.site)}`:''}</p>
  <p class="receipt-details">${receiptDetails(s,w,x,receipt)}</p>${past}${x.status==='published'&&contactLink(s,x.staffId)?html(s)`<p>${contactLink(s,x.staffId)}</p>`:''}`
 const note=open?calloutNote(x,tz):''
 const review=confirm?html(s)`<span class="shift-review">Review and confirm</span>`:''
 const summary=html(s)`${time}${label}${where}${status}${review}${open?html(s)`<span class="state">${reopened?tr(s,'Coverage reopened'):tr(s,'Uncovered')} · ${h(startsIn(s,x,now,tz))}</span><span class="mark" aria-hidden="true">!</span>`:''}`
 return html(s)`<details class="shift${tone}" data-shift-line="${h(line)}" data-shift-version="${h(x.revision)}"><summary>${summary}</summary><div class="shift-menu" id="current-${h(line)}">${facts}${actions.join('')}</div></details>${note}`
}
function personCell(s:any,r:Row,w:Week) {
 const p=r.person,sub=r.guest&&p.site?html(s)`<small class="from">from ${h(p.site)}</small>`:p.role==='manager'?html(s)`<small>${p.site?tr(s,'Site manager'):tr(s,'Manager')}</small>`:''
 return html(s)`<div class="wk-cell who" role="rowheader">${avatar(p.name,r.guest?'cross':'')}<span class="name"><strong>${h(p.name)}</strong>${sub}</span></div>`
}
function departures(s:any,w:Week,r:Row,d:string) {
 if(w.view==='draft')return ''
 const events=w.departures.get(r.person.id+'-'+d)??[]
 return events.map(e=>{
  const old=shiftTime(s,e.from,w.tz)
  const canceled=e.action==='canceled'
  const change=canceled?tr(s,'Canceled'):tr(s,'Moved to {day}',{day:localDay(s,dateKey(e.start,w.tz))})
  const href=canceled?'#history-'+e.lineage:shiftLink(w,e)
  return html(s)`<a class="shift-removed" href="${h(href)}">
   <strong>${h(change)} · ${h(canceled?old:shiftTime(s,e,w.tz))}</strong>
   ${canceled?'':html(s)`<span>Previously ${h(old)}</span>`}${e.reason?html(s)`<span>${h(e.reason)}</span>`:''}
  </a>`
 }).join('')
}
function personRow(s:any,w:Week,r:Row,now:number,back:string,cover?:{shift:any;html:string}) {
 const cells=w.days.map((d,i)=>{
  const list=r.cells[i],today=d===w.today?' today':''
  const items=list.map(x=>block(s,w,x,now,back,r.guest)).join('')+departures(s,w,r,d)
  const body=items||(r.guest?html(s)`<div class="slot" aria-hidden="true"></div>`:'')
  return html(s)`<div class="wk-cell day${today}" role="cell" data-day="${keyOf(d)}">${body}</div>`
 }).join('')
 const total=r.cover?html(s)`<div class="wk-cell total note" role="cell">Closes only at clock-in.</div>`:html(s)`<div class="wk-cell total" role="cell">${duration(s,r.minutes)}</div>`
 const shortlist=cover?html(s)`<div class="wk-row" role="row"><div class="wk-cell day shortlist" data-day="${keyOf(dateKey(cover.shift.start,w.tz))}" role="cell" aria-colspan="9">${cover.html}</div></div>`:''
 return html(s)`<div class="wk-row${r.guest?' guest':''}${r.extra?' extra':''}" role="row">${personCell(s,r,w)}${cells}${total}</div>${shortlist}`
}
function header(s:any,w:Week) {
 return html(s)`<div class="wk-row head" role="row"><div class="wk-cell" role="columnheader">Staff</div>${w.days.map(d=>html(s)`<div class="wk-cell day${d===w.today?' today':''}" role="columnheader" data-day="${keyOf(d)}"><strong>${h(localWeekday(s,d))}</strong><small>${h(localDay(s,d,false))}</small>${d===w.today?html(s)`<em>Today</em>`:''}</div>`).join('')}<div class="wk-cell total" role="columnheader"><strong>Week</strong><small>Hours</small></div></div>`
}
function footer(s:any,w:Week) {
 const f=w.forecast?.days as number[]|undefined,total=w.labor.reduce((a,b)=>a+b,0),sales=f?f.reduce((a,b)=>a+b,0):0
 const days=w.days.map((d,i)=>html(s)`<div class="wk-cell day${d===w.today?' today':''}" role="cell" data-day="${keyOf(d)}"><span>${f?h(dollars(f[i])):'—'}</span><span>${h(money(w.labor[i]))}</span><span>${f?h(percent(w.labor[i]/100,f[i])):'—'}</span></div>`).join('')
 const budget=w.forecast?.budgetPercent?html(s)` · budget ${h(w.forecast.budgetPercent)}%`:''
 const summary=f?html(s)`<span><strong>${h(money(total))}</strong> of ${h(dollars(sales))}</span><span>${h(percent(total/100,sales))}${budget}</span>`:html(s)`<span><strong>${h(money(total))}</strong> scheduled</span><span>No forecast yet</span>`
 return html(s)`<div class="wk-row foot" role="row"><div class="wk-cell" role="rowheader"><span>Forecast</span><span>Labor cost</span><span>Labor %</span></div>${days}<div class="wk-cell total" role="cell">${summary}</div></div>${w.unrated?html(s)`<p class="wk-aside">${h(w.unrated)} scheduled ${w.unrated===1?tr(s,'person has'):tr(s,'people have')} no hourly rate yet, so their hours are not in labor cost. Set rates in People.</p>`:''}`
}
export function grid(s:any,w:Week,now:number,back:string,q:URLSearchParams) {
 const parts:string[]=[header(s,w)];let shown=false
 for(const g of w.groups) {
  parts.push(html(s)`<div class="wk-row band" role="row"><div class="wk-cell" role="cell"><strong>${h(g.name)}</strong>${g.rate!==null&&manager(s)?html(s)`<span class="rate">${h(money(g.rate))}/hr</span>`:''}</div></div>`)
  for(const r of g.rows) {
   // The first uncovered call-out a manager can decide opens its shortlist in place.
   const open=!shown&&manager(s)&&q.get('cover')!=='wait'?r.cells.flat().find(x=>x.callout&&(!x.callout.coveredBy||coverageFor(s,x)?.status==='reopened')&&x.end>new Date(now).toISOString()&&!x.ghost):undefined
   if(open)shown=true
   parts.push(personRow(s,w,r,now,back,open?{shift:open,html:coverPopover(s,w,open,back,link(w,{cover:'wait'}))}:undefined))
  }
 }
 if(!w.groups.length){
  const empty=w.roster?html(s)`<p>No one is scheduled${w.site?html(s)` at ${h(w.site)}`:''} this week.</p>`
   :w.history.size?html(s)`<p>No current shifts this week.</p>`:html(s)`<p>No schedule yet for the week of ${h(localDay(s,w.week))}.</p>`
  parts.push(html(s)`<div class="wk-row" role="row"><div class="wk-cell blank" role="cell">${empty}${manager(s)?html(s)`<a class="text-link" href="#plan">${w.roster?tr(s,'Edit this week'):tr(s,'Build this week')}</a>`:''}</div></div>`)
 }
 if(w.extraCount||q.has('all'))parts.push(html(s)`<div class="wk-row more" role="row"><div class="wk-cell" role="cell"><a href="${h(link(w,{all:q.has('all')?null:'1'}))}" data-more="${w.extraCount}"><span class="chev" aria-hidden="true"></span>${q.has('all')?tr(s,'Show fewer staff'):html(s)`+ ${h(w.extraCount)} more staff`}</a></div></div>`)
 if(manager(s)&&w.roster)parts.push(footer(s,w))
 // A returned shift may have moved to another day since the page was opened.
 const uncovered=(d:string)=>w.callouts.filter(x=>dateKey(x.start,w.tz)===d).length
 const selected=w.shifts.find(x=>(x.lineage??x.id)===q.get('shift'))
 const asked=selected?dateKey(selected.start,w.tz):q.get('day')??''
 const scheduled=new Set(w.shifts.map(x=>dateKey(x.start,w.tz)))
 const former=(d:string)=>w.view!=='draft'&&w.groups.some(g=>g.rows.some(r=>w.departures.has(r.person.id+'-'+d)))
 const first=w.days.find(uncovered)??(w.days.includes(w.today)?w.today:w.days.find(d=>scheduled.has(d)))??w.days.find(former)??w.week
 const show=keyOf(w.days.includes(asked)?asked:first)
 const picker=html(s)`<nav class="day-picker" aria-label="Day">${w.days.map(d=>{
  const n=uncovered(d)
  const mark=n?` class="uncovered" aria-label="${h(localDay(s,d))}, ${h(n)} uncovered"`:scheduled.has(d)?` class="scheduled" aria-label="${h(tr(s,'{day}, scheduled',{day:localDay(s,d)}))}"`:''
  return html(s)`<a href="${h(link(w,{day:d}))}" data-show="${keyOf(d)}"${keyOf(d)===show?' aria-current="true"':''}${mark}><strong>${h(localWeekday(s,d))}</strong><small>${h(localDay(s,d,false))}</small>${n?html(s)`<i class="flag" aria-hidden="true"></i>`:''}</a>`
 }).join('')}</nav>`
 return html(s)`${picker}<div class="week${w.view==='draft'?' is-draft':''}" role="table" aria-label="Week of ${h(localDay(s,w.week))}" data-show="${show}" data-publication="${h(w.published?.id)}">${parts.join('')}</div>`
}
