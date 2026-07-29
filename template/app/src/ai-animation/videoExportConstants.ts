/**
 * Canonical values for the video-export capability (C-52).
 *
 * This module is the single definition site for every constant the feature
 * uses; no other module may restate the literals. `videoRender.ts` and
 * `videoTranscode.ts` are leaf modules (C-28) and therefore cannot import from
 * here — `videoExportJob.ts` imports the values and passes them in as
 * arguments instead.
 *
 * Four cross-constant invariants hold by construction and are asserted
 * executably by the unit suite: C-11 (retry limit covers the business
 * attempts), C-21 (the hard timeout fits inside the pg-boss expiry window),
 * C-55 (the staleness window exceeds the longest gap between two consecutive
 * writes) and C-62 (the artifact store's memory bound).
 */

/** Recording viewport / video width in CSS pixels. */
export const EXPORT_VIDEO_WIDTH = 1280;

/** Recording viewport / video height in CSS pixels. */
export const EXPORT_VIDEO_HEIGHT = 720;

/** How long a single animation is recorded for. */
export const EXPORT_RECORDING_MS = 6000;

/** Hard budget for one job attempt, covering rendering *and* transcoding. */
export const EXPORT_JOB_TIMEOUT_MS = 120000;

/**
 * How long an in-flight task may go without a write before a user is allowed
 * to submit again. Must exceed the longest gap between two consecutive writes
 * (C-55).
 */
export const EXPORT_STALE_AFTER_MS = 300000;

/** Business-side cap on export attempts; the sole authority is C-09. */
export const MAX_EXPORT_ATTEMPTS = 3;

/** Per-user cap on non-stale `queued` / `processing` tasks. */
export const MAX_INFLIGHT_EXPORTS_PER_USER = 2;

/** Largest accepted artifact size. */
export const EXPORT_VIDEO_MAX_BYTES = 8000000;

/** How long a rendered artifact stays downloadable. */
export const ARTIFACT_TTL_MS = 600000;

/** Largest number of artifacts held in the in-process store at once. */
export const MAX_STORED_ARTIFACTS = 8;

/** Memory upper bound of the artifact store (C-62). */
export const ARTIFACT_STORE_MAX_BYTES = 64000000;

/** Interval the history list re-fetches export tasks at (C-47). */
export const EXPORT_POLL_INTERVAL_MS = 5000;

/**
 * pg-boss carrier settings (C-38). All four must be given explicitly: pg-boss
 * coerces them against each other when any is left at its default (see the
 * design document §1.2), so a partial declaration silently takes effect with
 * values other than the declared ones.
 */
export const EXPORT_JOB_RETRY_LIMIT = 3;
export const EXPORT_JOB_RETRY_DELAY_SECONDS = 10;
export const EXPORT_JOB_RETRY_BACKOFF = true;
export const EXPORT_JOB_EXPIRE_IN_MINUTES = 5;
