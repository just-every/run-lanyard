import {html,t as tr} from '../localization'
import {h} from './shared'

export function schedulePushControls(s:any){
 return html(s)`<div data-schedule-push
  data-on="${h(tr(s,'Browser notifications are on for this device.'))}"
  data-off="${h(tr(s,'Browser notifications are off for this device.'))}"
  data-unavailable="${h(tr(s,'Browser notifications are unavailable here.'))}"
  data-blocked="${h(tr(s,'Allow notifications in your browser settings to turn them on.'))}"
  data-error="${h(tr(s,'Could not update browser notifications. Try again.'))}">
  <p>Get a browser notification when your shift is published, changed or canceled.</p>
  <p data-push-status role="status"></p>
  <button data-push-enable class="secondary small" type="button" hidden>Turn on browser notifications</button>
  <button data-push-disable class="secondary small" type="button" hidden>Turn off browser notifications</button>
  <script src="/schedule-push.js" defer></script>
 </div>`
}
