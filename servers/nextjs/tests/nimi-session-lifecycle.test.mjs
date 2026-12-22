import assert from "node:assert/strict";
import test from "node:test";
import {
  INITIAL_NIMI_SESSION_LIFECYCLE_STATE,
  reduceNimiSessionLifecycle,
} from "../lib/nimi-session-lifecycle.ts";

function makeScope(viewKey) {
  const controller = new AbortController();
  return {
    scope: {
      client: {},
      features: { modelSettings: true },
      signal: controller.signal,
      viewKey,
    },
    abort: () => controller.abort(),
  };
}

function makeSignedInIdentity(viewKey = "identity-1") {
  const controller = new AbortController();
  return {
    status: "signed-in",
    user: { displayName: "Tester", accountId: "acct-1" },
    viewKey,
    signal: controller.signal,
  };
}

test("initial admission requires a live view and keeps identity, connection and view keys separate", () => {
  const { scope } = makeScope("connection-a");
  const identity = makeSignedInIdentity();
  const initial = { identity, runtime: { status: "connecting" }, revoked: false, view: null };
  const start = reduceNimiSessionLifecycle(INITIAL_NIMI_SESSION_LIFECYCLE_STATE, {
    type: "init", snapshot: initial, shellScope: null,
  }, "web");
  assert.equal(start.state.revokedLatched, false);
  assert.equal(start.state.ready, false);
  const live = reduceNimiSessionLifecycle(start.state, {
    type: "state-change",
    snapshot: { ...initial, runtime: { status: "connected", scope }, view: { viewKey: "web-a", scope } },
    shellScope: scope,
  }, "web");
  assert.equal(live.state.viewKey, "web-a");
  assert.equal(live.state.ready, true);
  const other = reduceNimiSessionLifecycle(live.state, {
    type: "state-change", snapshot: { ...initial, identity: makeSignedInIdentity("identity-b"), runtime: { status: "disconnected" } },
    shellScope: null,
  }, "mobile");
  assert.equal(other.state.viewKey, null);
  assert.equal(other.clearPrivateState, true);
});

test("Desktop (webView === null) stays consistent across nimi:scope-change and same-tick nimi:state-change", () => {
  const { scope } = makeScope("connection-1");
  const snapshot = {
    identity: makeSignedInIdentity("identity-1"),
    runtime: { status: "connected", scope },
    busy: "none",
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: { viewKey: scope.viewKey, scope: scope },
    webView: null,
  };

  const t1 = reduceNimiSessionLifecycle(
    INITIAL_NIMI_SESSION_LIFECYCLE_STATE,
    {
      type: "scope-change",
      snapshot,
      shellScope: scope,
      detail: { scope, viewKey: "connection-1", retained: false, reason: "connected" },
    },
    "desktop",
  );
  assert.equal(t1.state.viewKey, "connection-1");
  assert.equal(t1.state.ready, true);
  assert.equal(t1.clearPrivateState, false);

  const t2 = reduceNimiSessionLifecycle(
    t1.state,
    { type: "state-change", snapshot, shellScope: scope },
    "desktop",
  );
  assert.equal(t2.state.viewKey, "connection-1");
  assert.equal(t2.state.ready, true);
  assert.equal(t2.clearPrivateState, false);
});

