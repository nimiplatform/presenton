import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

let autosave;
let temporaryDirectory;

test.before(async () => {
  temporaryDirectory = await mkdtemp(path.join(tmpdir(), "presenton-autosave-"));
  const outputFile = path.join(temporaryDirectory, "bundle.mjs");
  await build({
    entryPoints: [path.resolve("app/(presentation-generator)/presentation/utils/autoSaveDiff.ts")],
    outfile: outputFile,
    bundle: true,
    platform: "node",
    format: "esm",
    logLevel: "silent",
  });
  autosave = await import(pathToFileURL(outputFile).href);
});

test.after(async () => {
  await rm(temporaryDirectory, { recursive: true, force: true });
});

const presentation = {
  id: "presentation-id",
  title: "Original",
  n_slides: 1,
  theme: { primary: "#123456" },
  slides: [{ id: "slide-id", index: 0, content: { title: "Original" } }],
};

test("whole-deck updates exclude the template theme", () => {
  const payload = autosave.createPresentationUpdatePayload(presentation);
  assert.deepEqual(payload, {
    id: presentation.id,
    title: presentation.title,
    n_slides: presentation.n_slides,
    slides: presentation.slides,
  });
  assert.equal(Object.hasOwn(payload, "theme"), false);
});

test("template-theme hydration does not trigger a presentation update", () => {
  const snapshot = autosave.createAutoSaveSnapshot(presentation);
  const changes = autosave.getAutoSaveChanges(snapshot, {
    ...presentation,
    theme: { primary: "#abcdef" },
  });
  assert.equal(changes.metadataChanged, false);
  assert.equal(changes.structuralChange, false);
  assert.deepEqual(changes.changedSlides, []);
});

test("title, content and slide-order changes still trigger their save paths", () => {
  const snapshot = autosave.createAutoSaveSnapshot(presentation);
  assert.equal(autosave.getAutoSaveChanges(snapshot, { ...presentation, title: "Renamed" }).metadataChanged, true);
  const editedSlide = { ...presentation.slides[0], content: { title: "Edited" } };
  assert.deepEqual(autosave.getAutoSaveChanges(snapshot, { ...presentation, slides: [editedSlide] }).changedSlides, [editedSlide]);
  assert.equal(autosave.getAutoSaveChanges(snapshot, { ...presentation, slides: [...presentation.slides, { id: "new-slide", index: 1 }] }).structuralChange, true);
});

test("reconnection retains the last confirmed baseline and skips already saved title and slides", () => {
  const before = autosave.createAutoSaveSnapshot(presentation);
  const draft = { ...presentation, title: "Offline", slides: [{ ...presentation.slides[0], content: { title: "Edited" } }] };
  for (const [remote, title, slides] of [
    [presentation, true, draft.slides],
    [{ ...presentation, title: draft.title }, false, draft.slides],
    [draft, false, []],
  ]) {
    const confirmed = autosave.reconcileAutoSave(before, draft, remote);
    const changes = autosave.getAutoSaveChanges(confirmed, draft);
    assert.equal(changes.metadataChanged, title);
    assert.deepEqual(changes.changedSlides, slides);
  }
  assert.deepEqual(before, autosave.createAutoSaveSnapshot(presentation));
});

test("a different deck, title or page on the PC prevents overwriting it on reconnect", () => {
  const before = autosave.createAutoSaveSnapshot(presentation);
  for (const difference of [{ id: "another" }, { title: "PC" }, { slides: [] }, { slides: [{ ...presentation.slides[0], content: {} }] }]) {
    assert.equal(autosave.reconcileAutoSave(before, { ...presentation, title: "Offline" }, { ...presentation, ...difference }), null);
  }
});

