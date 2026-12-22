import assert from "node:assert/strict";
import test from "node:test";
import { ExportCoordinator, isAbortError } from "../lib/export-dedup.ts";
import { submitPresentationExport } from "../lib/presentation-export-client.ts";

test("ExportCoordinator deduplicates concurrent and replayed exportId submissions", async () => {
  const coordinator = new ExportCoordinator();
  let runs = 0;
  let releaseExport;
  const gate = new Promise((resolve) => {
    releaseExport = resolve;
  });

  const key = {
    workspaceKey: "ws-1",
    userId: "user-1",
    presentationId: "deck-1",
    format: "pptx",
    title: "Quarterly-Plan",
    exportId: "export-abc",
  };

  const first = coordinator.run(key, async () => {
    runs += 1;
    await gate;
    return { outPath: "/tmp/Quarterly-Plan.pptx", downloadUrl: "/api/export-presentation/file?name=Quarterly-Plan.pptx" };
  });

  const second = coordinator.run(key, async () => {
    runs += 1;
    return { outPath: "/tmp/duplicate.pptx", downloadUrl: "/api/export-presentation/file?name=duplicate.pptx" };
  });

  releaseExport();
  const [r1, r2] = await Promise.all([first, second]);
  assert.equal(runs, 1);
  assert.deepEqual(r1, r2);

  // Replayed submission with the same exportId reuses the completed export when the file still exists.
  const replayed = await coordinator.run(
    key,
    async () => {
      runs += 1;
      return { outPath: "/tmp/replayed.pptx", downloadUrl: "/api/export-presentation/file?name=replayed.pptx" };
    },
    { verifyCompleted: async () => true }
  );
  assert.equal(runs, 1);
  assert.deepEqual(replayed, r1);

  // A new user export after further slide edits gets a fresh exportId and runs a fresh export.
  const freshAfterEdit = await coordinator.run(
    { ...key, exportId: "export-def" },
    async () => {
      runs += 1;
      return { outPath: "/tmp/Quarterly-Plan-v2.pptx", downloadUrl: "/api/export-presentation/file?name=Quarterly-Plan-v2.pptx" };
    }
  );
  assert.equal(runs, 2);
  assert.equal(freshAfterEdit.outPath, "/tmp/Quarterly-Plan-v2.pptx");
});

test("ExportCoordinator aborts orphaned export on disconnect and coalesces half-open reconnects", async () => {
  const coordinator = new ExportCoordinator();
  let runs = 0;
  let jobAborted = false;

  const caller1 = new AbortController();
  const key = {
    workspaceKey: "ws-1",
    userId: "user-1",
    presentationId: "deck-2",
    format: "pdf",
    title: "Roadmap",
    exportId: "export-1",
  };

  const pending1 = coordinator.run(
    key,
    (jobSignal) =>
      new Promise((_resolve, reject) => {
        runs += 1;
        jobSignal.addEventListener("abort", () => {
          jobAborted = true;
          const error = new Error("Aborted");
          error.name = "AbortError";
          reject(error);
        });
      }),
    { signal: caller1.signal }
  );

  caller1.abort();
  await assert.rejects(pending1, (err) => isAbortError(err));
  assert.equal(runs, 1);
  assert.equal(jobAborted, true);

  // Half-open disconnect: caller A is still attached when caller B reconnects for the same deck/format/title.
  let releaseHalfOpen;
  const halfOpenGate = new Promise((resolve) => {
    releaseHalfOpen = resolve;
  });
  let halfOpenAborted = false;
  const staleCaller = new AbortController();
  const reconnectCaller = new AbortController();

  const pA = coordinator.run(
    { ...key, exportId: "export-2a" },
    async (jobSignal) => {
      runs += 1;
      jobSignal.addEventListener("abort", () => {
        halfOpenAborted = true;
      });
      await halfOpenGate;
      return { outPath: "/tmp/Roadmap.pdf", downloadUrl: "/api/export-presentation/file?name=Roadmap.pdf" };
    },
    { signal: staleCaller.signal }
  );

  const pB = coordinator.run(
    { ...key, exportId: "export-2b" },
    async () => {
      runs += 1;
      return { outPath: "/tmp/should-not-run.pdf", downloadUrl: "" };
    },
    { signal: reconnectCaller.signal }
  );

  staleCaller.abort();
  await assert.rejects(pA, (err) => isAbortError(err));
  assert.equal(halfOpenAborted, false, "Active reconnect caller must keep the single export alive");

  releaseHalfOpen();
  const resultB = await pB;
  assert.equal(runs, 2, "Half-open reconnect must coalesce instead of spawning a second export");
  assert.equal(resultB.outPath, "/tmp/Roadmap.pdf");

  // Workspace key rotation isolates completed entries across sessions.
  await coordinator.run(
    { ...key, workspaceKey: "ws-2", exportId: "export-2b" },
    async () => {
      runs += 1;
      return { outPath: "/tmp/ws-2.pdf", downloadUrl: "/api/export-presentation/file?name=ws-2.pdf" };
    }
  );
  assert.equal(runs, 3);
});