test("Web retains workspace across transient-disconnect and handles state-change-only explicit signed-out after manual-disconnect or revoked", () => {
  const id = makeSignedInIdentity("identity-1");
  const s1 = makeScope("connection-1");
  const connectedSnap = {
    identity: id,
    runtime: { status: "connected", scope: s1.scope },
    busy: "none",
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: { viewKey: "web-1-1", scope: s1.scope },
    webView: { viewKey: "web-1-1", scope: s1.scope },
  };

  // Connected
  let cur = reduceNimiSessionLifecycle(
    INITIAL_NIMI_SESSION_LIFECYCLE_STATE,
    {
      type: "scope-change",
      snapshot: connectedSnap,
      shellScope: s1.scope,
      detail: { scope: s1.scope, viewKey: "web-1-1", retained: false, reason: "connected" },
    },
    "web",
  );
  assert.equal(cur.state.viewKey, "web-1-1");
  assert.equal(cur.state.ready, true);

  // Transient disconnect (retained: true) keeps workspace mounted & edits intact
  s1.abort();
  const transientSnap = {
    identity: id,
    runtime: { status: "recovering" },
    busy: "none",
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: { viewKey: "web-1-1", scope: null },
    webView: { viewKey: "web-1-1", scope: null },
  };
  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "scope-change",
      snapshot: transientSnap,
      shellScope: null,
      detail: { scope: null, viewKey: "web-1-1", retained: true, reason: "transient-disconnect" },
    },
    "web",
  );
  assert.equal(cur.state.viewKey, "web-1-1");
  assert.equal(cur.state.ready, false);
  assert.equal(cur.clearPrivateState, false);

  // Manual disconnect retires immediately
  const manualDisconnectSnap = {
    identity: id,
    runtime: { status: "disconnected", reason: "manual-disconnect" },
    busy: "none",
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: null,
    webView: null,
  };
  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "scope-change",
      snapshot: manualDisconnectSnap,
      shellScope: null,
      detail: { scope: null, viewKey: null, retained: false, reason: "manual-disconnect" },
    },
    "web",
  );
  assert.equal(cur.state.viewKey, null);
  assert.equal(cur.clearPrivateState, true);

  // nimi:state-change-only explicit signed-out after manual-disconnect clears private state
  const explicitSignOutSnap = {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    busy: "none",
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: null,
    webView: null,
  };
  cur = reduceNimiSessionLifecycle(
    cur.state,
    { type: "state-change", snapshot: explicitSignOutSnap, shellScope: null },
    "web",
  );
  assert.equal(cur.state.viewKey, null);
  assert.equal(cur.state.revokedLatched, false);
  assert.equal(cur.clearPrivateState, true);

  // Revocation latches even before explicit sign-out
  const pausedSnap = {
    identity: id,
    runtime: { status: "unavailable" },
    busy: "none",
    issue: { area: "runtime", message: "Paused", reasonCode: "RUNTIME_CLIENT_SOURCE_PAUSED" },
    pendingRevocation: false,
    revoked: true,
    view: null,
    webView: null,
  };
  cur = reduceNimiSessionLifecycle(
    cur.state,
    { type: "revoked", snapshot: pausedSnap, shellScope: null, reasonCode: "RUNTIME_CLIENT_SOURCE_PAUSED" },
    "web",
  );
  assert.equal(cur.state.revokedLatched, true);
  assert.equal(cur.clearPrivateState, true);

  // pendingRevocation MUST be checked BEFORE explicit signed-out!
  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "state-change",
      snapshot: { ...explicitSignOutSnap, pendingRevocation: true, revoked: true },
      shellScope: null,
    },
    "web",
  );
  assert.equal(cur.state.revokedLatched, true);
  assert.equal(cur.clearPrivateState, true);

  // Revocation remains active even after the issue is cleared.
  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "state-change",
      snapshot: {
        ...explicitSignOutSnap,
        revoked: true,
      },
      shellScope: null,
    },
    "web",
  );
  assert.equal(cur.state.revokedLatched, true);
  assert.equal(cur.clearPrivateState, true);

  // Clean nimi:state-change-only explicit signed-out clears revocation latch & private state
  cur = reduceNimiSessionLifecycle(
    cur.state,
    { type: "state-change", snapshot: explicitSignOutSnap, shellScope: null },
    "web",
  );
  assert.equal(cur.state.revokedLatched, false);
  assert.equal(cur.state.viewKey, null);
  assert.equal(cur.clearPrivateState, true);

  // Unexpected sign-out (no runtime.reason === 'signed-out') preserves revocation latch across same-tick state-change
  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "revoked",
      snapshot: {
        identity: { status: "signed-out" },
        runtime: { status: "disconnected" },
        busy: "none",
        issue: null,
        pendingRevocation: false,
        revoked: true,
        view: null,
        webView: null,
      },
      shellScope: null,
    },
    "web",
  );
  assert.equal(cur.state.revokedLatched, true);
  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "state-change",
      snapshot: {
        identity: { status: "signed-out" },
        runtime: { status: "disconnected" },
        busy: "none",
        issue: null,
        pendingRevocation: false,
        revoked: true,
        view: null,
        webView: null,
      },
      shellScope: null,
    },
    "web",
  );
  assert.equal(cur.state.revokedLatched, true);
  assert.equal(cur.clearPrivateState, true);
});

