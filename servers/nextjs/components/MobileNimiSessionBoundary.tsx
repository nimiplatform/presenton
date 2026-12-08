'use client';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  createMobileNimiAppSession,
  ensureNimiShellMounted,
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellBootstrap,
  type NimiShellElement,
  type NimiShellRemoteAccessConfig,
} from '@nimiplatform/app-shell/mobile';
import { installTunnelPathBridge, readWorkspaceExport } from '@/lib/web-workspace';
import { WebWorkspaceContext } from '@/lib/web-workspace-context';
import { bindMobileWorkspace } from '@/lib/mobile-workspace-client';
import { MobileIdentityWorkspace } from '@/lib/mobile-identity-workspace';
import { saveAndroidExport } from '@/lib/android-export';
import { store } from '@/store/store';
import RemoteAccountHeader from './RemoteAccountHeader';

interface ParsedMobileConfig {
  readonly appId: string;
  readonly clientId: string;
  readonly realmEnvironmentId: string;
  readonly realmBaseUrl: string;
  readonly officialWebBaseUrl: string;
  readonly redirectUri: string;
  readonly enableTunnel?: boolean;
  readonly remoteAccess?: NimiShellRemoteAccessConfig;
}

const DEFAULT_MOBILE_AI_SLOTS: NonNullable<NimiShellBootstrap['aiSlots']> = [
  {
    slotId: 'main',
    capabilityContract: 'text.generate',
    label: 'Writing & Editing',
    description: 'Generate presentation outlines, slide drafts, and iterative slide edits.',
    required: true,
  },
  {
    slotId: 'image',
    capabilityContract: 'image.generate',
    label: 'Generated Images',
    description: 'Optional model for generating slide illustrations and artwork.',
    required: false,
  },
  {
    slotId: 'embed',
    capabilityContract: 'text.embed',
    label: 'Icon & Document Search',
    description: 'Embedding model for searching slide icons and uploaded document notes.',
    required: false,
  },
];

let documentSession: ReturnType<typeof createMobileNimiAppSession> | undefined;

function readParsedMobileConfig(): ParsedMobileConfig {
  if (!process.env.NEXT_PUBLIC_NIMI_MOBILE_CONFIG) {
    throw new Error('Android is not configured on this editor service.');
  }
  return JSON.parse(process.env.NEXT_PUBLIC_NIMI_MOBILE_CONFIG) as ParsedMobileConfig;
}

function getSession(config: ParsedMobileConfig) {
  return documentSession ??= createMobileNimiAppSession({
    appId: config.appId,
    clientId: config.clientId,
    realmEnvironmentId: config.realmEnvironmentId,
    realmBaseUrl: config.realmBaseUrl,
    officialWebBaseUrl: config.officialWebBaseUrl,
    redirectUri: config.redirectUri,
    enableTunnel: true,
    remoteAccess: config.remoteAccess ?? { mode: 'pc-app-tunnel', routes: [] },
  });
}

function ensureMobileBootstrap(config: ParsedMobileConfig): void {
  if (typeof document === 'undefined' || document.getElementById('nimi-shell-bootstrap')) return;
  const bootstrap: NimiShellBootstrap = {
    appId: config.appId,
    displayName: 'Presenton',
    surfaceTone: 'light',
    accessMode: 'auth-required',
    carrier: 'mobile',
    aiSlots: DEFAULT_MOBILE_AI_SLOTS,
    remoteAccess: config.remoteAccess ?? { mode: 'pc-app-tunnel', routes: [] },
  };
  const script = document.createElement('script');
  script.id = 'nimi-shell-bootstrap';
  script.type = 'application/json';
  script.textContent = JSON.stringify(bootstrap);
  (document.head ?? document.documentElement).appendChild(script);
}

const REVOCATION_REASON_CODES = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

