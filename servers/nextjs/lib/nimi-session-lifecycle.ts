import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
} from '@nimiplatform/app-shell';

export const REVOCATION_REASON_CODES = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

export type NimiSessionCarrier = 'web' | 'mobile' | 'desktop';

export interface NimiScopeChangeDetail {
  readonly scope: NimiAppScope | null;
  readonly viewKey: string | null;
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason;
}

export interface NimiSessionLifecycleState {
  readonly viewKey: string | null;
  readonly scope: NimiAppScope | null;
  readonly ready: boolean;
  readonly revokedLatched: boolean;
  readonly suspendedInBackground: boolean;
}

export type NimiSessionLifecycleEvent =
  | {
      readonly type: 'init' | 'ready' | 'state-change';
      readonly snapshot: NimiAppSessionSnapshot;
      readonly shellScope: NimiAppScope | null;
    }
  | {
      readonly type: 'scope-change';
      readonly snapshot: NimiAppSessionSnapshot;
      readonly shellScope: NimiAppScope | null;
      readonly detail: NimiScopeChangeDetail;
    }
  | {
      readonly type: 'revoked';
      readonly snapshot: NimiAppSessionSnapshot;
      readonly shellScope: NimiAppScope | null;
      readonly reasonCode?: string;
    };

export interface NimiSessionLifecycleTransition {
  readonly state: NimiSessionLifecycleState;
  readonly clearPrivateState: boolean;
}

export const INITIAL_NIMI_SESSION_LIFECYCLE_STATE: NimiSessionLifecycleState = Object.freeze({
  viewKey: null,
  scope: null,
  ready: false,
  revokedLatched: false,
  suspendedInBackground: false,
});

/**
 * Unified stable viewKey resolver across Web (`web-*-*`), Mobile, and Desktop (`webView === null`).
 * Always resolves `ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null`
 * without comparing `scope.viewKey` (`connection-*`) against `webView.viewKey` or `identity.viewKey`.
 */
export function resolveStableViewKey(
  detailViewKey: string | null | undefined,
  snapshot: NimiAppSessionSnapshot | null | undefined,
  scope: NimiAppScope | null | undefined,
): string | null {
  return detailViewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null;
}

function isLiveScope(scope: NimiAppScope | null | undefined): scope is NimiAppScope {
  return Boolean(scope && !scope.signal.aborted);
}

