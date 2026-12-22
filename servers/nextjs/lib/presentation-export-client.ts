export interface PresentationExportSubmissionOptions {
  readonly format: "pdf" | "pptx";
  readonly presentationId: string;
  readonly title: string;
  readonly exportId: string;
  readonly signal?: AbortSignal;
  readonly onBeforeExport?: () => Promise<void>;
  readonly fetchImpl?: typeof globalThis.fetch;
}

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }
  const error = new Error(
    typeof signal?.reason === "string" && signal.reason
      ? signal.reason
      : "The PC connection ended during export."
  );
  error.name = "AbortError";
  return error;
}

/**
 * Flushes pending slide edits first, then submits a single non-replayed export
 * request bound to the caller/session AbortSignal so PC disconnect/reconnect
 * can never leave a queued export waiting to fire twice.
 */
export async function submitPresentationExport(
  options: PresentationExportSubmissionOptions
): Promise<string> {
  const {
    format,
    presentationId,
    title,
    exportId,
    signal,
    onBeforeExport,
    fetchImpl = globalThis.fetch.bind(globalThis),
  } = options;

  if (signal?.aborted) {
    throw createAbortError(signal);
  }

  if (onBeforeExport) {
    await onBeforeExport();
  }

  if (signal?.aborted) {
    throw createAbortError(signal);
  }

  const response = await fetchImpl("/api/export-presentation", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Export-Id": exportId,
    },
    body: JSON.stringify({
      format,
      id: presentationId,
      title,
      exportId,
    }),
    signal,
  });

  if (!response.ok) {
    let detail = "";
    try {
      const payload = (await response.json()) as { error?: string; detail?: string; message?: string };
      detail = payload.error || payload.detail || payload.message || "";
    } catch {
      // Fall back to standard message below.
    }
    throw new Error(detail || `Failed to export ${format.toUpperCase()}`);
  }

  const payload = (await response.json()) as { path?: string };
  if (!payload?.path) {
    throw new Error("No path returned from export");
  }

  if (signal?.aborted) {
    throw createAbortError(signal);
  }

  return payload.path;
}
