import {h,card,form,field,exact,hidden,staffSelect,disclosure} from './shared'

/** Existing Settings forms; all organization changes use the native audited commands. */
export function organizationSettings(s:any){
 if(s.actor.role!=='owner')return ''
 const back='/app/settings',businesses=s.businesses??[],locations=s.locations??[],departments=s.departments??[]
 const select=(name:string,label:string,rows:any[],value='')=>`<label>${h(label)}<select name="${h(name)}" required><option value="">Choose ${h(label.toLowerCase())}</option>${rows.map(r=>`<option value="${h(r.id)}"${r.id===value?' selected':''}>${h(r.name)}</option>`).join('')}</select></label>`
 const edit=(kind:string,row:any={})=>form('organization.'+kind+'.save',back,(row.id?exact(row):'')+field('name','Name',row.name??'','text','required maxlength="80"')+(kind==='location'?select('businessId','Business',businesses,row.businessId)+field('site','Cafe identifier',row.site??'','text',`required maxlength="80"${row.id?' readonly':''}`)+field('timezone','Location timezone',row.timezone??s.settings.timezone,'text',`required${row.id?' readonly':''}`):kind==='department'?select('locationId','Location',locations,row.locationId):''),row.id?'Save '+kind:'Create '+kind)
 const checks=(name:string,label:string,rows:any[],selected:string[])=>`<fieldset><legend>${h(label)}</legend>${rows.map(r=>`<label class="check"><input type="checkbox" name="${h(name)}" value="${h(r.id)}"${selected.includes(r.id)?' checked':''}> ${h(r.name)}${r.site?' · '+h(r.site):''}</label>`).join('')}</fieldset>`
 const memberships=(s.orgmemberships??[]).map((m:any)=>disclosure(s.staff.find((p:any)=>p.id===m.staffId)?.name??'Former person',form('organization.member.save',back,exact(m)+hidden('staffId',m.staffId)+checks('locationIds','Eligible locations',locations,m.locationIds)+checks('departmentIds','Departments',departments,m.departmentIds),'Save membership'))).join('')
 const travelLocations=locations.map((l:any)=>({...l,name:l.name===l.site?l.name:`${l.name} (${l.site})`}))
 const travelForm=(pair:string,minimumMinutes:number,button:string)=>form('organization.travel.save',back,pair+field('minimumMinutes','Minimum travel time (minutes)',minimumMinutes,'number','required min="0" step="1"'),button)
 const savedTravel=(s.travelrules??[]).map((rule:any)=>{
  const first=travelLocations.find((l:any)=>l.id===rule.firstLocationId),second=travelLocations.find((l:any)=>l.id===rule.secondLocationId)
  if(!first||!second)return ''
  return disclosure(`${first.name} ↔ ${second.name} · ${rule.minimumMinutes?rule.minimumMinutes+' min':'Off'}`,travelForm(exact(rule)+hidden('firstLocationId',first.id)+hidden('secondLocationId',second.id),rule.minimumMinutes,'Save minimum'))
 }).join('')
 const travel=locations.length<2?'<p>Create two locations to set a travel minimum.</p>':
  '<p>The minimum applies in both directions. Enter 0 to turn off the minimum for a pair.</p>'+savedTravel+
  travelForm(select('firstLocationId','Location A',travelLocations)+select('secondLocationId','Location B',travelLocations),30,'Add travel minimum')
 return card('Organization',`<p>Businesses contain locations and departments. Location eligibility limits new assignments; it grants no administrative access. Scheduling still uses the installation timezone.</p>`+disclosure('Businesses',businesses.map((r:any)=>edit('business',r)).join('')+edit('business'))+disclosure('Locations',locations.map((r:any)=>edit('location',r)).join('')+(businesses.length?edit('location'):''))+disclosure('Departments',departments.map((r:any)=>edit('department',r)).join('')+(locations.length?edit('department'):''))+disclosure('Employee locations',memberships+(locations.length?form('organization.member.save',back,staffSelect({...s,staff:s.staff.filter((p:any)=>!(s.orgmemberships??[]).some((m:any)=>m.staffId===p.id))})+checks('locationIds','Eligible locations',locations,[])+checks('departmentIds','Departments',departments,[]),'Assign locations'):''))+disclosure('Travel times',travel))
}
