import {h,rows,owner,card,field,hidden,textarea,person,status,disclosure,form,exact} from './shared'
import {money,dateKey,addDays} from './format'
import {html,localDay,t as tr} from '../localization'

const link=(site:string,date:string,choice:Record<string,string>={},anchor='tip-pools')=>'/app/payroll?'+new URLSearchParams({tipSite:site,tipDate:date,...choice})+'#'+anchor

export function ownTipSharesCard(s:any,days:string[],back:string) {
 const shares=rows(s,'ownTipShares').filter(r=>days.includes(r.date)).sort((a,b)=>a.date.localeCompare(b.date)||a.site.localeCompare(b.site))
 if(!shares.length)return ''
 const discrepancies=rows(s,'tipdiscrepancies')
 const items=shares.map(share=>{
  const flags=discrepancies.filter(r=>r.tipPoolRootId===share.tipPoolRootId).sort((a,b)=>b.reportedAt.localeCompare(a.reportedAt))
  const canFlag=!flags.some(r=>r.status==='open'||r.tipPoolId===share.tipPoolId)
  const history=flags.map(r=>html(s)`<li><strong>${h(tr(s,r.status==='open'?'Awaiting owner review':'Resolved'))}</strong> · ${tr(s,'Flagged share')} ${h(money(r.amountCents))}<p>${h(r.reason)}</p>${r.resolution?html(s)`<p>Owner’s response: ${h(r.resolution)}</p>`:''}</li>`).join('')
  const flag=canFlag?disclosure(tr(s,'Flag a discrepancy'),form('tip.discrepancy.flag',back,exact(share)+field('reason',tr(s,'What seems wrong?'),'','text','required maxlength="500"'),tr(s,'Send to owner'),'','secondary')):''
  return html(s)`<li data-tip-share="${h(share.id)}"><strong>${h(localDay(s,share.date))} · ${h(share.site)}</strong><p>Approved share: <strong data-tip-amount>${h(money(share.amountCents))}</strong></p>${history?html(s)`<ul>${history}</ul>`:''}${flag}</li>`
 }).join('')
 return card(tr(s,'My approved tip shares'),html(s)`<ul class="swap-list">${items}</ul>`,'','own-tip-shares')
}

