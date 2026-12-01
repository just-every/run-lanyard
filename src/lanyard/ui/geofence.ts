import {captureName,punchFlag,html,t as tr} from '../localization'
import {h,rows,moment,owner,card,disclosure,form,field,hidden} from './shared'
import {shiftForClock} from '../domain/clockrules'
import {LOCATION_NOTICE} from '../domain/geofence'
import {sitesOf} from './week'

export function geofenceSettings(s:any){
 if(!owner(s))return ''
 const policies=rows(s,'geofences')
 const sites=[...new Set([...sitesOf(s),...rows(s,'locations').map(r=>r.site)])].sort()
 const available=sites.filter(site=>!policies.some(r=>r.site===site))
 const editor=(r:any={})=>{
  const site=r.revision
   ?hidden('site',r.site)+hidden('revision',r.revision)
   :`<label>Cafe<select name="site" aria-label="Cafe" required><option value="">Choose a cafe</option>${available.map(site=>`<option value="${h(site)}">${h(site)}</option>`).join('')}</select></label>`
  const fields=`<div class="fields">${site}<label>Punch location<select name="enabled" aria-label="Punch location"><option value="false"${r.enabled?'':' selected'}>Off</option><option value="true"${r.enabled?' selected':''}>On</option></select></label>
   ${field('latitude','Latitude',r.latitude,'number','required min="-90" max="90" step="any"')}
   ${field('longitude','Longitude',r.longitude,'number','required min="-180" max="180" step="any"')}
   ${field('radiusMeters','Clock-in radius (meters)',r.radiusMeters,'number','required min="1" max="100000" step="any"')}
   ${field('maxAccuracyMeters','Maximum location uncertainty (meters)',r.maxAccuracyMeters,'number','required min="1" max="10000" step="any"')}
   ${field('retentionDays','Location retention (days from punch)',r.retentionDays,'number','required min="1" max="3650" step="1"')}</div>
   <label class="check"><input type="checkbox" name="consent" required> I approve this site’s punch location policy.</label>`
  return form('geofence.save','settings',fields,'Save geofence','','secondary')
 }
 const saved=policies.map(r=>disclosure(`${r.site} · ${r.enabled?'On':'Off'} · ${r.radiusMeters} m · ${r.retentionDays} days`,editor(r))).join('')
 const add=available.length?disclosure('Add a site geofence',editor()):''
 const empty=!sites.length&&!policies.length?'<p>Add a location under Organization or assign a home cafe in People to set up a site geofence.</p>':''
 return card('Site geofences',`<p>When enabled, staff use an <a class="text-link" href="/app/people#clock-networks">enrolled clock device</a> and can consent to a location check at clock-in and clock-out. Outside or uncertain punches stay on the timesheet for review.</p><p class="note">Only the employee and owner can see punch coordinates. After the retention period, eligible coordinates can be erased by the owner. Erasure is manual and keeps the punch facts.</p>${saved}${add}${empty}`,'','site-geofences')
}

export function locationFields(s:any,now=Date.now()){
 const open=rows(s,'clocks').find(k=>k.staffId===s.actor.staffId&&k.status==='open'),shift=open?rows(s,'shifts').find(x=>x.id===open.shiftId):shiftForClock(s,s.actor.staffId,new Date(now).toISOString()),site=open?.transfers?.at(-1)?.site||shift?.site||rows(s,'staff').find(p=>p.id===s.actor.staffId)?.site||''
 if(!rows(s,'geofences').some(r=>r.site===site&&r.enabled))return ''
 return html(s)`<fieldset data-punch-location><legend>Punch location notice</legend><p>${h(tr(s,LOCATION_NOTICE))}</p><label class="check"><input type="checkbox" name="locationNoticeSeen"> I have read this site's location notice</label><label class="check"><input type="checkbox" name="locationConsent"> I consent to location capture for this punch</label><p class="note">Location is requested once when you clock in or out. Declining or unavailable location keeps the punch with a named exception.</p></fieldset>`
}
export function locationReview(s:any,r:any){
 return r.locationReview?.length?html(s)`<div class="punch-locations">${r.locationReview.map((p:any)=>html(s)`<p class="note"><strong>${h(captureName(s,p.name))} · ${h(punchFlag(s,p.status))}</strong><br>Captured ${moment(p.capturedAt,s.settings.timezone,s)}${p.latitude!==undefined?html(s)`<br>Location ${h(p.latitude)}, ${h(p.longitude)} · accuracy ${h(p.accuracyMeters)} m · distance ${h(Math.round(p.distanceMeters))} m`:''}${p.erasedAt?html(s)`<br>Coordinates erased; punch facts retained`:''}${p.hold?html(s)`<br>Retention hold`:''}${(p.reviews??[]).map((v:any)=>html(s)`<br>Owner review: ${h(v.reason)}`).join('')}</p>`).join('')}</div>`:''
}
