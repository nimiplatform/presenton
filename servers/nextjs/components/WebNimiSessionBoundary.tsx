'use client';
import { Fragment, useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { waitForNimiShell, type NimiAppScope, type NimiShellElement } from '@nimiplatform/app-shell';
import { installTunnelPathBridge } from '@/lib/web-workspace';
import { WebWorkspaceContext, webLanguage } from '@/lib/web-workspace-context';
import { store } from '@/store/store';
import RemoteAccountHeader from './RemoteAccountHeader';

const REVOCATION_REASON_CODES = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

export default function WebNimiSessionBoundary({ children }: { children: ReactNode }) {
  const [shell, setShell] = useState<NimiShellElement | null>(null);
  const [scope, setScope] = useState<NimiAppScope | null>(null);
  const [ready, setReady] = useState(false);
  const [viewKey, setViewKey] = useState<string | null>(null);
  const closeBridge = useRef<(() => void) | undefined>(undefined);
  const language = webLanguage();
  const zh = language === 'zh';

  useEffect(() => {
    const controller = new AbortController();
    let mountedShell: NimiShellElement | null = null;
    let activeViewKey: string | null = null;
    let bridgeController: AbortController | null = null;

    const closeWorkspace = () => {
      bridgeController?.abort();
      bridgeController = null;
      closeBridge.current?.();
      closeBridge.current = undefined;
      activeViewKey = null;
      store.dispatch({ type: 'webWorkspace/closed' });
    };

    const ensureBridge = (nextViewKey: string) => {
      if (activeViewKey === nextViewKey && closeBridge.current) return;
      if (activeViewKey !== null || closeBridge.current) {
        closeWorkspace();
      }
      activeViewKey = nextViewKey;
      bridgeController = new AbortController();
      closeBridge.current = installTunnelPathBridge(bridgeController.signal, location.origin);
    };

    const handleRevoked = () => {
      setScope(null);
      setReady(false);
      setViewKey(null);
      closeWorkspace();
    };

    const sync = () => {
      if (!mountedShell) return;
      const snap = mountedShell.snapshot;
      const revoked = snap.pendingRevocation
        || REVOCATION_REASON_CODES.has(snap.issue?.reasonCode ?? '')
        || snap.identity.status !== 'signed-in';
      const nextViewKey = revoked ? null : (snap.webView?.viewKey ?? null);
      const nextScope = nextViewKey ? mountedShell.scope : null;
      const nextReady = Boolean(nextViewKey) && snap.runtime.status === 'connected' && Boolean(nextScope);
      if (nextViewKey) {
        ensureBridge(nextViewKey);
      } else if (activeViewKey !== null || closeBridge.current) {
        closeWorkspace();
      }
      setScope(nextScope);
      setReady(nextReady);
      setViewKey(nextViewKey);
    };

    void waitForNimiShell({ signal: controller.signal }).then((el) => {
      if (controller.signal.aborted) return;
      mountedShell = el;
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

  if (!shell) {
    return <p className="p-6" role="status">{zh ? '正在连接 Nimi…' : 'Connecting to Nimi…'}</p>;
  }

  return (
    <div className="presenton-web" style={{ '--presenton-shell-bar': '45px' } as CSSProperties}>
      <RemoteAccountHeader />
      <WebWorkspaceContext.Provider value={{ scope, ready, shell }}>
        {!ready && viewKey && (
          <p role="status" className="border-b bg-amber-50 px-4 py-2 text-sm text-amber-950">
            {zh
              ? '正在连接主电脑的 Presenton 工作区，连接恢复后可保存和生成。'
              : 'Connecting to your PC Presenton workspace. Saving and generation resume when your PC is ready.'}
          </p>
        )}
        {viewKey ? (
          <Fragment key={viewKey}>{children}</Fragment>
        ) : (
          <p className="p-6" role="status">
            {zh ? '正在连接主电脑的 Presenton 工作区…' : 'Connecting to your PC Presenton workspace…'}
          </p>
        )}
      </WebWorkspaceContext.Provider>
    </div>
  );
}
