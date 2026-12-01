import {localDay,localWeekday,html,t as tr} from '../localization'
// One white top bar on every app screen: the apron mark and wordmark, the cafe picker,
// the four tabs, the week stepper, the week's publish state and the signed-in person.
import {h,avatar,owner,manager,rows,staffOf} from './shared'
import {addDays,dateKey,day,when} from './format'
import {type Week} from './week'
import branding from '../../branding.json'
import {hasCustomWorkplace,workplace} from '../customization'

export type Tab={key:string;label:string}
function sitePicker(s:any,w:Week,path:string,q:URLSearchParams) {
 const to=(value:string)=>{const p=new URLSearchParams(q);p.set('site',value);p.delete('all');p.delete('cover');return `${path}?${p}`}
 const choices=w.hasDefaultCafe?[...w.sites,'']:w.sites,current=w.defaultCafe?'':w.site||'all'
 const title=(value:string)=>value==='all'?(hasCustomWorkplace?workplace.all:tr(s,'All cafes')):value||(hasCustomWorkplace?workplace.unassigned:tr(s,'Default cafe'))
 const label=title(current)
 if(choices.length<2)return choices.length?html(s)`<span class="site-pick"><span>${h(label)}</span></span>`:''
 return html(s)`<details class="site-pick menu"><summary><span>${h(label)}</span><span class="chev" aria-hidden="true"></span></summary><div class="menu-list">${[...choices,'all'].map(v=>html(s)`<a href="${h(to(v))}"${v===current?' aria-current="true"':''}>${h(title(v))}</a>`).join('')}</div></details>`
}
function weekStepper(s:any,w:Week,path:string,q:URLSearchParams) {
 const to=(week:string)=>{const p=new URLSearchParams(q);p.set('week',week);for(const k of ['view','day','cover'])p.delete(k);return `${path}?${p}`}
 return html(s)`<div class="week-nav"><a href="${h(to(addDays(w.week,-7)))}" aria-label="Previous week" data-tooltip="Previous week"><span class="chev left" aria-hidden="true"></span></a><span>Week of ${h(localDay(s,w.week))}</span><a href="${h(to(addDays(w.week,7)))}" aria-label="Next week" data-tooltip="Next week"><span class="chev right" aria-hidden="true"></span></a></div>`
}
function publishState(s:any,w:Week) {
 if(w.view==='published'&&w.published)return html(s)`<p class="pub-state done">Published ${h(w.published.publishedAt?localDay(s,dateKey(w.published.publishedAt,w.tz)):localDay(s,w.week))} · ${h(w.confirmed)} of ${h(w.people)} confirmed${w.confirmed===w.people?' ✓':''}</p>`
 if(w.view==='draft'&&w.draft)return html(s)`<p class="pub-state">Draft · revision ${h(w.draft.revision)} · not published</p>`
 return html(s)`<p class="pub-state quiet">Not scheduled yet</p>`
}
function me(s:any) {
 const name=staffOf(s,s.actor.staffId)?.name??(s.actor.name||String(s.actor.email).split('@')[0].split(/[._-]+/).map((w:string)=>w.charAt(0).toUpperCase()+w.slice(1)).join(' ')),links=[...(manager(s)?[['/app/reports',tr(s,'Operational reports')]]:[]),...(s.actor.staffId?[['/app/calendar',tr(s,'My calendar')]]:[]),...(s.actor.staffId&&!owner(s)?[['/app/settings/language',tr(s,'Settings')]]:[]),...(owner(s)?[['/app/settings',tr(s,'Settings')],['/app/import',tr(s,'Import staff')],['/app/agent',tr(s,'Agent access')],['/auth/settings/identity',tr(s,'Sign-in settings')]]:[])]
 return html(s)`<details class="me menu"><summary aria-label="Account" data-tooltip="Account menu">${avatar(name)}</summary><div class="menu-list right"><p class="menu-head"><strong>${h(name)}</strong><span>${h(s.actor.email)} · ${h(s.actor.role)}</span></p>${links.map(([href,label])=>html(s)`<a href="${href}">${h(label)}</a>`).join('')}<button type="button" data-signout class="link">Sign out</button></div></details>`
}
export function topbar(s:any,tabs:Tab[],tab:string,w:Week,q:URLSearchParams) {
 const path=`/app/${tab==='roster'?'schedule':tab}`,dated=['schedule','time'].includes(tab)
 return html(s)`<header class="topbar"><a class="brand" href="${s.auditOnly?h(path+'?'+q):'/app'}"><img src="/brand/mark.svg" alt="" width="50" height="38"><span>${h(branding.name)}</span></a>${['schedule','time','people'].includes(tab)?sitePicker(s,w,path,q):''}<nav class="tabs" aria-label="${h(branding.name)}">${tabs.map(tabItem=>html(s)`<a href="/app/${h(tabItem.key)}${s.auditOnly?'?'+h(q.toString()):''}"${tabItem.key===tab?' aria-current="page"':''}>${h(tr(s,tabItem.label))}${tabItem.key==='time'&&s.notices?.length?' · '+h(s.notices.length):''}</a>`).join('')}</nav>${dated?weekStepper(s,w,path,q):''}${tab==='schedule'?publishState(s,w):''}${me(s)}</header>`
}
/** Readable draft conflicts: who, when and why. */
export function conflictList(s:any,list:any[],tz:string,shifts:any[]) {
 return html(s)`<ul class="conflicts">${list.map(c=>{const x=shifts.find(v=>v.id===c.shiftId)??rows(s,'shifts').find(v=>v.id===c.shiftId);return html(s)`<li><strong>${h(staffOf(s,c.staffId)?.name??tr(s,'Former staff'))}</strong>${x?` · ${h(when(x.start,tz))}`:''} · ${h(c.reason)}</li>`}).join('')}</ul>`
}
