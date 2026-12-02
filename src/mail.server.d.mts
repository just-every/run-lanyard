import type { MailSender } from './modules/operator-auth/index.mjs'
import type { Bindings } from './auth.server'
export function isRerOperatorEmail(email: string): boolean
export function operatorMail(env: Bindings): MailSender | undefined