export function reduceNimiSessionLifecycle(
  prev: NimiSessionLifecycleState,
  event: NimiSessionLifecycleEvent,
  carrier: NimiSessionCarrier,
): NimiSessionLifecycleTransition {
  const { snapshot, shellScope } = event;
  const scopeDetail = event.type === 'scope-change' ? event.detail : undefined;
  const issueReasonCode = snapshot.issue?.reasonCode ?? '';
  const hasRevocationIssue = REVOCATION_REASON_CODES.has(issueReasonCode);

  // 1. Check revocation / pendingRevocation FIRST (before explicit signed-out).
  const isRevokedNow =
    event.type === 'revoked' ||
    scopeDetail?.reason === 'revoked' ||
    Boolean(snapshot.pendingRevocation) ||
    hasRevocationIssue;
  if (isRevokedNow) {
    return {
      state: {
        viewKey: null,
        scope: null,
        ready: false,
        revokedLatched: true,
        suspendedInBackground: false,
      },
      clearPrivateState: true,
    };
  }

  // 2. Explicit signed-out (including nimi:state-change-only after manual-disconnect or revoked)
  // clears the revocation latch and private account state.
  const isExplicitSignedOut =
    scopeDetail?.reason === 'signed-out' ||
    (snapshot.runtime.status === 'disconnected' && snapshot.runtime.reason === 'signed-out');
  if (isExplicitSignedOut) {
    return {
      state: {
        viewKey: null,
        scope: null,
        ready: false,
        revokedLatched: false,
        suspendedInBackground: false,
      },
      clearPrivateState: true,
    };
  }

  // 3. Any other non-signed-in identity state retires active workspace without clearing a revocation latch.
  if (snapshot.identity.status !== 'signed-in') {
    return {
      state: {
        viewKey: null,
        scope: null,
        ready: false,
        revokedLatched: prev.revokedLatched,
        suspendedInBackground: false,
      },
      clearPrivateState: snapshot.identity.status === 'signed-out' || prev.viewKey !== null || prev.scope !== null,
    };
  }

  // 4. Connected live session (clears revocation latch and background suspension).
  const connectedScope =
    snapshot.runtime.status === 'connected'
      ? (scopeDetail?.scope ?? shellScope ?? snapshot.runtime.scope)
      : null;
  if (snapshot.runtime.status === 'connected' && isLiveScope(connectedScope)) {
    const nextViewKey = resolveStableViewKey(scopeDetail?.viewKey, snapshot, connectedScope);
    if (nextViewKey) {
      const switchedView =
        prev.viewKey !== null &&
        prev.viewKey !== nextViewKey &&
        !(carrier === 'mobile' && prev.suspendedInBackground);
      return {
        state: {
          viewKey: nextViewKey,
          scope: connectedScope,
          ready: true,
          revokedLatched: false,
          suspendedInBackground: false,
        },
        clearPrivateState: switchedView,
      };
    }
  }

  // 5. While revocation latch is active and not yet reconnected, stay retired.
  if (prev.revokedLatched) {
    return {
      state: {
        viewKey: null,
        scope: null,
        ready: false,
        revokedLatched: true,
        suspendedInBackground: false,
      },
      clearPrivateState: prev.viewKey !== null || prev.scope !== null,
    };
  }

  // 6. Manual disconnect or runtime unavailable immediately retires the workspace.
  const isManualDisconnect =
    scopeDetail?.reason === 'manual-disconnect' ||
    (snapshot.runtime.status === 'disconnected' && snapshot.runtime.reason === 'manual-disconnect');
  if (isManualDisconnect || snapshot.runtime.status === 'unavailable') {
    return {
      state: {
        viewKey: null,
        scope: null,
        ready: false,
        revokedLatched: false,
        suspendedInBackground: false,
      },
      clearPrivateState: true,
    };
  }

  // 7. Mobile carrier: immediately retire on any snapshot.issue; preserve background suspend on session-changed.
  if (carrier === 'mobile') {
    if (snapshot.issue !== null) {
      return {
        state: {
          viewKey: null,
          scope: null,
          ready: false,
          revokedLatched: false,
          suspendedInBackground: false,
        },
        clearPrivateState: true,
      };
    }

    const retainedWebViewKey = resolveStableViewKey(scopeDetail?.viewKey, snapshot, null);
    if (retainedWebViewKey) {
      return {
        state: {
          viewKey: retainedWebViewKey,
          scope: null,
          ready: false,
          revokedLatched: false,
          suspendedInBackground: prev.suspendedInBackground,
        },
        clearPrivateState: false,
      };
    }

    const isBackgroundSuspend =
      prev.viewKey !== null &&
      (scopeDetail?.reason === 'session-changed' ||
        prev.suspendedInBackground ||
        snapshot.runtime.status === 'disconnected' ||
        snapshot.runtime.status === 'connecting' ||
        snapshot.runtime.status === 'recovering');
    if (isBackgroundSuspend) {
      return {
        state: {
          viewKey: prev.viewKey,
          scope: null,
          ready: false,
          revokedLatched: false,
          suspendedInBackground: true,
        },
        clearPrivateState: false,
      };
    }

    return {
      state: {
        viewKey: null,
        scope: null,
        ready: false,
        revokedLatched: false,
        suspendedInBackground: false,
      },
      clearPrivateState: prev.viewKey !== null || prev.scope !== null,
    };
  }

  // 8. Web / Desktop non-connected states: retain only when a stable webView key is retained.
  const retainedViewKey = resolveStableViewKey(scopeDetail?.viewKey, snapshot, null);
  if (retainedViewKey) {
    return {
      state: {
        viewKey: retainedViewKey,
        scope: null,
        ready: false,
        revokedLatched: false,
        suspendedInBackground: false,
      },
      clearPrivateState: false,
    };
  }

  return {
    state: {
      viewKey: null,
      scope: null,
      ready: false,
      revokedLatched: false,
      suspendedInBackground: false,
    },
    clearPrivateState: prev.viewKey !== null || prev.scope !== null,
  };
}
