import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { resolveDevelopmentRealm } from '@nimiplatform/app-tools/development';

export const MOBILE_UI_ORIGIN = 'https://127.0.0.1:4486';
export const MOBILE_PACKAGE = 'ai.nimi.apps.presenton.dev';

const repoRoot = path.resolve(import.meta.dirname, '..');

export function readMobileTunnelRoutes() {
  const manifest = parseYaml(readFileSync(path.join(repoRoot, 'nimi.app.yaml'), 'utf8'));
  const routes = Array.isArray(manifest?.remote_access?.routes) ? manifest.remote_access.routes : [];
  return routes.map((route) => ({
    path: route.path,
    methods: Array.isArray(route.methods) ? [...route.methods] : ['GET'],
    kind: route.kind === 'websocket' ? 'websocket' : 'http',
    ...(route.kind === 'websocket' ? { websocket: true } : {}),
  }));
}

export function readMobileAccess() {
  const realm = resolveDevelopmentRealm();
  if (realm.name !== 'local') throw new Error('Presenton Android currently has only a local development source. Select --realm local.');
  return {
    appId: 'io.github.nimiplatform.presenton',
    clientId: 'io.github.nimiplatform.presenton.android.dev',
    realmEnvironmentId: realm.environmentId,
    realmBaseUrl: realm.apiOrigin,
    officialWebBaseUrl: realm.webOrigin,
    redirectUri: `${MOBILE_PACKAGE}:/oauth/callback`,
    enableTunnel: true,
    remoteAccess: {
      mode: 'pc-app-tunnel',
      routes: readMobileTunnelRoutes(),
    },
  };
}