test("Mobile preserves session-changed background suspend while immediately retiring on manual-disconnect, signed-out, and snapshot.issue", () => {
  const id = makeSignedInIdentity("identity-1");
  const s1 = makeScope("connection-1");
  const connectedSnap = {
    identity: id,
    runtime: { status: "connected", scope: s1.scope, displayName: "Office PC" },
    busy: "none",
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: { viewKey: s1.scope.viewKey, scope: s1.scope },
    webView: null,
  };

  // Connect + same-tick state-change stay consistent on connection-1
  let cur = reduceNimiSessionLifecycle(
    INITIAL_NIMI_SESSION_LIFECYCLE_STATE,
    {
      type: "scope-change",
      snapshot: connectedSnap,
      shellScope: s1.scope,
      detail: { scope: s1.scope, viewKey: "connection-1", retained: false, reason: "connected" },
    },
    "mobile",
  );
  assert.equal(cur.state.viewKey, "connection-1");
  assert.equal(cur.state.ready, true);
  cur = reduceNimiSessionLifecycle(
    cur.state,
    { type: "state-change", snapshot: connectedSnap, shellScope: s1.scope },
    "mobile",
  );
  assert.equal(cur.state.viewKey, "connection-1");
  assert.equal(cur.clearPrivateState, false);

  // Android background suspend -> session-changed with no reason and no issue preserves workspace
  s1.abort();
  const suspendedSnap = {
    identity: id,
    runtime: { status: "disconnected", displayName: "Office PC" },
    busy: "none",
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: null,
    webView: null,
  };
  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "scope-change",
      snapshot: suspendedSnap,
      shellScope: null,
      detail: { scope: null, viewKey: null, retained: false, reason: "session-changed" },
    },
    "mobile",
  );
  assert.equal(cur.state.viewKey, "connection-1");
  assert.equal(cur.state.ready, false);
  assert.equal(cur.state.suspendedInBackground, true);
  assert.equal(cur.clearPrivateState, false);

  // Same-tick state-change and foreground connecting keep suspended workspace intact
  cur = reduceNimiSessionLifecycle(
    cur.state,
    { type: "state-change", snapshot: suspendedSnap, shellScope: null },
    "mobile",
  );
  assert.equal(cur.state.viewKey, "connection-1");
  assert.equal(cur.clearPrivateState, false);

  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "state-change",
      snapshot: { ...suspendedSnap, runtime: { status: "connecting", stage: "connecting", displayName: "Office PC" } },
      shellScope: null,
    },
    "mobile",
  );
  assert.equal(cur.state.viewKey, "connection-1");
  assert.equal(cur.clearPrivateState, false);

  // Foreground resume succeeds -> switches cleanly to connection-2 without wiping private MobileIdentityWorkspace
  const s2 = makeScope("connection-2");
  const resumedSnap = {
    identity: id,
    runtime: { status: "connected", scope: s2.scope, displayName: "Office PC" },
    busy: "none",
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: { viewKey: s2.scope.viewKey, scope: s2.scope },
    webView: null,
  };
  cur = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "scope-change",
      snapshot: resumedSnap,
      shellScope: s2.scope,
      detail: { scope: s2.scope, viewKey: "connection-2", retained: false, reason: "connected" },
    },
    "mobile",
  );
  assert.equal(cur.state.viewKey, "connection-2");
  assert.equal(cur.state.ready, true);
  assert.equal(cur.state.suspendedInBackground, false);
  assert.equal(cur.clearPrivateState, false);

  // Immediate retirement on snapshot.issue (even non-revocation runtime error)
  const issueSnap = {
    identity: id,
    runtime: { status: "disconnected", displayName: "Office PC" },
    busy: "none",
    issue: { area: "runtime", message: "PC offline", reasonCode: "DIRECT_CONNECTION_UNAVAILABLE" },
    pendingRevocation: false,
    revoked: false,
    view: null,
    webView: null,
  };
  const retiredOnIssue = reduceNimiSessionLifecycle(
    cur.state,
    { type: "state-change", snapshot: issueSnap, shellScope: null },
    "mobile",
  );
  assert.equal(retiredOnIssue.state.viewKey, null);
  assert.equal(retiredOnIssue.state.suspendedInBackground, false);
  assert.equal(retiredOnIssue.clearPrivateState, true);

  // Immediate retirement on manual-disconnect
  const retiredOnManual = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "scope-change",
      snapshot: {
        identity: id,
        runtime: { status: "disconnected", reason: "manual-disconnect", displayName: "Office PC" },
        busy: "none",
        issue: null,
        pendingRevocation: false,
        revoked: false,
        view: null,
        webView: null,
      },
      shellScope: null,
      detail: { scope: null, viewKey: null, retained: false, reason: "manual-disconnect" },
    },
    "mobile",
  );
  assert.equal(retiredOnManual.state.viewKey, null);
  assert.equal(retiredOnManual.clearPrivateState, true);

  // Immediate retirement on signed-out
  const retiredOnSignOut = reduceNimiSessionLifecycle(
    cur.state,
    {
      type: "state-change",
      snapshot: {
        identity: { status: "signed-out" },
        runtime: { status: "disconnected", reason: "signed-out" },
        busy: "none",
        issue: null,
        pendingRevocation: false,
        revoked: false,
        view: null,
        webView: null,
      },
      shellScope: null,
    },
    "mobile",
  );
  assert.equal(retiredOnSignOut.state.viewKey, null);
  assert.equal(retiredOnSignOut.clearPrivateState, true);
});
