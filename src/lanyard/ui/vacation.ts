import {card,disclosure,exact,field,form,h,hidden,owner,person,rows,utc} from './shared'
import {hours} from './format'
import {allowedNote} from './leave'

export const vacationDuration=(minutes:number)=>minutes%6===0?`${hours(minutes)} hrs`:`${minutes} min`

export function vacationPoliciesCard(s:any){
 if(!owner(s))return ''
 const edit=(policy:any={})=>form('vacationpolicy.save','payroll',(policy.id?exact(policy):'')+`<div class="fields">
  ${policy.id?hidden('site',policy.site):field('site','Cafe (blank for default cafe)','','text','maxlength="80" list="cafes"')}
  ${field('from','Effective from',policy.from??'','date','required')}
  ${field('code','Vacation payroll code',policy.code??'PTO','text','required maxlength="80"')}
  ${field('denominator','Worked minutes per PTO minute',policy.denominator??30,'number','required min="1" max="840"')}
  ${field('annualAccrual','Annual accrual cap (minutes)',policy.annualAccrual??'','number','min="0" max="60000"')}
  ${field('bankCap','Balance cap (minutes)',policy.bankCap??'','number','min="0" max="60000"')}
  ${field('carry','Carryover cap (minutes)',policy.carry??'','number','min="0" max="60000"')}
  ${field('annualUse','Annual use cap (minutes)',policy.annualUse??'','number','min="0" max="60000"')}
  ${field('wait','Waiting days',policy.wait??0,'number','required min="0" max="365"')}
  ${field('increment','Request increment (minutes)',policy.increment??30,'number','required min="1" max="480"')}
 </div><p class="note">Blank caps allow unlimited minutes.</p>`,'Save vacation policy','','secondary')
 const policies=rows(s,'sickpolicies').filter(p=>p.bank==='vacation')
 const requests=rows(s,'sickuses').filter(u=>u.bank==='vacation'&&u.status==='approved')
 const corrections=requests.map(u=>disclosure(`${person(s,u.staffId)} · ${u.date} · ${vacationDuration(u.minutes)} approved`,
  form('sick.correct','payroll',exact(u)+field('minutes','Correct paid minutes (zero reverses pay)',u.minutes,'number','required min="0" max="1440"')
   +field('reason','Correction reason','','text','required'),'Approve vacation pay correction','','secondary'))).join('')
 return card('Vacation PTO policies',`<p class="note">PTO accrues from approved work at the policy’s cafe. Review vacation requests in <a href="/app/schedule#time-off">Schedule</a>.</p>
  ${policies.map(p=>disclosure(`${p.site||'Default cafe'} · effective ${p.from}`,edit(p))).join('')}
  ${disclosure('Add a vacation policy',edit())}${corrections}`,'','vacation-policies')
}

export function vacationOwnCard(s:any,back:string){
 const balances=rows(s,'sickBalances').filter(r=>r.staffId===s.actor.staffId&&r.bank==='vacation')
 if(!balances.length)return ''
 return card('My vacation PTO',allowedNote(s)+balances.map(r=>`<section>
  <h3>${h(r.site||'Default cafe')}</h3>
  <p>${h(vacationDuration(r.balanceMinutes))} available · ${h(vacationDuration(r.pendingMinutes))} pending · as of ${h(r.asOf)}</p>
  ${disclosure('Request vacation PTO',form('vacation.request',back,hidden('policyId',r.policyId)+`<div class="fields">
   ${utc('start','Vacation starts')}${utc('end','Vacation ends')}
   ${field('minutes','PTO minutes','','number','required min="1" max="1440"')}
  </div><p class="note">Request one venue date at a time.${r.increment?` Current requests use ${h(r.increment)}-minute increments.`:''}</p>`,'Request vacation PTO','','secondary'))}
 </section>`).join(''),'','vacation-own')
}
