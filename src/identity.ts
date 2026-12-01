// The public run site describes the seed. Setup brands the installed Lobby.
import type { EditionIdentity } from './base/identity'
import branding from './branding.json'
import site from '../deploy-site.json'

export const runIdentity: EditionIdentity = {
  product: 'Lanyard',
  deployment: 'Lanyard',
  purpose: '{deployment} keeps the weekly schedule, phone clocking and approved hours together.',
  tagline: 'A full crew, paid right. Free, open source scheduling and time clock for US hourly teams.',
  signInPath: '/signin',
  // The run site `rer deploy --site` publishes (deploy-site.json).
  runSite: `https://${site.domain}`,
  // An installed instance serves the Lobby at /.
  installedHome: 'lobby',
  theme: '/rer-theme.css',
  mark: '/brand/mark.svg',
  fonts: '/fonts/fonts.css',
  accentColor: '#9B1B3A',
}

export const identity: EditionIdentity = {
  ...runIdentity,
  product: branding.name,
  deployment: branding.name,
  accentColor: branding.primaryColor,
}
