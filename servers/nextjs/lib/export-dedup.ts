export interface ExportSubmissionKey {
  workspaceKey: string;
  userId: string;
  presentationId: string;
  format: string;
  title: string;
  exportId?: string;
}

export interface ExportCoordinatorOptions {
  completedTtlMs?: number;
  maxCompletedEntries?: number;
  now?: () => number;
}

export interface ExportRunOptions<TResult> {
  signal?: AbortSignal;
  verifyCompleted?: (result: TResult) => Promise<boolean>;
}

interface ActiveJob<TResult> {
  readonly dedupKey: string;
  readonly idKeys: Set<string>;
  readonly controller: AbortController;
  readonly promise: Promise<TResult>;
  activeWaiters: number;
  settled: boolean;
}

interface CompletedEntry<TResult> {
  readonly workspaceKey: string;
  readonly result: TResult;
  readonly completedAt: number;
}

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }
  const error = new Error(
    typeof signal?.reason === "string" && signal.reason
      ? signal.reason
      : "The export request was aborted."
  );
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "name" in error &&
      (error as { name?: unknown }).name === "AbortError"
  );
}

export function normalizeExportId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return undefined;
  return trimmed;
}

/**
 * Deduplicates concurrent and replayed export submissions for the active
 * Presenton workspace and cancels orphaned export subprocesses once all
 * callers disconnect.
 */
export class ExportCoordinator<TResult> {
  private readonly inFlightByDedupKey = new Map<string, ActiveJob<TResult>>();
  private readonly inFlightByExportId = new Map<string, ActiveJob<TResult>>();
  private readonly completedByExportId = new Map<string, CompletedEntry<TResult>>();
  private readonly completedTtlMs: number;
  private readonly maxCompletedEntries: number;
  private readonly now: () => number;

  constructor(options: ExportCoordinatorOptions = {}) {
    this.completedTtlMs = options.completedTtlMs ?? 120_000;
    this.maxCompletedEntries = options.maxCompletedEntries ?? 64;
    this.now = options.now ?? (() => Date.now());
  }

  private pruneCompleted(activeWorkspaceKey: string): void {
    const cutoff = this.now() - this.completedTtlMs;
    for (const [key, entry] of this.completedByExportId) {
      if (entry.workspaceKey !== activeWorkspaceKey || entry.completedAt < cutoff) {
        this.completedByExportId.delete(key);
      }
    }
    while (this.completedByExportId.size > this.maxCompletedEntries) {
      const oldest = this.completedByExportId.keys().next().value;
      if (oldest === undefined) break;
      this.completedByExportId.delete(oldest);
    }
  }

  private removeInFlight(job: ActiveJob<TResult>): void {
    if (this.inFlightByDedupKey.get(job.dedupKey) === job) {
      this.inFlightByDedupKey.delete(job.dedupKey);
    }
    for (const idKey of job.idKeys) {
      if (this.inFlightByExportId.get(idKey) === job) {
        this.inFlightByExportId.delete(idKey);
      }
    }
  }

  private attachWaiter(
    job: ActiveJob<TResult>,
    callerSignal?: AbortSignal
  ): Promise<TResult> {
    if (callerSignal?.aborted) {
      return Promise.reject(createAbortError(callerSignal));
    }

    job.activeWaiters += 1;

    return new Promise<TResult>((resolve, reject) => {
      let finished = false;

      const detach = () => {
        if (finished) return false;
        finished = true;
        callerSignal?.removeEventListener("abort", onAbort);
        job.activeWaiters = Math.max(0, job.activeWaiters - 1);
        return true;
      };

      const onAbort = () => {
        if (!detach()) return;
        if (!job.settled && job.activeWaiters === 0) {
          this.removeInFlight(job);
          job.controller.abort(createAbortError(callerSignal));
        }
        reject(createAbortError(callerSignal));
      };

      callerSignal?.addEventListener("abort", onAbort, { once: true });

      job.promise.then(
        (result) => {
          if (!detach()) return;
          resolve(result);
        },
        (error) => {
          if (!detach()) return;
          reject(error);
        }
      );
    });
  }

  async run(
    key: ExportSubmissionKey,
    execute: (signal: AbortSignal) => Promise<TResult>,
    options: ExportRunOptions<TResult> = {}
  ): Promise<TResult> {
    const callerSignal = options.signal;
    if (callerSignal?.aborted) {
      throw createAbortError(callerSignal);
    }

    this.pruneCompleted(key.workspaceKey);

    const exportId = normalizeExportId(key.exportId);
    const dedupKey = JSON.stringify([
      key.workspaceKey,
      key.userId,
      key.presentationId,
      key.format,
      key.title,
    ]);
    const idKey = exportId
      ? JSON.stringify([
          key.workspaceKey,
          key.userId,
          key.presentationId,
          key.format,
          exportId,
        ])
      : undefined;

    if (idKey) {
      const existingById = this.inFlightByExportId.get(idKey);
      if (existingById && !existingById.settled) {
        return this.attachWaiter(existingById, callerSignal);
      }

      const cached = this.completedByExportId.get(idKey);
      if (cached) {
        const stillValid = options.verifyCompleted
          ? await options.verifyCompleted(cached.result).catch(() => false)
          : true;
        if (callerSignal?.aborted) {
          throw createAbortError(callerSignal);
        }
        if (stillValid) {
          return cached.result;
        }
        this.completedByExportId.delete(idKey);
      }
    }

    const existingByDedup = this.inFlightByDedupKey.get(dedupKey);
    if (existingByDedup && !existingByDedup.settled) {
      if (idKey) {
        existingByDedup.idKeys.add(idKey);
        this.inFlightByExportId.set(idKey, existingByDedup);
      }
      return this.attachWaiter(existingByDedup, callerSignal);
    }

    const controller = new AbortController();
    const idKeys = new Set<string>(idKey ? [idKey] : []);

    const job: ActiveJob<TResult> = {
      dedupKey,
      idKeys,
      controller,
      activeWaiters: 0,
      settled: false,
      promise: Promise.resolve() as Promise<TResult>,
    };

    const runPromise = (async () => {
      try {
        const result = await execute(controller.signal);
        if (!controller.signal.aborted && job.idKeys.size > 0) {
          const completedAt = this.now();
          for (const recordedIdKey of job.idKeys) {
            this.completedByExportId.set(recordedIdKey, {
              workspaceKey: key.workspaceKey,
              result,
              completedAt,
            });
          }
          this.pruneCompleted(key.workspaceKey);
        }
        return result;
      } finally {
        job.settled = true;
        this.removeInFlight(job);
      }
    })();

    // Prevent unhandled rejection if every caller aborts before the job settles.
    runPromise.catch(() => undefined);
    (job as { promise: Promise<TResult> }).promise = runPromise;

    this.inFlightByDedupKey.set(dedupKey, job);
    if (idKey) {
      this.inFlightByExportId.set(idKey, job);
    }

    return this.attachWaiter(job, callerSignal);
  }
}
