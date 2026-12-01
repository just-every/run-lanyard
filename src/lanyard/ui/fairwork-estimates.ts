import {t} from '../localization'
import {card,disclosure,exact,field,form,h,hidden,moment,rows,venue} from './shared'

function estimateRecord(s:any,r:any){
 const term=(label:string,value:string)=>`<dt>${h(label)}</dt><dd>${value}</dd>`
 const facts=[
  term(t(s,'Issued'),moment(r.issuedAt,venue(s),s)),
  term(t(s,'Effective date'),h(r.effectiveDate)),
  term(t(s,'Typical weekly hours'),h(r.weeklyHours)),
  term(t(s,'Typical workdays'),h(r.workdays)),
  term(t(s,'On-call expectations'),h(r.onCall)),
  term(t(s,'Receipt'),r.acknowledgment?moment(r.acknowledgment.at,venue(s),s):h(t(s,'No acknowledgment recorded')))
 ]
 return `<article><h3>${h(r.site)} · ${h(t(s,'Version {version}',{version:r.version}))}</h3><dl>${facts.join('')}</dl></article>`
}

function estimateHistory(s:any,estimate:any){
 return estimate.versions.length?disclosure(t(s,'Previous estimates'),estimate.versions.slice().reverse().map((r:any)=>estimateRecord(s,r)).join('')):''
}

export function personalEstimates(s:any,back:string){
 const estimates=rows(s,'fairworkestimates').filter(r=>r.staffId===s.actor.staffId)
 if(!estimates.length)return ''
 const body=estimates.map(r=>estimateRecord(s,r)+(r.acknowledgment?'':form('fairwork.estimate.acknowledge',back,exact(r),t(s,'Acknowledge this estimate')))+estimateHistory(s,r)).join('')
 return card(t(s,'My good-faith schedule estimates'),body,'','my-estimates')
}

export function estimateSettings(s:any,site:string,policy:any,q:URLSearchParams){
 const estimates=rows(s,'fairworkestimates').filter(r=>r.site===site)
 if(!policy?.covered&&!estimates.length)return ''
 const people=rows(s,'staff').filter(p=>(p.active&&p.site===site)||estimates.some(r=>r.staffId===p.id))
 const person=people.find(p=>p.id===q.get('estimateStaff'))
 const options=people.map(p=>`<option value="${h(p.id)}"${p===person?' selected':''}>${h(p.name)}</option>`).join('')
 const picker=people.length?`<form method="get" action="/app/settings#estimates">${hidden('site',site)}<label>Employee<select name="estimateStaff" aria-label="Employee" required><option value="">Choose an employee</option>${options}</select></label><button>Open estimate</button></form>`:'<p>No active employees at this cafe.</p>'
 let body=`<p>${h(site)}</p>${picker}`
 if(person){
  const current=estimates.find(r=>r.staffId===person.id)
  body+=`<h3>${h(person.name)}</h3>`+(current?estimateRecord(s,current)+estimateHistory(s,current):'<p>No estimate issued yet.</p>')
  if(policy?.covered&&person.active&&person.site===site){
   const back='/app/settings?'+new URLSearchParams({site,estimateStaff:person.id})+'#estimates'
   const fields=field('effectiveDate','Effective date',current?.effectiveDate,'date','required')
    +field('weeklyHours','Typical weekly hours',current?.weeklyHours,'number','required min="0" max="168" step="any"')
    +field('workdays','Typical workdays',current?.workdays,'text','required maxlength="200" placeholder="e.g. Monday through Thursday"')
    +field('onCall','On-call expectations',current?.onCall,'text','required maxlength="500" placeholder="e.g. One Saturday per month"')
   body+=form('fairwork.estimate.issue',back,hidden('site',site)+hidden('staffId',person.id)+hidden('policyRevision',policy.revision)+(current?exact(current):'')+`<div class="fields">${fields}</div>`,current?'Issue revised estimate':'Issue estimate')
  }
 }
 return card('Good-faith schedule estimates',body,'','estimates')
}