function discrepancies(s:any,pools:any[],q:URLSearchParams) {
 const flags=rows(s,'tipdiscrepancies').sort((a,b)=>a.status.localeCompare(b.status)||b.reportedAt.localeCompare(a.reportedAt))
 if(!flags.length)return ''
 const back=q.size?'/app/payroll?'+q:'/app/payroll'
 const entries=flags.map(r=>{
  const latest=pools.find(p=>p.status==='approved'&&p.rootId===r.tipPoolRootId&&!pools.some(n=>n.status==='approved'&&n.corrects===p.id))
  const reviewLink=`<a class="text-link" href="${h(link(r.site,r.date,{tipReview:r.tipPoolId},'tip-pool-review'))}">Review flagged pool</a>`
  const currentLink=latest&&latest.id!==r.tipPoolId?` · <a class="text-link" href="${h(link(r.site,r.date,{tipReview:latest.id},'tip-pool-review'))}">Review latest approval</a>`:''
  const response=r.status==='open'?form('tip.discrepancy.resolve',back,exact(r)+field('resolution','Response to employee','','text','required maxlength="500"'),'Resolve discrepancy','','secondary'):`<p>Owner’s response: ${h(r.resolution)}</p>`
  return `<li data-tip-discrepancy="${h(r.id)}"><h4>${h(person(s,r.staffId))} · ${h(localDay(s,r.date))} · ${h(r.site)}</h4><p>${status(r.status,r.status==='open'?'Awaiting owner review':'Resolved')} · Flagged share ${h(money(r.amountCents))}</p><p>${h(r.reason)}</p><p>${reviewLink}${currentLink}</p>${response}</li>`
 }).join('')
 return `<section aria-labelledby="tip-discrepancies"><h3 id="tip-discrepancies">Tip discrepancies</h3><p>Employees can read your response. To change a share, prepare and approve a pool correction.</p><ul class="swap-list">${entries}</ul></section>`
}
const inputRow=(v:any={})=>`<fieldset data-tip-input><legend>Manual cash or card input</legend><div class="fields">${field('reference','Source reference',v.reference??'','text','maxlength="200"')}${field('cents','Amount (USD cents)',v.cents??'','number','min="0" max="99999999" step="1"')}</div><button type="button" class="secondary" data-remove-tip-input>Remove input</button></fieldset>`
function review(s:any,p:any) {
 const job=(id:string)=>rows(s,'jobs').find(j=>j.id===id)?.name??id
 const table=(heads:string[],body:string)=>`<table class="list stack"><thead><tr>${heads.map(v=>`<th>${h(v)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`
 const allocations=table(['Person','Job','Approved minutes','Allocation'],p.allocations.map((a:any)=>`<tr data-tip-allocation="${h(a.staffId)}"><td data-label="Person">${h(person(s,a.staffId))}</td><td data-label="Job">${h(job(a.job))}</td><td data-label="Approved minutes">${h(a.minutes)}</td><td data-label="Allocation">${h(money(a.cents))}</td></tr>`).join(''))
 const sources=table(['Source','Person','Job','Minutes'],p.sources.map((x:any)=>`<tr><td data-label="Source">${h(x.timeId)} · revision ${h(x.revision)}</td><td data-label="Person">${h(person(s,x.staffId))}</td><td data-label="Job">${h(job(x.job))}</td><td data-label="Minutes">${h(x.minutes)}</td></tr>`).join(''))
 const inputs=table(['Tip source','Amount'],[...p.inputs.map((v:any)=>({label:'Manual input · '+v.reference,cents:v.cents})),...p.declarations.map((v:any)=>({label:'Whole declaration · '+person(s,v.staffId)+' · '+v.timeId+' revision '+v.revision,cents:v.cents}))].map(v=>`<tr><td data-label="Tip source">${h(v.label)}</td><td data-label="Amount">${h(money(v.cents))}</td></tr>`).join(''))
 return `<p data-tip-total><strong>${h(money(p.totalCents))}</strong> from reviewed inputs · ${h(p.totalMinutes)} approved minutes · revision ${h(p.revision)}</p>${p.corrects?`<p>Correction of <a href="#tip-pool-${h(p.corrects)}">${h(p.corrects)}</a></p>`:''}<p>${h(p.reason)}</p>${allocations}${disclosure('Inputs and source revisions',inputs+sources+`<ul>${p.people.map((v:any)=>`<li>${h(person(s,v.id))} · person revision ${h(v.revision)} · employment profile revision ${h(v.profileRevision)}</li>`).join('')}</ul><p class="tip-digest">Reviewed source digest: ${h(p.sourceDigest)}</p>`)}
 ${p.status==='draft'?`<form method="post" data-tip-approve>${hidden('id',p.id)}${hidden('revision',p.revision)}<label class="check"><input type="checkbox" name="consent" required> I reviewed eligibility, all sources and allocations and approve this exact revision.</label><button type="submit">Approve reviewed pool</button><p role="status" aria-live="polite" data-tip-status></p></form>`:`<p>Approved ${h(p.approvedAt)}. Native approval does not establish payment or legal eligibility.</p>`}`
}

export function tipPoolsCard(s:any,q:URLSearchParams,now:number) {
 if(!owner(s))return ''
 const pools=rows(s,'tippools'),selected=pools.find(p=>p.id===q.get('tipReview')),correction=pools.find(p=>p.id===q.get('tipCorrects')&&p.status==='approved'&&!pools.some(n=>n.status==='approved'&&n.corrects===p.id)),initial=selected??correction
 const corrects=correction?.id??(selected?.status==='approved'?selected.id:initial?.corrects),retired=selected?.status==='approved'&&pools.some(n=>n.status==='approved'&&n.corrects===selected.id)
 const date=initial?.date??q.get('tipDate')??addDays(dateKey(now,s.settings.timezone),-1),site=initial?.site??q.get('tipSite')??rows(s,'locations')[0]?.site??rows(s,'staff').find(p=>p.site)?.site??''
 const sources=s.tipPoolSources??{work:[],declarations:[],current:{}},work=sources.work.filter((w:any)=>w.date===date&&w.site===site),history=pools.filter(p=>p.site===site&&p.date===date)
 const people=rows(s,'staff').filter(p=>p.active&&!p.erasedAt&&p.role==='staff'&&p.email!==s.actor.email&&rows(s,'workforce').some(w=>w.staffId===p.id&&w.classification==='hourly employee'))
 const sites=[...new Set<string>([site,...rows(s,'locations').map(l=>l.site),...sources.work.map((w:any)=>w.site)])].sort()
 const picker=`<form method="get" action="/app/payroll"><div class="fields"><label>Cafe<select name="tipSite">${sites.map(v=>`<option${v===site?' selected':''} value="${h(v)}">${h(v||'Default cafe')}</option>`).join('')}</select></label>${field('tipDate','Completed service date',date,'date','required')}</div><button type="submit" class="secondary">Open pool date</button></form>`
 const check=(name:string,value:string,label:string,checked=false)=>`<label class="check"><input type="checkbox" name="${h(name)}" value="${h(value)}"${checked?' checked':''}> ${h(label)}</label>`
 const jobs=`<fieldset><legend>Eligible jobs · choose explicitly</legend>${rows(s,'jobs').map(j=>check('jobs',j.id,j.name+' · '+work.filter((w:any)=>w.job===j.id).reduce((n:number,w:any)=>n+w.minutes,0)+' approved minutes',initial?.jobs.includes(j.id))).join('')||'<p>No jobs are configured.</p>'}</fieldset>`
 const participants=`<fieldset><legend>Employer-reviewed ordinary hourly employees</legend>${people.map(p=>check('participants',p.id,p.name+' · '+work.filter((w:any)=>w.staffId===p.id).reduce((n:number,w:any)=>n+w.minutes,0)+' approved minutes',initial?.participants.includes(p.id))).join('')||'<p>No ordinary hourly employees are configured.</p>'}</fieldset>`
 const declarations=`<fieldset><legend>Whole clock-out declarations</legend>${sources.declarations.filter((d:any)=>d.work.some((w:any)=>w.site===site&&w.date===date)).map((d:any)=>check('declarationIds',d.timeId,person(s,d.staffId)+' · '+money(d.cents)+' · '+d.timeId+' revision '+d.revision,initial?.declarations.some((v:any)=>v.timeId===d.timeId))).join('')||'<p>No declarations with current approved work at this cafe and date.</p>'}</fieldset>`
 const form=`<h3>${corrects?'Prepare correction':'Prepare pool review'}</h3><form method="post" data-tip-prepare>${hidden('site',site)}${hidden('date',date)}${corrects?hidden('corrects',corrects):''}${jobs}${participants}${declarations}<div data-tip-inputs>${(initial?.inputs.length?initial.inputs:[{}]).map(inputRow).join('')}</div><template>${inputRow()}</template><button type="button" class="secondary" data-add-tip-input>Add manual input</button>${textarea('reason','Eligibility and source review reason',initial?.reason??'','required maxlength="500"')}<p>Review includes only approved minutes in the chosen jobs. Resolve pending time and open punches first. Preparing a review changes no approved earnings.</p><button type="submit">Prepare pool review</button><p role="status" aria-live="polite" data-tip-status></p><noscript>Enable JavaScript to prepare and separately approve a pool.</noscript></form>`
 const current=selected?`<article id="tip-pool-review" data-tip-review><h3>Pool review · ${status(selected.status)}</h3>${sources.current[selected.id]===false?'<p class="warning">Approved work changed. Prepare a fresh review before approval or payroll.</p>':''}${review(s,selected)}</article>`:''
 const historyView=history.length?`<h3>Draft and approved history</h3>${history.map(p=>`<article id="tip-pool-${h(p.id)}" data-tip-history="${h(p.id)}"><h4>${status(p.status)} · ${h(money(p.totalCents))} · revision ${h(p.revision)}</h4><p>Pool ${h(p.id)}${p.corrects?' · corrects '+h(p.corrects):''}${pools.some(n=>n.status==='approved'&&n.corrects===p.id)?' · replaced by an approved correction':''}</p><a class="text-link" href="${h(link(site,date,{tipReview:p.id}))}">Review sources and allocations</a>${p.status==='approved'&&!pools.some(n=>n.status==='approved'&&n.corrects===p.id)?` · <a class="text-link" href="${h(link(site,date,{tipCorrects:p.id}))}">Prepare correction</a>`:''}</article>`).join('')}`:'<p>No pool reviews for this cafe and date.</p>'
 return card('Tip pools',`<p>Owner review · one completed cafe and date. Only employer-reviewed ordinary hourly employees may participate; owners and managers are excluded. Manual cash or card inputs and whole declarations allocate by approved work minutes, conserving every cent. POS intake, provider application and payment remain unproved.</p>${discrepancies(s,pools,q)}${picker}${current}${retired?'<p>This approval is historical. Choose the latest approved pool in the history to prepare a correction.</p>':form}${historyView}<script src="/tip-pools.js" defer></script>`,'','tip-pools')
}
