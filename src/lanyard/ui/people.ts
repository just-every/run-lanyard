import branding from '../../branding.json'
import {photoSettings} from './photos'
import {minorsCard} from './minors'
// People: the team as one table (position, rate, home cafe, payroll ID), the owner's
// edits inline, and the venue time zone, fixed once the first week is published.
import {contactLink} from './contacts'
import {h,owner,manager,rows,form,field,hidden,exact,disclosure,card,status,empty,venue,avatar,titleRow} from './shared'
import {money,currencyCode,ZONES,zoneLabel,day} from './format'
import {countryName,currencyName} from '../domain/region'
import {teamViewCard} from './team'
import {clockRulesCard} from './clockrules'
import {closeRulesCard} from './closerules'
import {clockNetsCard} from './clocknets'
import {mealRulesCard} from './mealrules'
import {breakRulesCard} from './breaks'
import {questionsCard} from './questions'
import {attendRulesCard} from './attendance'
import {earningsSettingsCard} from './earnings'
import {roundRulesCard} from './rounding'
import {feedbackSettingsCard} from './feedback'
import {journalCard} from './journal'
import {offerRulesCard,hireFlags} from './offerorder'

function editor(s:any,p:any={}) {
 const lists=`<datalist id="positions">${[...new Set(rows(s,'staff').map(v=>v.position).filter(Boolean))].map(v=>`<option value="${h(v)}">`).join('')}</datalist><datalist id="sites">${[...new Set(rows(s,'staff').map(v=>v.site).filter(Boolean))].map(v=>`<option value="${h(v)}">`).join('')}</datalist>`
 return `${p.id?exact(p):''}<div class="fields">${field('name','Full name',p.name,'text','required maxlength="120" autocomplete="off"')}${field('email','Email',p.email,'email','required autocomplete="off"')}${field('position','Position',p.position??'','text','maxlength="80" list="positions" placeholder="Front desk"')}${field('hourlyRate',`Hourly rate (${currencyCode()})`,typeof p.hourlyRateCents==='number'?(p.hourlyRateCents/100).toFixed(2):'','text','inputmode="decimal" placeholder="19.00"')}${field('site','Home location',p.site??'','text','maxlength="80" list="sites" placeholder="Main office"')}${field('payrollId','Payroll ID (needed before export)',p.payrollId??'','text','maxlength="100"')}<label>Role<select name="role"><option value="staff">Staff</option><option value="manager" ${p.role==='manager'?'selected':''}>Manager</option></select></label>${(()=>{const e=rows(s,'employment').find(r=>r.staffId===p.id);return `<label>Employment type<select name="employmentType"><option value="">Not set</option><option value="part-time"${e?.type==='part-time'?' selected':''}>Part-time</option><option value="full-time"${e?.type==='full-time'?' selected':''}>Full-time</option></select></label>${field('startDate','Start date (optional)',e?.startDate??'','date')}`})()}</div><label class="check"><input type="checkbox" name="active" value="true" ${(p.active===undefined||p.active)?'checked':''}> Active</label>${lists}`
}
function zoneCard(s:any) {
 const locked=rows(s,'rosters').some(r=>r.status==='published'||r.publishedAt),zones=ZONES.map(([z])=>z)
 if(!zones.includes(venue(s)))zones.push(venue(s))
 const label=zoneLabel(venue(s))
 const body=locked?`<p><strong>${h(label)}</strong></p><p class="note">The time zone is fixed once the first week is published, so published weeks keep their meaning.</p>`:form('settings.save','people',`<label>Venue time zone<select name="timezone" required>${zones.map(z=>`<option value="${h(z)}" ${z===venue(s)?'selected':''}>${h(zoneLabel(z))}</option>`).join('')}</select></label><p class="note">Shifts and clock times use this zone on every device. Set it before you publish the first week; it is fixed after that.</p>`,'Save time zone','','secondary')
 return card('Venue time zone',body)
}
/** The company's country and currency, beside its time zone. Setup seeds them on an unused installation. */
function regionCard(s:any) {
 const {country,currency,regions=[],setupRegionNotice}=s.settings,us=country==='US'
 // Earlier regions that still decide something: a run of the same country reads as its last day, and one that matches today's country says nothing.
 const earlier=(regions as {country:string;until:string}[]).filter((r,i,all)=>r.country!==(all[i+1]?.country??country))
 const kept=earlier.length?`<p class="note">A change starts on the day you save it, so pay already exported keeps the rules it had: ${earlier.map(r=>`workweeks that ended before ${h(day(r.until,false))}, ${h(r.until.slice(0,4))} keep ${h(countryName(r.country))} pay rules`).join('; ')}.</p>`:''
 const refused=setupRegionNotice?`<p class="note warning setup-region" role="alert">${h(setupRegionNotice)}</p>`:''
 const body=refused+form('region.save','people',`<div class="fields"><label>Country<input name="country" required maxlength="2" autocomplete="off" value="${h(country)}"></label><label>Currency<input name="currency" required maxlength="3" autocomplete="off" value="${h(currency)}"></label></div><p class="note">${h(countryName(country))} · ${h(currencyName(currency))}. Pay, rates and pay exports show ${h(currency)}. ${us?'Lanyard\'s maintained United States pay rules are available: federal weekly overtime applies, and state presets are offered.':'Lanyard\'s United States pay rules (federal weekly overtime and the state presets) do not apply; set your own overtime, premium and leave rules with the employer options.'} Use a two-letter ISO country code and a three-letter ISO currency code that has cents, such as AU and AUD. Changing the currency does not convert saved rates or amounts.</p>${kept}`,'Save country and currency','','secondary')
 return card('Country and currency',body)
}
// Edit opens in place under the row (a #edit- target, so it works without JavaScript).
function personRow(s:any,p:any,canEdit:boolean) {
 const editable=canEdit&&!p.erasedAt,anchor=`edit-${p.id}`
 const edit=editable?`<div class="edit-panel"><div class="card-head"><h2>Edit ${h(p.name)}</h2><a class="text-link" href="#team">Close</a></div>${form('staff.save','people',editor(s,p),'Save person','','primary')}<div class="split">${disclosure(`Invite to ${branding.name}`,`<p class="note">Sends a sign-in link to ${h(p.email)}.</p>${form('staff.invite','people',hidden('id',p.id),'Send invitation','','secondary')}`)}${disclosure('Erase unused staff',`<p class="note">Only people added by hand who were never invited or scheduled can be erased. For anyone with history, clear Active instead.</p>${form('staff.erase','people',exact(p),'Erase unused staff','','secondary')}`)}</div></div>`:''
 return `<tbody class="person"><tr><td class="who">${avatar(p.name)}<span><strong>${h(p.name)}</strong><small>${h(p.email)}</small>${contactLink(s,p.id)?`<small>${contactLink(s,p.id)}</small>`:''}</span></td><td class="pos" data-label="Position">${h(p.position??'—')}${(()=>{const e=rows(s,'employment').find(r=>r.staffId===p.id);return e?.type?`<small>${h(e.type==='part-time'?'Part-time':'Full-time')}</small>`:''})()}${hireFlags(s,p.id).map(o=>`<small class="warning">Flag: added while access-to-hours offers for ${h(o.site)} on ${h(o.start.slice(0,10))} were still owed</small>`).join('')}</td><td class="num rate" data-label="Rate">${typeof p.hourlyRateCents==='number'?h(money(p.hourlyRateCents)):'—'}</td><td class="site" data-label="Home location">${h(p.site??'—')}</td><td class="pid" data-label="Payroll ID">${p.payrollId?`<code>${h(p.payrollId)}</code>`:'<span class="quiet">Not set</span>'}</td><td class="role" data-label="Role">${status(p.role)}</td><td class="st" data-label="Status">${status(p.active?'Active':'Inactive')}</td><td class="edit">${editable?`<a class="text-link" href="#${h(anchor)}">Edit</a>`:''}</td></tr>${edit?`<tr class="edit-row" id="${h(anchor)}"><td colspan="8">${edit}</td></tr>`:''}</tbody>`
}
export function people(s:any,now:number,site:string,q:URLSearchParams) {
 const canEdit=owner(s),find=(q.get('q')??'').trim().toLowerCase()
 const setup=canEdit?s.firstRunTeam?.summary:null
 const omitted=setup?setup.total-setup.prepared:0
 const setupNote=omitted>0
  ?`<p class="note">${h(setup.prepared)} of ${h(setup.total)} people from company setup were added. ${h(omitted)} ${omitted===1?'was':'were'} omitted. Compare this list with your setup answers and add any missing staff.</p>`:''
 const team=rows(s,'staff').filter(p=>(!site||p.site===site)&&(!find||[p.name,p.email,p.position,p.site,p.payrollId].some(v=>String(v??'').toLowerCase().includes(find))))
 const active=team.filter(p=>p.active).length
 const search=`<form class="filter" method="get" action="/app/people" role="search"><input type="hidden" name="site" value="${h(site||'all')}"><label><span class="sr-only">Find a person</span><input type="search" name="q" value="${h(q.get('q')??'')}" placeholder="Find by name, email or position"></label>${find?'<a class="text-link" href="/app/people">Clear</a>':''}</form>`
 const table=team.length?`<table class="list stack people"><thead><tr><th>Person</th><th>Position</th><th class="num">Rate</th><th>Home location</th><th>Payroll ID</th><th>Role</th><th>Status</th><th><span class="sr-only">Edit</span></th></tr></thead>${team.map(p=>personRow(s,p,canEdit)).join('')}</table>`:empty(find?`No one matches “${q.get('q')}”.`:'No staff yet. Add your first person to build a schedule.')
 if(s.readOnly)return titleRow('People',s,now)+card('Staff profile',table,'','team')
 const add=canEdit?card('Add a person',form('staff.save','people',editor(s),'Add person','class="person-form"','primary'),`<a class="text-link" href="/app/import">Import a staff CSV</a>`,'add'):''
 return `${titleRow(`${site||'All locations'} · ${active} active`,s,now)}${card('Team',setupNote+search+table,`<p class="card-note">${h(team.length)} ${team.length===1?'person':'people'}${manager(s)&&!canEdit?' · only the owner edits':''}</p>`,'team')}${add}${minorsCard(s)}${photoSettings(s)}${teamViewCard(s,site)}${manager(s)?journalCard(s)+offerRulesCard(s):''}${canEdit?clockRulesCard(s)+closeRulesCard(s)+clockNetsCard(s)+roundRulesCard(s)+mealRulesCard(s)+breakRulesCard(s)+questionsCard(s)+attendRulesCard(s)+earningsSettingsCard(s)+feedbackSettingsCard(s)+zoneCard(s)+regionCard(s):''}`
}
