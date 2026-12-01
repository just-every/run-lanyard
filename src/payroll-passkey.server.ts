import {
 generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
 type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { decodeAttestationObject, isoBase64URL } from '@simplewebauthn/server/helpers'
import type { Session } from './modules/operator-auth/index.mjs'
import { need } from './lanyard/domain/model'

type Credential = { credential_id: string; public_key: string; counter: number }
type Purpose = 'register' | 'export'
const lifetime = 5 * 60_000

export function assertPayrollPasskeyOrigin(origin: string) {
 const { hostname, protocol } = new URL(origin)
 const loopback = hostname === 'localhost' || hostname.endsWith('.localhost')
 need(!/^\d+(\.\d+){3}$/.test(hostname) && !hostname.startsWith('[') && (protocol === 'https:' || loopback),
  'Open Lanyard at its named HTTPS address to use passkeys. For local development, use localhost.', 409)
}

export function payrollPasskeys(db: D1Database, origin: string, session: Session, staffId: string, productName: string) {
 const rpID = new URL(origin).hostname
 const identity = [session.operator.id, staffId, rpID] as const
 const credential = () => db.prepare(`SELECT credential_id, public_key, counter FROM l_payroll_passkeys
   WHERE operator_id=? AND staff_id=? AND rp_id=?`).bind(...identity).first<Credential>()

 async function saveChallenge(purpose: Purpose, scope: string, challenge: string) {
  const now = Date.now()
  await db.batch([
   db.prepare('DELETE FROM l_payroll_passkey_challenges WHERE expires_at<=?').bind(now),
   db.prepare(`INSERT INTO l_payroll_passkey_challenges(session_id,purpose,staff_id,scope,challenge,expires_at)
     VALUES(?,?,?,?,?,?) ON CONFLICT(session_id,purpose) DO UPDATE SET staff_id=excluded.staff_id,
     scope=excluded.scope, challenge=excluded.challenge, expires_at=excluded.expires_at`)
    .bind(session.id, purpose, staffId, scope, challenge, now + lifetime),
  ])
 }

 async function takeChallenge(purpose: Purpose, scope: string) {
  const row = await db.prepare(`DELETE FROM l_payroll_passkey_challenges
    WHERE session_id=? AND purpose=? AND staff_id=? AND scope=? AND expires_at>?
    RETURNING challenge`).bind(session.id, purpose, staffId, scope, Date.now()).first<{ challenge: string }>()
  need(row, 'Start passkey verification again for this session and review.', 403)
  return row.challenge
 }

 return {
  async registered() { return Boolean(await credential()) },
  async registrationOptions() {
   assertPayrollPasskeyOrigin(origin)
   need(!await credential(), 'You already have a payroll passkey for this site.', 409)
   const options = await generateRegistrationOptions({ rpName: productName, rpID,
    userID: new TextEncoder().encode(staffId), userName: session.operator.email,
    userDisplayName: session.operator.displayName, attestationType: 'none', timeout: lifetime,
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' } })
   await saveChallenge('register', origin, options.challenge)
   return options
  },
  async register(response: unknown) {
   const expectedChallenge = await takeChallenge('register', origin)
   const registration = response as RegistrationResponseJSON
   const result = await Promise.resolve().then(() => {
    const attestation = decodeAttestationObject(isoBase64URL.toBuffer(registration.response.attestationObject))
    if (attestation.get('fmt') !== 'none') return null
    return verifyRegistrationResponse({ response: registration,
     expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true })
   }).catch(() => null)
   need(result?.verified, 'Payroll passkey registration could not be verified.', 403)
   const { id, publicKey, counter } = result.registrationInfo.credential
   const saved = await db.prepare(`INSERT INTO l_payroll_passkeys(operator_id,staff_id,rp_id,credential_id,public_key,counter)
     VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING`).bind(...identity, id, isoBase64URL.fromBuffer(publicKey), counter).run()
   need(saved.meta.changes === 1, 'A payroll passkey is already registered for this account or device.', 409)
   return { registered: true }
  },
  async exportOptions(id: string, revision: number) {
   assertPayrollPasskeyOrigin(origin)
   const stored = await credential()
   need(stored, 'Register a payroll passkey before exporting.', 403)
   const options = await generateAuthenticationOptions({ rpID, timeout: lifetime, userVerification: 'required',
    allowCredentials: [{ id: stored.credential_id }] })
   await saveChallenge('export', JSON.stringify([origin, id, revision]), options.challenge)
   return options
  },
  async verifyExport(id: string, revision: number, response: unknown) {
   need(response, 'Verify this payroll batch with your registered passkey before exporting.', 403)
   const stored = await credential()
   need(stored, 'Register a payroll passkey before exporting.', 403)
   const expectedChallenge = await takeChallenge('export', JSON.stringify([origin, id, revision]))
   const result = await verifyAuthenticationResponse({ response: response as AuthenticationResponseJSON,
    expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    credential: { id: stored.credential_id, publicKey: isoBase64URL.toBuffer(stored.public_key), counter: stored.counter },
   }).catch(() => null)
   const assertion = response as AuthenticationResponseJSON
   need(result?.verified && assertion.id === stored.credential_id &&
    (!assertion.response.userHandle || assertion.response.userHandle === isoBase64URL.fromUTF8String(staffId)),
    'Payroll passkey verification failed. Review the batch and try again.', 403)
   const updated = await db.prepare(`UPDATE l_payroll_passkeys SET counter=? WHERE credential_id=? AND counter=?`)
    .bind(result.authenticationInfo.newCounter, stored.credential_id, stored.counter).run()
   need(updated.meta.changes === 1, 'Start passkey verification again for this review.', 409)
  },
 }
}
