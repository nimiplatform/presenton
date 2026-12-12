import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseAppManifestV2, projectShellBootstrapFromManifest } from '@nimiplatform/app-tools/vite';
import { resolveDevelopmentRealm } from '@nimiplatform/app-tools/development';

export const MOBILE_UI_ORIGIN = 'https://127.0.0.1:4486';
export const MOBILE_PACKAGE = 'ai.nimi.apps.presenton.dev';

const repoRoot = path.resolve(import.meta.dirname, '..');

export function readMobileBootstrap() {
  const manifest = parseAppManifestV2(readFileSync(path.join(repoRoot, 'nimi.app.yaml'), 'utf8'));
  const bootstrap = projectShellBootstrapFromManifest(manifest, { carrier: 'mobile' });
  if (bootstrap.remoteAccess.mode !== 'pc-app-tunnel' || !bootstrap.remoteAccess.routes.length) {
    throw new Error('Presenton Android requires PC workspace routes in nimi.app.yaml.');
  }
  return bootstrap;
}

export function readMobileAccess() {
  const realm = resolveDevelopmentRealm();
  if (realm.name !== 'local') throw new Error('Presenton Android currently has only a local development source. Select --realm local.');
  return {
    bootstrap: readMobileBootstrap(),
    clientId: 'io.github.nimiplatform.presenton.android.dev',
    realmEnvironmentId: realm.environmentId,
    realmBaseUrl: realm.apiOrigin,
    officialWebBaseUrl: realm.webOrigin,
    redirectUri: `${MOBILE_PACKAGE}:/oauth/callback`,
  };
}
