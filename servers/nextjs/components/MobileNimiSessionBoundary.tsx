'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  createMobileNimiAppSession,
  ensureNimiShellMounted,
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellBootstrap,
  type NimiShellElement,
  type NimiShellEvents,
  type NimiShellRemoteAccessConfig,
} from '@nimiplatform/app-shell/mobile';
import {
  INITIAL_NIMI_SESSION_LIFECYCLE_STATE,
  reduceNimiSessionLifecycle,
  type NimiSessionLifecycleEvent,
  type NimiSessionLifecycleState,
} from '@/lib/nimi-session-lifecycle';
import { installTunnelPathBridge, readWorkspaceExport } from '@/lib/web-workspace';
import { WebWorkspaceContext } from '@/lib/web-workspace-context';
import { bindMobileWorkspace } from '@/lib/mobile-workspace-client';
import { MobileIdentityWorkspace } from '@/lib/mobile-identity-workspace';
import { saveAndroidExport } from '@/lib/android-export';
import { store } from '@/store/store';

interface ParsedMobileConfig {
  readonly bootstrap: NimiShellBootstrap & { appId: string; remoteAccess: NimiShellRemoteAccessConfig };
  readonly clientId: string;
  readonly realmEnvironmentId: string;
  readonly realmBaseUrl: string;
  readonly officialWebBaseUrl: string;
  readonly redirectUri: string;
}

let documentSession: ReturnType<typeof createMobileNimiAppSession> | undefined;

function readParsedMobileConfig(): ParsedMobileConfig {
  if (!process.env.NEXT_PUBLIC_NIMI_MOBILE_CONFIG) {
    throw new Error('Android is not configured on this editor service.');
  }
  return JSON.parse(process.env.NEXT_PUBLIC_NIMI_MOBILE_CONFIG) as ParsedMobileConfig;
}

function getSession({ bootstrap, ...access }: ParsedMobileConfig) {
  return documentSession ??= createMobileNimiAppSession({
    ...access,
    appId: bootstrap.appId,
    remoteAccess: bootstrap.remoteAccess,
  });
}

function ensureMobileBootstrap({ bootstrap }: ParsedMobileConfig): void {
  if (document.getElementById('nimi-shell-bootstrap')) return;
  const script = document.createElement('script');
  script.id = 'nimi-shell-bootstrap';
  script.type = 'application/json';
  script.textContent = JSON.stringify(bootstrap);
  (document.head ?? document.documentElement).appendChild(script);
}

