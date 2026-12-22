'use client';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellElement,
  type NimiShellEvents,
} from '@nimiplatform/app-shell';
import {
  INITIAL_NIMI_SESSION_LIFECYCLE_STATE,
  reduceNimiSessionLifecycle,
  type NimiSessionLifecycleEvent,
  type NimiSessionLifecycleState,
} from '@/lib/nimi-session-lifecycle';
import { installTunnelPathBridge } from '@/lib/web-workspace';
import { WebWorkspaceContext } from '@/lib/web-workspace-context';
import { store } from '@/store/store';

export default function WebNimiSessionBoundary({ children }: { children: ReactNode }) {
  const [shell, setShell] = useState<NimiShellElement | null>(null);
  const [scope, setScope] = useState<NimiAppScope | null>(null);
  const [ready, setReady] = useState(false);
  const [viewKey, setViewKey] = useState<string | null>(null);
  const closeBridge = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    let mountedShell: NimiShellElement | null = null;
    let activeViewKey: string | null = null;
    let bridgeController: AbortController | null = null;
    let lifecycle: NimiSessionLifecycleState = INITIAL_NIMI_SESSION_LIFECYCLE_STATE;

    const closeWorkspace = () => {
      bridgeController?.abort();
      bridgeController = null;
      closeBridge.current?.();
      closeBridge.current = undefined;
      activeViewKey = null;
      store.dispatch({ type: 'webWorkspace/closed' });
    };

    const ensureBridge = (nextViewKey: string, clearPrivateState: boolean) => {
      if (activeViewKey === nextViewKey && closeBridge.current && !clearPrivateState) return;
      if (clearPrivateState || activeViewKey !== null || closeBridge.current) {
        closeWorkspace();
      }
      activeViewKey = nextViewKey;
      bridgeController = new AbortController();
      closeBridge.current = installTunnelPathBridge(bridgeController.signal, location.origin);
    };

    const applyEvent = (event: NimiSessionLifecycleEvent) => {
      const transition = reduceNimiSessionLifecycle(lifecycle, event, 'web');
      lifecycle = transition.state;
      const { viewKey: nextViewKey, scope: nextScope, ready: nextReady } = transition.state;
      if (nextViewKey) {
        ensureBridge(nextViewKey, transition.clearPrivateState);
      } else if (transition.clearPrivateState || activeViewKey !== null || closeBridge.current) {
        closeWorkspace();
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

  if (!shell || !viewKey) {
    return <main className="presenton-web min-h-dvh bg-white" />;
  }

  return (
    <div className="presenton-web">
      <WebWorkspaceContext.Provider value={{ scope, ready, shell }}>
        <Fragment key={viewKey}>{children}</Fragment>
      </WebWorkspaceContext.Provider>
    </div>
  );
}
