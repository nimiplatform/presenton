import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, webContents, shell } from 'electron';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';
import type { NimiElectronLocalAppTunnelProxy } from '@nimiplatform/kit/shell/electron/main';

// This is the generated reference Host's profile and protected-session wiring.
try { configureNimiElectronAppHostProfile(app); }
catch (error) { process.stderr.write(`[presenton-host-profile] ${String(error)}\n`); app.exit(78); throw error; }

const { registerNimiElectronAppBridge, registerNimiElectronAppAssetProtocolScheme, isAllowedElectronRendererUrl } = await import('@nimiplatform/kit/shell/electron/main');
const { PresentonBackend, availablePort, helperEnvironment } = await import('./backend.js');
const { spawn } = await import('node:child_process');
const {
  PRESENTON_TUNNEL_ROUTES,
  createTunnelWorkspaceForwarder,
} = await import('./web-workspace.js');

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;
const production = __NIMI_ELECTRON_PRODUCTION__;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Native presentation is separate from metadata.icon artwork shown in Nimi Home.
const nativeAppIconPath = path.join(root, 'assets', 'native', process.platform === 'win32' ? 'windows.ico' : process.platform === 'darwin' ? 'macos.png' : 'app.png');
const args = process.argv.filter((arg) => arg.startsWith('--nimi-dev-renderer-url='));
if (process.argv.includes('--nimi-dev-renderer-url') || args.length > 1 || (production && args.length)) throw new Error('Invalid supervised renderer URL');
const developmentUrl = args[0]?.split('=').slice(1).join('=');
if (developmentUrl && developmentUrl !== 'http://127.0.0.1:6016') throw new Error('Renderer URL differs from the Presenton manifest');
if (!production && !developmentUrl) throw new Error('Launch Presenton with pnpm dev');
const origin = developmentUrl || `http://127.0.0.1:${await availablePort()}`;
const routes = ['/', '/dashboard', '/upload', '/outline', '/presentation', '/documents-preview', '/templates', '/custom-template', '/settings', '/community', '/template-preview', '/pdf-maker'];
const allowedRendererUrls = routes.map((route) => origin + route);
const stateFile = developmentUrl ? path.join(root, '.nimi/local/backend.json') : path.join(app.getPath('temp'), 'presenton-backend.json');
const businessRoot = production ? path.join(process.resourcesPath, 'presenton') : root;
const backend = new PresentonBackend({ appRoot: businessRoot, storageRoot: path.join(app.getPath('appData'), 'Presenton Nimi', 'workspaces'), stateFile, rendererOrigin: origin, production });
let bridge: ReturnType<typeof registerNimiElectronAppBridge> | undefined;
let nextProcess: ReturnType<typeof spawn> | undefined;
let tunnelForwarder: Awaited<ReturnType<typeof createTunnelWorkspaceForwarder>> | undefined;
let tunnelProxy: NimiElectronLocalAppTunnelProxy | undefined;
let tunnelError = '';
let sessionGeneration = 0;
let quitting = false;
let shutdownPromise: Promise<void> | undefined;
let reconnecting = false;

async function stopTunnel(): Promise<void> {
  const closingProxy = tunnelProxy;
  tunnelProxy = undefined;
  await closingProxy?.close().catch(() => undefined);

  const closingForwarder = tunnelForwarder;
  tunnelForwarder = undefined;
  await closingForwarder?.close().catch(() => undefined);
}

async function stopChildProcess(child: ReturnType<typeof spawn> | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      clearTimeout(giveUpTimer);
      resolve();
    };
    child.once('exit', finish);
    child.once('close', finish);
    child.once('error', finish);
    const forceTimer = setTimeout(() => {
      if (!settled && child.exitCode === null && child.signalCode === null) {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }
    }, 1500);
    const giveUpTimer = setTimeout(finish, 3000);
    try { child.kill(); } catch { finish(); }
  });
}

app.setName('Presenton — Nimi');
app.setAppUserModelId('ai.nimi.apps.io.github.nimiplatform.presenton');
Menu.setApplicationMenu(null);
registerNimiElectronAppAssetProtocolScheme(protocol);