test("assistant pauses preserve offline edits and conflicts until a real write or refresh", async (t) => {
  // Run the production hook and Redux reducer with the editor's React renderer.
  const { register } = await import("tsx/esm/api");
  const unregister = register({ tsconfig: path.resolve("tsconfig.json") });
  t.after(unregister);
  const { createElement: h, act } = await import("react");
  const { Provider } = await import("react-redux");
  const { KonvaRenderer } = await import("react-konva/lib/ReactKonvaCore.js");
  const { store } = await import("../store/store.ts");
  const { setPresentationData, updateSlideUi } = await import("../store/slices/presentationGeneration.ts");
  const { WebWorkspaceContext } = await import("../lib/web-workspace-context.ts");
  const { useAutoSave } = await import("../app/(presentation-generator)/presentation/hooks/useAutoSave.tsx");
  const { DashboardApi } = await import("../app/(presentation-generator)/services/api/dashboard.ts");
  const { PresentationGenerationApi } = await import("../app/(presentation-generator)/services/api/presentation-generation.ts");

  t.mock.timers.enable({ apis: ["setTimeout"] });
  let remote = presentation;
  const read = t.mock.method(DashboardApi, "getPresentation", async () => remote);
  const write = t.mock.method(PresentationGenerationApi, "updatePresentationSlide", async (slide) => {
    remote = { ...remote, slides: [slide] };
  });
  const root = KonvaRenderer.createContainer({}, 1, null, false, null, "", assert.fail, assert.fail, assert.fail, null);
  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(async () => {
    await act(async () => { KonvaRenderer.updateContainer(null, root, null); });
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
  });

  let editor;
  function Editor({ chatPaused }) {
    editor = useAutoSave({ debounceMs: 2000, chatPaused });
    return null;
  }
  const show = (ready, chatPaused = false) => act(async () => {
    KonvaRenderer.updateContainer(
      h(Provider, { store }, h(WebWorkspaceContext.Provider, { value: { ready } }, h(Editor, { chatPaused }))),
      root,
      null,
    );
  });
  const editSlide = (title) => act(async () => {
    store.dispatch(updateSlideUi({ index: 0, ui: { title } }));
  });
  const tick = (ms) => act(async () => { t.mock.timers.tick(ms); });

  store.dispatch(setPresentationData(presentation));
  await show(true);
  await editSlide("first");
  await show(false);
  await tick(2500);
  assert.equal(write.mock.callCount(), 0);
  await show(true);
  await tick(500);
  await act(async () => { await editor.beforeChatSend(); });
  assert.equal(read.mock.callCount(), 1);
  assert.equal(write.mock.callCount(), 1);
  assert.equal(remote.slides[0].ui.title, "first");

  await show(true, true);
  await editSlide("during read-only chat");
  await tick(2500);
  assert.equal(write.mock.callCount(), 1);
  await show(true);
  await tick(2000);
  assert.equal(remote.slides[0].ui.title, "during read-only chat");

  await editSlide("keep my draft");
  await show(false);
  remote = { ...remote, slides: [{ ...remote.slides[0], ui: { title: "changed on PC" } }] };
  await show(true);
  await tick(2000);
  assert.equal(editor.saveIssue, "conflict");
  await assert.rejects(editor.beforeChatSend(), /conflict/);
  await show(true, true);
  assert.equal(editor.acceptChatRefresh(remote), false);
  await show(true);
  assert.equal(editor.saveIssue, "conflict");
  assert.equal(store.getState().presentationGeneration.presentationData.slides[0].ui.title, "keep my draft");
  assert.equal(write.mock.callCount(), 2);

  remote = { ...remote, slides: [{ ...remote.slides[0], ui: { title: "during read-only chat" } }] };
  await act(async () => { await editor.retrySave(); });
  assert.equal(editor.saveIssue, null);
  assert.equal(write.mock.callCount(), 3);
  await show(true, true);
  remote = { ...remote, slides: [{ ...remote.slides[0], ui: { title: "assistant edit" } }] };
  await act(async () => {
    assert.equal(editor.acceptChatRefresh(remote), true);
    store.dispatch(setPresentationData(remote));
  });
  await show(true);
  await tick(2000);
  assert.equal(write.mock.callCount(), 3);

  // Exporting before the 2s debounce fires flushes edited slides first.
  await editSlide("edited just before export");
  assert.equal(remote.slides[0].ui.title, "assistant edit");
  await act(async () => { await editor.beforeExport(); });
  assert.equal(write.mock.callCount(), 4);
  assert.equal(remote.slides[0].ui.title, "edited just before export");

  // Disconnected editor refuses to export until the PC reconnects.
  await show(false);
  await assert.rejects(editor.beforeExport(), /PC workspace connection/);

  // Reconnect with a conflicting PC edit refuses to export stale/conflicting slides.
  await editSlide("local unsaved edit");
  remote = { ...remote, slides: [{ ...remote.slides[0], ui: { title: "pc conflicting edit" } }] };
  await show(true);
  await act(async () => {
    await assert.rejects(editor.beforeExport(), /conflict/i);
  });
  assert.equal(editor.saveIssue, "conflict");
  assert.equal(write.mock.callCount(), 4);
});
