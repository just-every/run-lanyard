import { readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { operatorInstaller, developmentTarget, previewTarget } from '@runeditrun/rer/operator-installer';
import { selectLocalState } from '@runeditrun/rer/local/state';
import { commandAdapter as createCommandAdapter } from '@runeditrun/rer/adapter';
import { ownerDeploy } from '@runeditrun/rer/deploy';
import { localPortability } from '@runeditrun/rer/portability';
import * as model from './ui/seed.mjs';

export { selectLocalState };
const brandingFile = 'src/branding.json';
const localBrandingFile = '.rer/local/lanyard-branding.json';
export function readBranding(root) {
 try { return JSON.parse(readFileSync(join(root, localBrandingFile), 'utf8')); }
 catch (error) {
  if (error.code !== 'ENOENT') throw error;
  return JSON.parse(readFileSync(join(root, brandingFile), 'utf8'));
 }
}
export function brandingDefaults(root) {
 const branding = readBranding(root);
 return { APP_NAME: branding.name, PRIMARY_COLOR: branding.primaryColor, APP_SCHEDULE_LABEL: branding.scheduleLabel ?? '' };
}

const lifecycle = operatorInstaller({
 database: 'foundation', features: model.features,
 async prepare({ root, input, store }) {
  // export and import run prepare without answers; the saved branding stays.
  if (input.APP_NAME === undefined && input.PRIMARY_COLOR === undefined && input.APP_SCHEDULE_LABEL === undefined) return;
  const current = readBranding(root);
  const defaults = JSON.parse(readFileSync(join(root, brandingFile), 'utf8'));
  const branding = {
   name: input.APP_NAME ?? current.name,
   primaryColor: input.PRIMARY_COLOR ?? current.primaryColor,
   scheduleLabel: input.APP_SCHEDULE_LABEL ?? current.scheduleLabel ?? '',
  };
  await store.step('Saving application branding');
  if (branding.name === defaults.name && branding.primaryColor === defaults.primaryColor && branding.scheduleLabel === (defaults.scheduleLabel ?? '')) {
   await rm(join(root, localBrandingFile), { force: true });
   return;
  }
  await mkdir(join(root, '.rer/local'), { recursive: true });
  const destination = join(root, localBrandingFile), temporary = destination + '.' + randomUUID();
  const customAccent = branding.primaryColor.toLowerCase() !== defaults.primaryColor.toLowerCase();
  try {
   await writeFile(temporary, JSON.stringify({ ...branding, customAccent }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
   await rename(temporary, destination);
  } finally {
   await rm(temporary, { force: true });
  }
 },
});
export const adapter = lifecycle;
export const { install } = lifecycle;
export const commandAdapter = createCommandAdapter(lifecycle, {
 dev: developmentTarget, preview: previewTarget, verify: ['pnpm', ['run', 'verify:app']], deploy: ownerDeploy('deploy.json', lifecycle),
 mailOffSignIn: 'rer signin',
 portability: localPortability({ database: 'foundation', buckets: { FILES: 'FILES' }, policyModule: 'src/lanyard/archive-policy.mjs', transient: ['local runtime caches and logs'] }),
 setup: { manifestFile: 'rer-setup.json' }, browserModule: 'scripts/installer/ui/seed.mjs',
 // The run site (rer build --site, rer deploy --site, RER_SITE): pages from
 // edition identity and Run data, written to an ignored folder; its domain is in deploy-site.json.
 site: { entry: 'src/site/pages.ts', output: 'dist/site', declaration: 'deploy-site.json' },
 // Local dev identity: the local-only Worker entry, the build output rer build
 // scans for the dev layer, and the kept end-to-end email-link test.
 devIdentity: { entry: 'src/server.dev.ts', output: ['dist'], emailLinkTest: 'tests/email-link.mjs' },
 localOnlyKeys: ['RER_DEV_ORIGIN', 'RER_DEV_IDENTITY'],
 product: model.product.name, input: { names: { email: 'OWNER_EMAIL', name: 'displayName' }, defaults(root) { return { ...brandingDefaults(root), MAIL_PROVIDER: 'development' }; } },
});
