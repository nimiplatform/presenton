import type { PresentationData } from "@/store/slices/presentationGeneration";

export interface AutoSaveSnapshot {
  presentationId: string;
  slideOrder: string[];
  slideFingerprints: Record<string, string>;
  metadataFingerprint: string;
}

export interface AutoSaveChanges {
  structuralChange: boolean;
  changedSlides: any[];
  metadataChanged: boolean;
}

export const fingerprintValue = (value: unknown): string =>
  JSON.stringify(value) ?? "";

const getSlideId = (slide: any): string | null =>
  typeof slide?.id === "string" && slide.id.length > 0 ? slide.id : null;

/** Only mutable presentation fields belong in an update request. */
export const createPresentationUpdatePayload = (data: PresentationData) => ({
  id: data.id,
  title: data.title,
  n_slides: data.n_slides,
  slides: data.slides,
});

export const createAutoSaveSnapshot = (
  data: PresentationData
): AutoSaveSnapshot => {
  const slides = Array.isArray(data.slides) ? data.slides : [];
  const slideOrder: string[] = [];
  const slideFingerprints: Record<string, string> = {};

  for (const slide of slides) {
    const id = getSlideId(slide);
    if (!id) continue;
    slideOrder.push(id);
    slideFingerprints[id] = fingerprintValue(slide);
  }

  return {
    presentationId: data.id,
    slideOrder,
    slideFingerprints,
    metadataFingerprint: fingerprintValue({
      title: data.title,
    }),
  };
};

export const getAutoSaveChanges = (
  acknowledged: AutoSaveSnapshot,
  data: PresentationData
): AutoSaveChanges => {
  const slides = Array.isArray(data.slides) ? data.slides : [];
  const ids = slides.map(getSlideId);
  const validIds = ids.filter((id): id is string => id !== null);
  const hasInvalidOrDuplicateIds =
    validIds.length !== slides.length || new Set(validIds).size !== validIds.length;
  const orderChanged =
    validIds.length !== acknowledged.slideOrder.length ||
    validIds.some((id, index) => id !== acknowledged.slideOrder[index]);
  const indicesChanged = slides.some(
    (slide: any, index: number) => slide?.index !== index
  );
  const structuralChange =
    hasInvalidOrDuplicateIds || orderChanged || indicesChanged;

  const changedSlides = structuralChange
    ? []
    : slides.filter((slide: any) => {
        const id = getSlideId(slide);
        return (
          id !== null &&
          acknowledged.slideFingerprints[id] !== fingerprintValue(slide)
        );
      });

  return {
    structuralChange,
    changedSlides,
    metadataChanged:
      acknowledged.metadataFingerprint !==
      fingerprintValue({ title: data.title }),
  };
};

// Slide updates don't advance a deck-wide revision. A lost response may mean
// the server has already saved some (or all) of the requested changes.
export function reconcileAutoSave(
  acknowledged: AutoSaveSnapshot,
  draft: PresentationData,
  remote: PresentationData
): AutoSaveSnapshot | null {
  if (acknowledged.presentationId !== remote.id || draft.id !== remote.id) return null;
  const server = createAutoSaveSnapshot(remote);
  const local = createAutoSaveSnapshot(draft);
  const matches = (value: string, before: string, after: string) =>
    value === before || value === after;
  if (!matches(server.metadataFingerprint, acknowledged.metadataFingerprint, local.metadataFingerprint)) return null;
  if (!matches(fingerprintValue(server.slideOrder), fingerprintValue(acknowledged.slideOrder), fingerprintValue(local.slideOrder))) return null;
  for (const id of server.slideOrder) {
    if (!matches(server.slideFingerprints[id], acknowledged.slideFingerprints[id], local.slideFingerprints[id])) return null;
  }
  return server;
}