async function createWindow() {
  const window = new BrowserWindow({
    icon: nativeAppIconPath, width: 1360, height: 900, minWidth: 800, minHeight: 600, title: 'Presenton',
    webPreferences: { preload: path.join(root, 'dist-electron/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (target.protocol === 'https:' || target.protocol === 'http:') void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => { if (!isAllowedElectronRendererUrl(url, allowedRendererUrls)) event.preventDefault(); });
  try { await window.loadURL(origin); } catch (error) { if (!window.isDestroyed()) throw error; }
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(nativeAppIconPath);
  if (production) {
    let serverError = '';
    nextProcess = spawn(process.execPath, [path.join(businessRoot, 'servers/nextjs/.next-production/standalone/servers/nextjs/server.js')], {
      env: {
        ...helperEnvironment(), ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production', HOSTNAME: '127.0.0.1', PORT: new URL(origin).port,
        PRESENTON_BACKEND_STATE: stateFile, PRESENTON_APP_ROOT: businessRoot, EXPORT_PACKAGE_ROOT: path.join(businessRoot, 'presentation-export'),
      },
      cwd: path.join(businessRoot, 'servers/nextjs'),
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    nextProcess.stderr?.on('data', (chunk) => { serverError = (serverError + chunk.toString('utf8')).slice(-4000); });
    for (let attempt = 0; ; attempt++) {
      try { await fetch(origin); break; } catch (error) {
        if (attempt >= 150 || nextProcess.exitCode !== null) throw new Error(`Presenton's web service could not start.\n${serverError || String(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  bridge = registerNimiElectronAppBridge({
    appId: 'io.github.nimiplatform.presenton',
    allowedRendererUrls,
    ipcMain,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    appCommandHandlers: {
      'presenton.backend.status': async () => backend.state,
      'presenton.web.status': async () => ({
        registered: Boolean(tunnelProxy),
        error: tunnelError,
        transferNote: tunnelProxy ? 'Connected via Nimi pc-app-tunnel.' : '',
      }),
      'presenton.backend.retry': async () => {
        if (bridge) {
          await bridge.prepareSession();
          await backend.start(bridge.services);
        }
        return backend.state;
      },
    },
    onSessionReady: (services) => {
      const generation = sessionGeneration;
      tunnelError = '';
      void (async () => {
        if (quitting || shutdownPromise || generation !== sessionGeneration) return;
        await backend.start(services);
        if (quitting || shutdownPromise || generation !== sessionGeneration || !bridge) return;
        await stopTunnel();
        if (quitting || shutdownPromise || generation !== sessionGeneration || !bridge) return;
        const forwarder = await createTunnelWorkspaceForwarder({
          getBackend: () => ({ ready: backend.state.ready, key: backend.key, origin }),
          routes: PRESENTON_TUNNEL_ROUTES,
        });
        if (quitting || shutdownPromise || generation !== sessionGeneration) {
          await forwarder.close().catch(() => undefined);
          return;
        }
        tunnelForwarder = forwarder;
        try {
          const proxy = await bridge.startLocalAppTunnel({
            baseUrl: forwarder.baseUrl,
            routes: PRESENTON_TUNNEL_ROUTES,
            locationPolicy: 'strip',
            onClosed: () => {
              if (tunnelProxy === proxy) tunnelProxy = undefined;
              if (tunnelForwarder === forwarder) {
                tunnelForwarder = undefined;
                void forwarder.close().catch(() => undefined);
              }
            },
          });
          if (quitting || shutdownPromise || generation !== sessionGeneration) {
            if (tunnelForwarder === forwarder) tunnelForwarder = undefined;
            await proxy.close().catch(() => undefined);
            await forwarder.close().catch(() => undefined);
            return;
          }
          tunnelProxy = proxy;
        } catch (error) {
          if (tunnelForwarder === forwarder) tunnelForwarder = undefined;
          await forwarder.close().catch(() => undefined);
          throw error;
        }
      })().catch((error: unknown) => {
        if (quitting || shutdownPromise || generation !== sessionGeneration) return;
        tunnelError = error instanceof Error ? error.message : String(error);
        process.stderr.write(`[presenton-tunnel] ${tunnelError}\n`);
      });
    },
    onSessionInvalidated: () => {
      sessionGeneration += 1;
      void stopTunnel();
      backend.stop();
      reconnecting = true;
      for (const window of BrowserWindow.getAllWindows()) window.destroy();
      if (!quitting && !shutdownPromise) void createWindow().finally(() => { reconnecting = false; });
    },
  });

  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [origin + '/*'] }, (details, callback) => {
    const ownWindow = BrowserWindow.getAllWindows().some((window) => window.webContents.id === details.webContentsId);
    const headers = { ...details.requestHeaders };
    delete headers['X-Presenton-Host'];
    delete headers['x-presenton-host'];
    if (ownWindow && backend.key) headers['X-Presenton-Host'] = backend.key;
    callback({ requestHeaders: headers });
  });
  await createWindow();
}).catch((error) => {
  quitting = true;
  sessionGeneration += 1;
  void stopTunnel();
  backend.stop();
  bridge?.unregister();
  nextProcess?.kill();
  dialog.showErrorBox('Presenton could not start', String(error instanceof Error ? error.message : error));
  app.exit(1);
});

app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(); });
app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  if (shutdownPromise) return;
  sessionGeneration += 1;
  bridge?.unregister();
  shutdownPromise = (async () => {
    await stopTunnel();
    await backend.stopAsync();
    const proc = nextProcess;
    nextProcess = undefined;
    await stopChildProcess(proc);
  })()
    .catch(() => undefined)
    .finally(() => {
      quitting = true;
      app.quit();
    });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !reconnecting) app.quit(); });