// @nimi-authority: rule.nimi.platform.ui-design-system.android-app-session
export default function MobileNimiSessionBoundary({ children }: { children: ReactNode }) {
  const [shell, setShell] = useState<NimiShellElement | null>(null);
  const [scope, setScope] = useState<NimiAppScope | null>(null);
  const [ready, setReady] = useState(false);
  const [identitySignal, setIdentitySignal] = useState<AbortSignal | null>(null);
  const [viewKey, setViewKey] = useState<string | null>(null);
  const [delivery, setDelivery] = useState('');
  const [, update] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const workspaceRef = useRef<MobileIdentityWorkspace | null>(null);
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
    let bridgeController: AbortController | null = null;

    const closeWorkspace = () => {
      bridgeController?.abort();
      bridgeController = null;
      closeBridgeRef.current?.();
      closeBridgeRef.current = undefined;
      activeViewKey = null;
      workspaceRef.current = null;
      lastScopeRef.current = null;
      setDelivery('');
      store.dispatch({ type: 'webWorkspace/closed' });
    };

    const ensureBridge = (nextViewKey: string) => {
      if (activeViewKey === nextViewKey && closeBridgeRef.current) return;
      if (activeViewKey !== null || closeBridgeRef.current) {
        closeWorkspace();
      }
      activeViewKey = nextViewKey;
      bridgeController = new AbortController();
      closeBridgeRef.current = installTunnelPathBridge(bridgeController.signal, location.origin);
    };

    const handleRevoked = () => {
      setScope(null);
      setReady(false);
      setIdentitySignal(null);
      setViewKey(null);
      closeWorkspace();
    };

    const sync = () => {
      if (!mountedShell) return;
      const snap = mountedShell.snapshot;
      const revoked = snap.pendingRevocation
        || REVOCATION_REASON_CODES.has(snap.issue?.reasonCode ?? '')
        || snap.identity.status !== 'signed-in'
        || snap.runtime.status === 'unavailable';
      if (revoked) {
        setScope(null);
        setReady(false);
        setIdentitySignal(null);
        setViewKey(null);
        if (activeViewKey !== null || closeBridgeRef.current || workspaceRef.current) {
          closeWorkspace();
        }
        return;
      }

      const id = snap.identity;
      const nextScope = snap.runtime.status === 'connected' ? (mountedShell.scope ?? snap.runtime.scope) : null;
      const nextReady = snap.runtime.status === 'connected' && Boolean(nextScope);
      const nextViewKey = nextReady
        ? id.viewKey
        : (activeViewKey === id.viewKey ? activeViewKey : null);

      if (nextViewKey) {
        ensureBridge(nextViewKey);
      } else if (activeViewKey !== null || closeBridgeRef.current) {
        closeWorkspace();
      }

      setIdentitySignal(id.signal);
      setScope(nextScope);
      setReady(nextReady);
      setViewKey(nextViewKey);
    };

    void waitForNimiShell({ signal: controller.signal }).then((el) => {
      if (controller.signal.aborted) return;
      mountedShell = el;
      el.attachSession(session, { autoStart: true });
      setShell(el);
      el.addEventListener('nimi:ready', sync);
      el.addEventListener('nimi:state-change', sync);
      el.addEventListener('nimi:scope-change', sync);
      el.addEventListener('nimi:revoked', handleRevoked);
      sync();
    }).catch(() => undefined);

    return () => {
      controller.abort();
      if (mountedShell) {
        mountedShell.removeEventListener('nimi:ready', sync);
        mountedShell.removeEventListener('nimi:state-change', sync);
        mountedShell.removeEventListener('nimi:scope-change', sync);
        mountedShell.removeEventListener('nimi:revoked', handleRevoked);
      }
      closeWorkspace();
    };
  }, []);

  if (!identitySignal) {
    workspaceRef.current = null;
  } else if (!workspaceRef.current || workspaceRef.current.signal !== identitySignal) {
    workspaceRef.current = new MobileIdentityWorkspace(identitySignal, () => update((n) => n + 1));
  }
  const workspace = workspaceRef.current;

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
    workspace.bind(viewKey);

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
  }, [scope, workspace, viewKey, choose, save, pathname, params, router]);

  useEffect(() => {
    if (!workspace || !ready) return;
    workspace.setRoute(pathname + (params.size ? '?' + params.toString() : ''));
  }, [workspace, ready, pathname, params]);

  return (
    <div className="presenton-web flex min-h-dvh min-w-0 flex-col" style={{ '--presenton-shell-bar': '45px' } as CSSProperties}>
      <RemoteAccountHeader />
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
          <p>{workspace.canDeliver() ? 'Use these files for the upload action you opened. Your presentation will keep its normal upload limits.' : 'Your files are retained. Reconnect, then reopen the upload action to use them. Unfinished work was not replayed.'}</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={!workspace.canDeliver()} className="min-h-11 rounded border px-3 disabled:opacity-50" onClick={() => workspace.deliver()}>Use selected files</button>
            <button className="min-h-11 rounded border px-3" onClick={() => workspace.discard()}>Discard selection</button>
          </div>
        </section>
      )}
      {delivery && <p role="status" className="break-words border-b p-3 text-sm">{delivery}</p>}
      <WebWorkspaceContext.Provider value={{ scope, ready, shell }}>
        {!ready && viewKey && (
          <p role="status" className="border-b bg-amber-50 px-4 py-2 text-sm text-amber-950">
            Reconnecting to your PC Presenton workspace. Saving and generation resume when your PC is ready.
          </p>
        )}
        {shell && viewKey && workspace ? (
          <div key={viewKey} className="min-h-0 w-full flex-1">
            {children}
          </div>
        ) : (
          <p className="p-6" role="status">Connecting to your PC presentations…</p>
        )}
      </WebWorkspaceContext.Provider>
    </div>
  );
}
