async function payrollPasskeyCommand(name, input = {}) {
 const response = await fetch('/api/lanyard/command', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, input }),
 })
 const result = await response.json()
 if (!response.ok) throw new Error(result.error)
 return result
}

async function withPayrollPasskey(button, status, action) {
 button.disabled = true
 status.textContent = ''
 try {
  if (!globalThis.PublicKeyCredential?.parseCreationOptionsFromJSON ||
      !PublicKeyCredential.parseRequestOptionsFromJSON || !PublicKeyCredential.prototype.toJSON) {
   throw new Error('Open Lanyard in a current browser on a secure address to use payroll passkeys.')
  }
  await action()
 } catch (error) {
  status.textContent = error.name === 'NotAllowedError'
   ? 'Passkey verification was cancelled or unavailable. Try again with your passkey.' : error.message
 } finally {
  button.disabled = false
 }
}

for (const button of document.querySelectorAll('[data-payroll-enroll]')) {
 button.addEventListener('click', () => withPayrollPasskey(button, button.parentElement.querySelector('[data-passkey-status]'), async () => {
  const options = await payrollPasskeyCommand('payroll.passkey.register-options')
  const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) })
  await payrollPasskeyCommand('payroll.passkey.register', { credential: credential.toJSON() })
  location.assign(button.dataset.payrollEnroll)
 }))
}

for (const form of document.querySelectorAll('form[data-payroll-passkey]')) {
 const proof = form.elements.namedItem('passkey')
 let submitting = false
 form.addEventListener('submit', async event => {
  if (submitting) return
  event.preventDefault()
  await withPayrollPasskey(form.querySelector('button[type="submit"]'), form.querySelector('[data-passkey-status]'), async () => {
   const id = form.elements.namedItem('id').value
   const revision = Number(form.elements.namedItem('revision').value)
   const options = await payrollPasskeyCommand('payroll.passkey.export-options', { id, revision })
   const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) })
   if (!form.reportValidity()) return
   proof.value = JSON.stringify(credential.toJSON())
   submitting = true
   form.requestSubmit()
   submitting = false
   proof.value = ''
  })
 })
}
