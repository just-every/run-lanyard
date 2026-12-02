import {localDay,html,t as tr} from '../localization'
// EARN-001 screens: the signed-in person's own hours and estimated pay for the shown week (on
// Time), and the owner's estimate switch, pay date and pay statement link (on People).
import {h,rows,form,field,hidden,card} from './shared'
import {hours,money} from './format'
import {earnSettings,type EarningsEstimate} from '../domain/earnings'
import {type Week} from './week'

export function earningsCard(s:any,w:Week) {
 const e=s.ownEarnings as EarningsEstimate
 const duration=(minutes:number)=>minutes%6===0?html(s)`${hours(minutes)} hrs`:html(s)`${Math.floor(minutes/60)} h ${minutes%60} min`
 const line=(label:string,minutes:number,pay:number|null)=>html(s)`<tr><th scope="row">${h(label)}</th><td class="num">${duration(minutes)}</td><td class="num">${pay===null?'':h(money(pay))}</td></tr>`
 const table=html(s)`<table class="list earnings"><tbody>${line(tr(s,'Scheduled'),e.scheduledMinutes,null)}${line(tr(s,'Regular (approved)'),e.regularMinutes,e.regularCostCents)}${line(tr(s,'Overtime (approved)'),e.overtimeMinutes,e.overtimeCostCents)}${line(tr(s,'Double time (approved)'),e.doubleMinutes,e.doubleCostCents)}${line(tr(s,'Shift differential (approved)'),e.differential.minutes,e.differential.costCents)}${line(tr(s,'Paid sick / safe leave (approved)'),e.paidLeave.minutes,e.paidLeave.costCents)}${line(tr(s,'Holiday premium (approved)'),e.holiday.minutes,e.holiday.workedCostCents)}${line(tr(s,'Holiday non-work pay (approved)'),e.holiday.nonWorkMinutes,e.holiday.nonWorkCostCents)}${line(tr(s,'Reporting / split / spread premium (approved)'),e.jurisdiction.minutes,e.jurisdiction.costCents)}${line(tr(s,e.tips.reviewRequired?'Tip pool allocation (review required)':'Tip pool allocation (approved)'),0,e.tips.costCents)}${line(tr(s,'Pending approval (not in the estimate)'),e.pendingMinutes,null)}</tbody></table>`
 const estimate=!e.estimates?html(s)`<p class="note">Your employer has turned off pay estimates. Your hours are shown above.</p>`:e.rateCents===null?html(s)`<p class="note">No hourly rate is on file for you yet, so no estimate is shown.</p>`:e.tips.reviewRequired?html(s)`<p class="note">Approved tip pool sources changed. The owner must review a pool correction before a pay estimate can be shown.</p>`:e.policyReviewRequired?html(s)`<p class="note">Your employer needs to review policy inputs before a pay estimate can be shown.</p>`:e.estimateCents===null?html(s)`<p class="note">Some approved hours need a retained rate before an estimate can be shown.</p>`:html(s)`<p class="estimate"><strong>${h(money(e.estimateCents))}</strong> Estimate before taxes and deductions</p><p class="note">Overtime uses your employer’s daily and weekly rules. Mixed rates use a weighted-average estimate.</p>`
 const statement=e.statementUrl?html(s)`<p><a class="text-link" href="${h(e.statementUrl)}" rel="noopener noreferrer" target="_blank">Open your pay statement</a> · your payroll provider’s pay statement is the authoritative record.</p>`:html(s)`<p class="note">Your payroll provider’s pay statement is the authoritative record of your pay.</p>`
 const dailyRows=e.daily.map(row=>html(s)`<tr>
  <th scope="row">${h(localDay(s,row.date))} · ${h(row.site||tr(s,'Location not recorded'))}</th>
  <td class="num" data-label="Approved hours">${duration(row.approvedMinutes)}</td>
  ${row.tipCents===null?'':html(s)`<td class="num" data-label="Tip share">${h(money(row.tipCents))}</td>`}
 </tr>`).join('')
 const breakdown=html(s)`<h3 id="earnings-daily">Daily hours by location</h3>`+(dailyRows?html(s)`<table class="list earnings stack" aria-labelledby="earnings-daily">
  <thead><tr><th scope="col">Day and location</th><th scope="col" class="num">Approved hours</th>${e.tips.costCents===null?'':html(s)`<th scope="col" class="num">Tip share</th>`}</tr></thead>
  <tbody>${dailyRows}</tbody></table>`:html(s)`<p class="note">No approved work this period.</p>`)
 return card(tr(s,'My hours and pay'),`${table}${estimate}${statement}${breakdown}`,html(s)`<p class="card-note">Pay period ${h(localDay(s,e.week,false))} – ${h(localDay(s,e.end,false))} · ${e.payDate?html(s)`pay date ${h(localDay(s,e.payDate))}`:tr(s,'pay date not set')}</p>`,'earnings')
}

export function earningsSettingsCard(s:any) {
 const r=rows(s,'earnings')[0],e=earnSettings(rows(s,'earnings'))
 const body=`${r?hidden('revision',r.revision):''}<label class="check"><input type="checkbox" name="estimates" value="true" ${e.estimates?'checked':''}> Show each employee an estimate of their own pay</label><div class="fields">${field('payDays','Fallback pay date: days after the week ends',e.payDays??'','number','min="0" max="31"')}${field('statementUrl','Pay statement link (your payroll provider)',e.statementUrl,'url','maxlength="300" placeholder="https://"')}</div>`
 return card('Employee pay estimates',`<p class="note">Employees see their own scheduled, approved and pending hours for their pay schedule, or weekly until assigned. The estimate uses approved hours at retained rates, daily and weekly overtime and double time under configured rules, before taxes and deductions; nobody sees a coworker’s hours or pay.</p>${form('earnings.save','people',body,'Save pay estimates','','secondary')}`,'','earnings-settings')
}
