import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
} from '@nimiplatform/app-shell';

export type NimiSessionCarrier = 'web' | 'mobile' | 'desktop';

export interface NimiScopeChangeDetail {
  readonly scope: NimiAppScope | null;
  readonly viewKey: string | null;
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason;
}

export interface NimiSessionLifecycleState {
  readonly viewKey: string | null;
  readonly identitySignal: AbortSignal | null;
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
  identitySignal: null,
  scope: null,
  ready: false,
  revokedLatched: false,
  suspendedInBackground: false,
});

export function reduceNimiSessionLifecycle(
  prev: NimiSessionLifecycleState,
  event: NimiSessionLifecycleEvent,
  carrier: NimiSessionCarrier,
): NimiSessionLifecycleTransition {
  const { snapshot } = event;
  const { identity, runtime, view } = snapshot;
  const revoked = snapshot.revoked || event.type === 'revoked';
  const hadView = prev.viewKey !== null;
  if (revoked || identity.status !== 'signed-in' || identity.signal.aborted) {
    return {
      state: { ...INITIAL_NIMI_SESSION_LIFECYCLE_STATE, revokedLatched: revoked },
      clearPrivateState: revoked || hadView || identity.status === 'signed-out',
    };
  }

  const sameIdentity = prev.identitySignal === identity.signal;
  if (view?.scope && !view.scope.signal.aborted) {
    const resumed = carrier === 'mobile' && sameIdentity && prev.suspendedInBackground;
    return {
      state: {
        ...INITIAL_NIMI_SESSION_LIFECYCLE_STATE,
        viewKey: view.viewKey,
        identitySignal: identity.signal,
        scope: view.scope,
        ready: true,
      },
      clearPrivateState: hadView && (!sameIdentity || (prev.viewKey !== view.viewKey && !resumed)),
    };
  }

  // Android parks only the current owner's draft while the app is in the background.
  const suspended = carrier === 'mobile' && sameIdentity && hadView && !snapshot.issue && (
    (runtime.status === 'disconnected' && !runtime.reason) ||
    runtime.status === 'connecting' || runtime.status === 'recovering'
  );
  if (suspended || (carrier === 'web' && view && sameIdentity && prev.viewKey === view.viewKey)) {
    return {
      state: { ...prev, scope: null, ready: false, suspendedInBackground: suspended },
      clearPrivateState: false,
    };
  }

  return { state: INITIAL_NIMI_SESSION_LIFECYCLE_STATE, clearPrivateState: hadView };
}
