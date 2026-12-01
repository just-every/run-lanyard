import {fairworkPresets} from '../domain/fairwork-catalog'
import {html,languageOf,t as tr} from '../localization'
import {h,rows,card,form,field,hidden,disclosure,person,exact,moment,venue,status} from './shared'
const select=(name:string,label:string,options:{id:string;name:string}[],value='')=>`<label>${h(label)}<select name="${h(name)}" aria-label="${h(label)}" required>${options.map(v=>`<option value="${h(v.id)}"${v.id===value?' selected':''}>${h(v.name)}</option>`).join('')}</select></label>`

function proposalTime(s:any,value:string){
 const date=new Date(value),format=new Intl.DateTimeFormat(languageOf(s)==='es'?'es-US':'en-US',{
  timeZone:venue(s),year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'shortOffset',
  ...(date.getUTCMilliseconds()?{second:'2-digit',fractionalSecondDigits:3}:date.getUTCSeconds()?{second:'2-digit'}:{}),
 })
 return `<time datetime="${h(value)}">${h(format.format(date))}</time>`
}

function shiftTimes(s:any,r:any){
 const {before,proposed}=r
 return html(s)`<p>Published shift: ${proposalTime(s,before.start)} to ${proposalTime(s,before.end)}</p>${proposed?html(s)`<p>Proposed shift: ${proposalTime(s,proposed.start)} to ${proposalTime(s,proposed.end)}</p><p>Unpaid break: ${h(proposed.breakMinutes)} minutes in both shifts.</p>`:''}`
}

function consentStatus(s:any,r:any){
 if(r.status==='accepted')return status(r.status,tr(s,'Accepted'))
 if(r.status==='declined')return status(r.status,tr(s,'Declined'))
 return status(r.status,r.current?tr(s,'Awaiting response'):tr(s,'Request no longer current'))
}

export function fairworkConsentCard(s:any,back:string){
 if(!s.actor.staffId)return ''
 const requests=rows(s,'fairworkconsents').filter(r=>r.staffId===s.actor.staffId)
 if(!requests.length)return ''
 const items=requests.map(r=>{
  const responses=r.status==='pending'&&r.current?[
   form('fairwork.consent.respond',back,exact(r)+hidden('decision','accepted'),tr(s,'Accept proposed change')),
   form('fairwork.consent.respond',back,exact(r)+hidden('decision','declined'),tr(s,'Decline proposed change')),
  ].join(''):''
  return html(s)`<article data-fairwork-consent><h3>${h(r.site)}</h3>${shiftTimes(s,r)}<p>${consentStatus(s,r)}${r.decidedAt?html(s)` · You responded on ${moment(r.decidedAt,venue(s),s)}`:''}</p>${responses}</article>`
 }).join('')
 return card(tr(s,'Shift change requests'),html(s)`<p>Your response is recorded here. The published schedule changes only after a separate publication.</p>${items}`,'','fairwork-consent')
}