// @nimi-authority: rule.nimi.platform.ui-design-system.android-app-session
export default function MobileNimiSessionBoundary({ children }: { children: ReactNode }) {
  const [shell, setShell] = useState<NimiShellElement | null>(null);
  const [scope, setScope] = useState<NimiAppScope | null>(null);
  const [ready, setReady] = useState(false);
  const [workspace, setWorkspace] = useState<MobileIdentityWorkspace | null>(null);
  const identitySignal = workspace?.signal;
  const [viewKey, setViewKey] = useState<string | null>(null);
  const [workspaceTarget, setWorkspaceTarget] = useState<string | null>(null);
  const [delivery, setDelivery] = useState('');
  const [, update] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const closeBridgeRef = useRef<(() => void) | undefined>(undefined);
  const lastScopeRef = useRef<NimiAppScope | null>(null);

  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    const controller = new AbortController();
    const config = readParsedMobileConfig();
    ensureMobileBootstrap(config);
    ensureNimiShellMounted(document);
    const session = getSession(config);

    let mountedShell: NimiShellElement | null = null;
    let activeViewKey: string | null = null;
    let activeWorkspace: MobileIdentityWorkspace | null = null;
    let bridgeController: AbortController | null = null;
    let lifecycle: NimiSessionLifecycleState = INITIAL_NIMI_SESSION_LIFECYCLE_STATE;

    const teardownBridge = () => {
      bridgeController?.abort();
      bridgeController = null;
      closeBridgeRef.current?.();
      closeBridgeRef.current = undefined;
    };

    const closeWorkspace = () => {
      teardownBridge();
      activeViewKey = null;
      activeWorkspace = null;
      setWorkspace(null);
      setWorkspaceTarget(null);
      lastScopeRef.current = null;
      setDelivery('');
      store.dispatch({ type: 'webWorkspace/closed' });
    };

    const ensureBridge = (nextViewKey: string, clearPrivateState: boolean) => {
      if (activeViewKey === nextViewKey && closeBridgeRef.current && !clearPrivateState) return;
      if (clearPrivateState) {
        closeWorkspace();
      } else {
        teardownBridge();
      }
      activeViewKey = nextViewKey;
      bridgeController = new AbortController();
      closeBridgeRef.current = installTunnelPathBridge(bridgeController.signal, location.origin);
    };

    const applyEvent = (event: NimiSessionLifecycleEvent) => {
      const transition = reduceNimiSessionLifecycle(lifecycle, event, 'mobile');
      lifecycle = transition.state;
      const { viewKey: nextViewKey, scope: nextScope, ready: nextReady } = transition.state;
      const snap = event.snapshot;

      if (!nextViewKey || snap.identity.status !== 'signed-in') {
        setScope(null);
        setReady(false);
        setViewKey(null);
        if (transition.clearPrivateState || activeViewKey !== null || closeBridgeRef.current || activeWorkspace) {
          closeWorkspace();
        }
        return;
      }

      ensureBridge(nextViewKey, transition.clearPrivateState);

      const id = snap.identity;
      if (activeWorkspace?.signal !== id.signal) {
        activeWorkspace = new MobileIdentityWorkspace(id.signal, () => update((n) => n + 1));
        setWorkspace(activeWorkspace);
      }
      if (nextReady) {
        setWorkspaceTarget(`${id.viewKey}:${snap.runtime.displayName ?? ''}`);
      }
      setScope(nextScope);
      setReady(nextReady);
      setViewKey(nextViewKey);
    };

    const onReady = (ev: NimiShellEvents['nimi:ready']) => {
      if (!mountedShell) return;
      applyEvent({
        type: 'ready',
        snapshot: ev.detail?.snapshot ?? mountedShell.snapshot,
        shellScope: mountedShell.scope,
      });
    };

    const onStateChange = (ev: NimiShellEvents['nimi:state-change']) => {
      if (!mountedShell) return;
      applyEvent({
        type: 'state-change',
        snapshot: ev.detail?.snapshot ?? mountedShell.snapshot,
        shellScope: mountedShell.scope,
      });
    };

    const onScopeChange = (ev: NimiShellEvents['nimi:scope-change']) => {
      if (!mountedShell) return;
      applyEvent({
        type: 'scope-change',
        snapshot: mountedShell.snapshot,
        shellScope: mountedShell.scope,
        detail: ev.detail,
      });
    };

    const onRevoked = (ev: NimiShellEvents['nimi:revoked']) => {
      if (!mountedShell) return;
      applyEvent({
        type: 'revoked',
        snapshot: mountedShell.snapshot,
        shellScope: mountedShell.scope,
        reasonCode: ev.detail?.reasonCode,
      });
    };

    void waitForNimiShell({ signal: controller.signal }).then((el) => {
      if (controller.signal.aborted) return;
      mountedShell = el;
      el.attachSession(session, { autoStart: true });
      setShell(el);
      el.addEventListener('nimi:ready', onReady);
      el.addEventListener('nimi:state-change', onStateChange);
      el.addEventListener('nimi:scope-change', onScopeChange);
      el.addEventListener('nimi:revoked', onRevoked);
      applyEvent({
        type: 'init',
        snapshot: el.snapshot,
        shellScope: el.scope,
      });
    }).catch(() => undefined);

    return () => {
      controller.abort();
      if (mountedShell) {
        mountedShell.removeEventListener('nimi:ready', onReady);
        mountedShell.removeEventListener('nimi:state-change', onStateChange);
        mountedShell.removeEventListener('nimi:scope-change', onScopeChange);
        mountedShell.removeEventListener('nimi:revoked', onRevoked);
      }
      closeWorkspace();
    };
  }, []);

  const choose = useCallback((accept: string, multiple: boolean) => {
    if (!inputRef.current) return;
    inputRef.current.accept = accept;
    inputRef.current.multiple = multiple;
    inputRef.current.click();
  }, []);

  const save = useCallback(async (path: string, name: string) => {
    if (!identitySignal || !shell) {
      throw new Error('The PC connection ended. Reopen the original presentation.');
    }
    const tunnel = shell.getTunnelTransport();
    const fetchImpl: typeof globalThis.fetch = tunnel
      ? (input, init) => tunnel.fetch(input, init)
      : globalThis.fetch.bind(globalThis);
    setDelivery(`Transferring ${name} from your PC…`);
    try {
      const response = await readWorkspaceExport(fetchImpl, path);
      await saveAndroidExport(response, name, identitySignal);
      if (!identitySignal.aborted) setDelivery(`Saved ${name}.`);
    } catch (cause) {
      if (!identitySignal.aborted) setDelivery(String(cause));
      throw cause;
    }
  }, [identitySignal, shell]);

  useEffect(() => {
    if (!scope || !workspace || !viewKey) return;
    const control = new AbortController();
    const signal = AbortSignal.any([scope.signal, control.signal]);
    workspace.bind(workspaceTarget || viewKey);

    if (lastScopeRef.current && lastScopeRef.current !== scope) {
      const currentRoute = pathname + (params.size ? '?' + params.toString() : '');
      if (workspace.route !== currentRoute && (pathname === '/outline' || params.get('stream') === 'true')) {
        router.replace(workspace.route);
      }
    }
    lastScopeRef.current = scope;

    const unbind = bindMobileWorkspace({
      workspace,
      signal,
      pickFiles: choose,
      saveExport: save,
      isOwnedPickerInput: (el) => el === inputRef.current,
    });
    return () => {
      control.abort();
      unbind();
    };
  }, [scope, workspace, viewKey, workspaceTarget, choose, save, pathname, params, router]);

  useEffect(() => {
    if (!workspace || !ready) return;
    workspace.setRoute(pathname + (params.size ? '?' + params.toString() : ''));
  }, [workspace, ready, pathname, params]);

  return (
    <div className="presenton-web flex min-h-dvh min-w-0 flex-col">
      <input
        ref={inputRef}
        type="file"
        hidden
        aria-label="Select presentation files"
        onChange={(event) => {
          workspace?.selected(Array.from(event.currentTarget.files || []));
          event.currentTarget.value = '';
        }}
      />
      {workspace && workspace.files.length > 0 && (
        <section className="space-y-2 border-b bg-white p-3 text-sm" aria-live="polite">
          <strong className="break-words">{workspace.files.map((file) => file.name).join(', ')}</strong>
          <p>{workspace.canDeliver() ? 'Confirm which files to add to this presentation.' : 'Your files are still selected. Reconnect and reopen the upload to use them.'}</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={!workspace.canDeliver()} className="min-h-11 rounded border px-3 disabled:opacity-50" onClick={() => workspace.deliver()}>Use selected files</button>
            <button className="min-h-11 rounded border px-3" onClick={() => workspace.discard()}>Discard selection</button>
          </div>
        </section>
      )}
      {delivery && <p role="status" className="break-words border-b p-3 text-sm">{delivery}</p>}
      <WebWorkspaceContext.Provider value={{ scope, ready, shell }}>
        {shell && viewKey && workspace ? (
          <div key={viewKey} className="min-h-0 w-full flex-1">
            {children}
          </div>
        ) : (
          <main className="min-h-0 w-full flex-1 bg-white" />
        )}
      </WebWorkspaceContext.Provider>
    </div>
  );
}
