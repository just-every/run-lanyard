import {grid} from './grid'
import {people} from './people'
import {time} from './time'
import {whoIsWorking} from './team'
import {card,empty,h,rows,titleRow,venue} from './shared'
import {dateKey,day,hours} from './format'
import {countryName,currencyName} from '../domain/region'
import type {Week} from './week'

export const operatorTabs=[{key:'schedule',label:'Schedule'},{key:'people',label:'People'},{key:'time',label:'Time'},{key:'payroll',label:'Payroll'},{key:'settings',label:'Settings'}]

export function operatorPage(s:any,tab:string,w:Week,now:number,back:string,q:URLSearchParams) {
 if(tab==='schedule')return `${titleRow('Schedule',s,now)}<section class="schedule" aria-label="Schedule">${grid(s,w,now,back,q)}</section>${whoIsWorking(s,w)}`
 if(tab==='people')return people(s,now,w.site,q)
 if(tab==='time')return time(s,w,now,back,q,{})
 if(tab==='payroll') {
  const approved=rows(s,'timesheets').filter(r=>r.status==='approved'&&w.days.includes(dateKey(r.start,w.tz)))
  const list=approved.length?`<ul class="swap-list">${approved.map(r=>`<li>${h(day(dateKey(r.start,w.tz)))} · ${h(hours(r.minutes))} hrs</li>`).join('')}</ul>`:empty('No approved time for this account this week.')
  return titleRow('Payroll',s,now)+card('Approved hours',list)
 }
 return titleRow('Settings',s,now)+card('Installation',`<dl><dt>Time zone</dt><dd>${h(venue(s))}</dd><dt>Country</dt><dd>${h(countryName(s.settings.country))}</dd><dt>Currency</dt><dd>${h(currencyName(s.settings.currency))}</dd></dl>`)
}