export function fairworkSettings(s:any,site:string){
 const p=rows(s,'fairworkpolicies').find(r=>r.site===site)
 const back='/app/settings?'+new URLSearchParams({site})+'#fairwork'
 const config=form('fairwork.save',back,hidden('site',site)+(p?hidden('revision',p.revision):'')+`<div class="fields">${select('preset','Fair-workweek jurisdiction',[...fairworkPresets,{id:'custom',name:'Other city · employer-configured, unmaintained'}],p?.preset)}${select('industry','Employer industry',['retail','food-service','hospitality','full-service-restaurant','all'].map(id=>({id,name:id})),p?.industry)}${field('employees','Worldwide employees',p?.employees??0,'number','required min="0"')}${field('locations','Worldwide locations',p?.locations??1,'number','required min="0"')}${field('localEmployees','Employees in this city',p?.localEmployees??0,'number','required min="0"')}</div><label class="check"><input name="subjectToBusinessTax" type="checkbox"${p?.subjectToBusinessTax?' checked':''}> Employer is subject to San Jose business tax</label>${field('reason','Coverage review reason','','text','required maxlength="500"')}`,'Save coverage review','data-fairwork-config')
 const current=p?`<p data-fairwork-coverage><strong>${h(p.label)}</strong> · ${h(p.site)} · revision ${h(p.revision)}</p>${p.rule?`<p>Source version ${h(p.rule.version)} · notice ${h(p.rule.noticeDays)} days · rest ${h(p.rule.restMinutes)} minutes · ${p.covered&&p.rule.accessToHours?'access to hours enabled':'no access-to-hours activation'}</p><p><a class="text-link" href="${h(p.rule.source)}" target="_blank" rel="noreferrer">Official ordinance source</a></p>`:''}${disclosure('Coverage decision history',`<ul>${[...(p.versions??[]),p].map(v=>`<li>Revision ${h(v.revision)} · ${h(v.label)} · ${h(v.reason)}</li>`).join('')}</ul>`)}`:'<p>No fair-workweek coverage decision saved.</p>'
 const shifts=rows(s,'shifts').filter(x=>x.status==='published'&&x.site===site)
 const preview=p&&shifts.length?form('fairwork.preview',back,select('shiftChoice','Published shift',shifts.map(x=>({id:x.id+'|'+x.revision,name:person(s,x.staffId)+' · '+x.start})))+select('action','Proposed change',[{id:'change',name:'Change time'},{id:'cancel',name:'Cancel shift'}])+`<div class="fields">${field('start','Proposed start','','datetime-local','step="60" data-utc=""')}${field('end','Proposed end','','datetime-local','step="60" data-utc=""')}</div>`+field('reason','Change review reason','','text','required maxlength="500"'),'Record consequence preview','data-fairwork-preview'):''
 const requests=new Map(rows(s,'fairworkconsents').map(r=>[r.reviewId,r]))
 const requestable=new Set(rows(s,'fairworkConsentReviewIds'))
 const reviews=rows(s,'fairworkreviews').filter(r=>r.site===site).sort((a,b)=>b.sequence-a.sequence).map(r=>{
  const request=requests.get(r.id)
  const consent=request?`<p>${consentStatus(s,request)} · Requested ${moment(request.requestedAt,venue(s))}${request.decidedAt?` · ${h(person(s,r.staffId))} responded ${moment(request.decidedAt,venue(s))}`:''}</p>`:
   requestable.has(r.id)?form('fairwork.consent.request',back,exact(r),'Request employee consent','data-fairwork-request'):''
  return `<article data-fairwork-review><h3>${h(person(s,r.staffId))} · ${h(r.action)}</h3>${shiftTimes(s,r)}<p>${r.insideNotice?'Inside notice window':'Outside notice window or not covered'} · ${r.consentRequired?'Employee consent required':'No core consent trigger'} · ${r.shortRest.length?'Short rest requires review':'No short-rest conflict'}</p><p>Premium inputs: ${r.premiumInputs.length?r.premiumInputs.map((i:any)=>`${h(i.kind)} · ${h(i.minutes)} minutes × ${h(i.multiplier)}`).join('; '):'none'}. Rest premium not calculated.</p><p>Policy revision ${h(r.policyRevision)} · shift revision ${h(r.shiftRevision)} · ${h(r.postings.length)} posting records linked</p><p>${h(r.reason)}</p>${consent}</article>`
 }).join('')
 return card('Fair-workweek review',`<p>${h(site||'Choose a named cafe above')} · selected core coverage only. Review exceptions and employee eligibility separately.</p><p>Save a preview, then request consent separately. The employee responds in Schedule. Check the response before publishing a change. Automated consent checks at publication, good-faith estimates, rest pay and payroll transfer remain incomplete.</p>${current}${site?config:''}${preview}${reviews}`,'','fairwork')
}
