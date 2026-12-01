export interface UploadJob<T> {
  localId: string;
  payload: T;
}

export interface UploadBatchRunner<T> {
  enqueue: (jobs: UploadJob<T>[]) => boolean;
  enqueueIfAbsent: (job: UploadJob<T>) => boolean;
  cancelPending: () => string[];
  stop: () => void;
  getPendingCount: () => number;
  getActiveCount: () => number;
}

export function createUploadBatchRunner<T>(options: {
  concurrency?: number;
  runJob: (job: UploadJob<T>) => Promise<boolean>;
  onBatchStart?: () => void;
  onBatchDone?: (hadSuccess: boolean, stopped: boolean) => void;
}): UploadBatchRunner<T> {
  const maxWorkers = Math.max(1, options.concurrency ?? 2);
  let pending: UploadJob<T>[] = [];
  const inFlightIds = new Set<string>();
  let activeWorkers = 0;
  let anySucceeded = false;
  let stopped = false;

  function startWorkers() {
    if (stopped || pending.length === 0) return;
    if (activeWorkers === 0) {
      options.onBatchStart?.();
    }
    while (activeWorkers < maxWorkers && pending.length > 0) {
      activeWorkers += 1;
      void (async () => {
        try {
          while (!stopped && pending.length > 0) {
            const next = pending.shift();
            if (!next) break;
            inFlightIds.add(next.localId);
            try {
              if (await options.runJob(next)) {
                anySucceeded = true;
              }
            } finally {
              inFlightIds.delete(next.localId);
            }
          }
        } finally {
          activeWorkers -= 1;
          if (activeWorkers === 0 && (pending.length === 0 || stopped)) {
            const hadSuccess = anySucceeded;
            anySucceeded = false;
            options.onBatchDone?.(hadSuccess, stopped);
          }
        }
      })();
    }
  }

  return {
    enqueue(jobs) {
      if (stopped || jobs.length === 0) return false;
      pending.push(...jobs);
      startWorkers();
      return true;
    },
    enqueueIfAbsent(job) {
      if (
        stopped ||
        inFlightIds.has(job.localId) ||
        pending.some((q) => q.localId === job.localId)
      ) {
        return false;
      }
      pending.push(job);
      startWorkers();
      return true;
    },
    cancelPending() {
      if (pending.length === 0) return [];
      const cancelledIds = pending.map((q) => q.localId);
      pending = [];
      return cancelledIds;
    },
    stop() {
      stopped = true;
      pending = [];
    },
    getPendingCount: () => pending.length,
    getActiveCount: () => activeWorkers,
  };
}
