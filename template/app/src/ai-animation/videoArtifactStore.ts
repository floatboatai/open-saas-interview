import { ARTIFACT_TTL_MS, MAX_STORED_ARTIFACTS } from "./videoExportConstants";
import { type ExportFormat } from "./videoExportFormat";

/**
 * The in-process artifact store (C-61, C-62).
 *
 * Task 1 forbids persisting the video anywhere, so a finished export lives
 * only in the memory of the Node process that produced it, keyed by task id,
 * for `ARTIFACT_TTL_MS`. That is sound here because the pg-boss worker and the
 * HTTP server share one process (design document experiment E-J); the price —
 * a restart or a second instance loses the artifact — is Backlog B-01 and
 * surfaces to the user as C-46's "expired, start again" entry.
 *
 * Cleanup is lazy: every put and get first drops expired entries, and a put
 * that would exceed the capacity evicts the entry expiring soonest. No timer
 * is involved, so nothing keeps the process alive and nothing fires in tests.
 *
 * The clock is always a parameter: this module never reads the current time
 * itself, which is what makes the TTL and eviction behaviour testable without
 * waiting (C-54).
 */

export interface StoredArtifact {
  readonly bytes: Uint8Array;
  readonly format: ExportFormat;
  readonly expiresAt: Date;
}

/**
 * The expiry stamp for an artifact stored at `now`.
 *
 * The success path computes this once and uses the same value for both the
 * task row's `artifactExpiresAt` and the store entry, so the two can never
 * disagree (C-61).
 */
export function computeArtifactExpiry(now: Date): Date {
  return new Date(now.getTime() + ARTIFACT_TTL_MS);
}

export interface ArtifactStore {
  put(entry: {
    taskId: string;
    bytes: Uint8Array;
    format: ExportFormat;
    expiresAt: Date;
    now: Date;
  }): void;
  get(query: { taskId: string; now: Date }): StoredArtifact | null;
  size(now: Date): number;
}

export function createArtifactStore(): ArtifactStore {
  const entries = new Map<string, StoredArtifact>();

  const sweep = (now: Date): void => {
    for (const [taskId, artifact] of entries) {
      if (now.getTime() >= artifact.expiresAt.getTime()) {
        entries.delete(taskId);
      }
    }
  };

  const evictEarliest = (): void => {
    let earliestId: string | null = null;
    let earliestAt = Number.POSITIVE_INFINITY;
    for (const [taskId, artifact] of entries) {
      if (artifact.expiresAt.getTime() < earliestAt) {
        earliestAt = artifact.expiresAt.getTime();
        earliestId = taskId;
      }
    }
    if (earliestId !== null) {
      entries.delete(earliestId);
    }
  };

  return {
    put({ taskId, bytes, format, expiresAt, now }) {
      sweep(now);
      entries.delete(taskId);
      while (entries.size >= MAX_STORED_ARTIFACTS) {
        evictEarliest();
      }
      entries.set(taskId, { bytes, format, expiresAt });
    },

    get({ taskId, now }) {
      sweep(now);
      return entries.get(taskId) ?? null;
    },

    size(now) {
      sweep(now);
      return entries.size;
    },
  };
}

/** The process-wide store the job writes to and the download endpoint reads. */
export const artifactStore = createArtifactStore();
