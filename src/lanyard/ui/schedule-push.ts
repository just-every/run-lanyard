import {html,t as tr} from '../localization'
import type {PushOutcome} from '../schedule-push'
import {disclosure,field,form,h,hidden,rows} from './shared'

export function schedulePushControls(s:any,back:string){
 const settings=rows(s,'noticepreferences')[0]
 const quietHours=form('notice.quiet.save',back,hidden('revision',settings?.revision??'')+
  html(s)`<p>Use venue time. Leave both times blank to turn quiet hours off.</p><div class="fields">${field('quietStart',tr(s,'Quiet hours start'),settings?.quietStart??'','time')}${field('quietEnd',tr(s,'Quiet hours end'),settings?.quietEnd??'','time')}</div>`,
  tr(s,'Save quiet hours'),'','secondary')
 return html(s)`<div data-schedule-push
  data-on="${h(tr(s,'Browser notifications are on for this device.'))}"
  data-off="${h(tr(s,'Browser notifications are off for this device.'))}"
  data-unavailable="${h(tr(s,'Browser notifications are unavailable here.'))}"
  data-blocked="${h(tr(s,'Allow notifications in your browser settings to turn them on.'))}"
  data-error="${h(tr(s,'Could not update browser notifications. Try again.'))}">
  <p>Get a browser notification when your shift is published, changed or canceled, or when confirmation is due.</p>
  <p data-push-status role="status"></p>
  <button data-push-enable class="secondary small" type="button" hidden>Turn on browser notifications</button>
  <button data-push-disable class="secondary small" type="button" hidden>Turn off browser notifications</button>
  <script src="/schedule-push.js" defer></script>
 </div>`+disclosure(tr(s,'Quiet hours for confirmation reminders'),quietHours)
}

export function schedulePushResults(s:any,id:string){
 const outcomes:PushOutcome[]=s.schedulePushOutcomes?.[id]??[]
 return outcomes.map(({state,devices})=>{
  const label=tr(s,state==='queued'?'Browser push queued':state==='accepted'?'Browser push accepted by provider':
   state==='failed'?'Browser push failed':'Browser push acceptance unconfirmed')
  return html(s)`<p>${h(label)} (${devices})</p>`
 }).join('')
}