test("submitPresentationExport flushes edits first and PC disconnect/reconnect never duplicates export over preload tunnel", async (t) => {
  const prevHtmlElement = globalThis.HTMLElement;
  if (typeof globalThis.HTMLElement === "undefined") {
    globalThis.HTMLElement = class {};
  }
  t.after(() => {
    if (prevHtmlElement === undefined) {
      delete globalThis.HTMLElement;
    } else {
      globalThis.HTMLElement = prevHtmlElement;
    }
  });
  const { installNimiShellPreload } = await import("@nimiplatform/app-shell/runtime");
  const order = [];
  const fakeWindow = {
    location: { href: "https://presenton.nimi.xyz/presentation?id=deck-9" },
    fetch: async () => new Response("unexpected native fetch", { status: 500 }),
  };

  const bridge = installNimiShellPreload(fakeWindow, {
    routes: [{ path: "/api/export-presentation", methods: ["POST"], kind: "http" }],
  });

  try {
    let pcExportSubmissions = 0;
    const scope1 = new AbortController();

    // Start while PC transport is temporarily disconnected (recovering): preload queues waiters
    // unless aborted by the session signal.
    const disconnectAttempt = submitPresentationExport({
      format: "pdf",
      presentationId: "deck-9",
      title: "Edited-Deck",
      exportId: "exp-disconnect",
      signal: scope1.signal,
      onBeforeExport: async () => {
        order.push("flush-before-disconnect");
      },
      fetchImpl: fakeWindow.fetch,
    });

    // Wait a tick for onBeforeExport to finish and enter preload acquireTransport().
    await Promise.resolve();
    await Promise.resolve();

    // PC disconnects: scope aborts BEFORE reconnect attaches a fresh transport.
    scope1.abort(new Error("PC disconnected"));
    await assert.rejects(disconnectAttempt, /PC disconnected|aborted/i);

    // PC reconnects with a fresh transport: the aborted export MUST NOT fire on reconnect!
    bridge.attachTransport({
      async fetch(_input, init) {
        pcExportSubmissions += 1;
        order.push("pc-export-post");
        const body = JSON.parse(String(init?.body ?? "{}"));
        assert.equal(body.id, "deck-9");
        assert.equal(body.format, "pptx");
        assert.equal(body.exportId, "exp-reconnected");
        return Response.json({
          success: true,
          path: "/api/export-presentation/file?name=Edited-Deck.pptx",
        });
      },
    });

    await Promise.resolve();
    assert.equal(pcExportSubmissions, 0, "Reconnect must not replay an export aborted on disconnect");

    // Explicit user export after reconnect flushes edits first and submits exactly once.
    const scope2 = new AbortController();
    const downloadUrl = await submitPresentationExport({
      format: "pptx",
      presentationId: "deck-9",
      title: "Edited-Deck",
      exportId: "exp-reconnected",
      signal: scope2.signal,
      onBeforeExport: async () => {
        order.push("flush-after-reconnect");
      },
      fetchImpl: fakeWindow.fetch,
    });

    assert.equal(downloadUrl, "/api/export-presentation/file?name=Edited-Deck.pptx");
    assert.equal(pcExportSubmissions, 1);
    assert.deepEqual(order, [
      "flush-before-disconnect",
      "flush-after-reconnect",
      "pc-export-post",
    ]);
  } finally {
    bridge.uninstall();
  }
});
