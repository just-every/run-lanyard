import {card,exact,form,hidden} from './shared'

export function payrollPasskeyPolicy(s:any) {
 const required=s.settings.payrollPasskeyRequired
 return card('Payroll passkeys','<p>Require each payroll administrator to verify with their registered passkey when exporting a reviewed batch.</p>'+
  form('settings.payrollPasskey','settings',`<label>Payroll export verification<select name="required">
  <option value="false"${required?'':' selected'}>Off</option>
  <option value="true"${required?' selected':''}>Require a passkey</option></select></label>`,'Save payroll verification'))
}

export function payrollPasskeyRegistration(s:any,back:string) {
 if(!s.settings.payrollPasskeyRequired||s.actor.role==='owner')return ''
 return card('Payroll passkey',s.payrollPasskeyRegistered
  ? '<p>Passkey registered. You’ll verify each batch when you export it.</p>'
  : `<p>Register a passkey after signing in to export payroll from this account.</p>
     <button type="button" data-payroll-enroll="${back}">Register payroll passkey</button><p role="status" data-passkey-status></p>
     <noscript><p>Enable JavaScript to register and use a payroll passkey.</p></noscript>`)
}

export function payrollExportForm(s:any,b:any,back:string,reviewLabel:string,button:string,buttonClass='') {
 const required=s.actor.role!=='owner'&&s.settings.payrollPasskeyRequired
 return form('payroll.export',back,exact(b)+`<label class="check"><input type="checkbox" required> ${reviewLabel}</label>`+
  (required?hidden('passkey','')+'<p role="status" data-passkey-status></p>':''),
  required?'Verify passkey and export':button,required?'data-payroll-passkey':'',buttonClass)
}
