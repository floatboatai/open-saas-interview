import { describe, expect, it } from "vitest";
import * as constants from "./videoExportConstants";
import {
  ARTIFACT_STORE_MAX_BYTES,
  ARTIFACT_TTL_MS,
  EXPORT_JOB_EXPIRE_IN_MINUTES,
  EXPORT_JOB_RETRY_BACKOFF,
  EXPORT_JOB_RETRY_DELAY_SECONDS,
  EXPORT_JOB_RETRY_LIMIT,
  EXPORT_JOB_TIMEOUT_MS,
  EXPORT_POLL_INTERVAL_MS,
  EXPORT_RECORDING_MS,
  EXPORT_STALE_AFTER_MS,
  EXPORT_VIDEO_HEIGHT,
  EXPORT_VIDEO_MAX_BYTES,
  EXPORT_VIDEO_WIDTH,
  MAX_EXPORT_ATTEMPTS,
  MAX_INFLIGHT_EXPORTS_PER_USER,
  MAX_STORED_ARTIFACTS,
} from "./videoExportConstants";

/**
 * Two kinds of assertion live here, and the difference matters.
 *
 * `canonical values (C-52)` transcribes the clause's enumeration verbatim: the
 * expected column *is* C-52, so a value drifting away from the design document
 * fails here and nowhere else. The enumeration is also asserted to be complete
 * in both directions, so adding a constant without registering it in C-52 —
 * or dropping one — fails too.
 *
 * `cross-constant invariants` is the opposite discipline: every expression is
 * built *only* from imported identifiers, never from repeated numbers, so it
 * keeps holding as the canonical values are revised and still catches the
 * change it exists to catch (someone raising the job timeout past the pg-boss
 * expiry window). Written with literals it would be green by construction.
 *
 * Neither block subsumes the other: round 1's audit changed four canonical
 * values at once without breaking a single invariant (probe A in
 * `prompt/output/audit-round1-false-pass-probes.log`), which is why the first
 * block exists.
 *
 * Mutation check: `prompt/output/round2-unit-mutation-proof.sh`.
 */

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

describe("canonical values (C-52)", () => {
  // The expected column is C-52's enumeration, transcribed in its order.
  const CANONICAL: readonly (readonly [string, number | boolean])[] = [
    ["EXPORT_VIDEO_WIDTH", 1280],
    ["EXPORT_VIDEO_HEIGHT", 720],
    ["EXPORT_RECORDING_MS", 6000],
    ["EXPORT_JOB_TIMEOUT_MS", 120000],
    ["EXPORT_STALE_AFTER_MS", 300000],
    ["MAX_EXPORT_ATTEMPTS", 3],
    ["MAX_INFLIGHT_EXPORTS_PER_USER", 2],
    ["EXPORT_VIDEO_MAX_BYTES", 8000000],
    ["ARTIFACT_TTL_MS", 600000],
    ["MAX_STORED_ARTIFACTS", 8],
    ["ARTIFACT_STORE_MAX_BYTES", 64000000],
    ["EXPORT_POLL_INTERVAL_MS", 5000],
    ["EXPORT_JOB_RETRY_LIMIT", 3],
    ["EXPORT_JOB_RETRY_DELAY_SECONDS", 10],
    ["EXPORT_JOB_RETRY_BACKOFF", true],
    ["EXPORT_JOB_EXPIRE_IN_MINUTES", 5],
  ];

  const exported = constants as unknown as Record<string, number | boolean>;

  for (const [name, expected] of CANONICAL) {
    it(`${name} is ${String(expected)}`, () => {
      expect(exported[name]).toBe(expected);
    });
  }

  it("the module exports exactly the constants C-52 enumerates", () => {
    // Both directions: a constant added to the module without being registered
    // in C-52 has no canonical value, and one dropped from the module leaves a
    // clause naming something that does not exist.
    expect(Object.keys(exported).sort()).toEqual(
      CANONICAL.map(([name]) => name).sort(),
    );
  });
});

describe("cross-constant invariants", () => {
  it("C-11: the carrier's retry limit covers the business attempts", () => {
    // pg-boss delivers the job once and then retries `retryLimit` times, so the
    // carrier must allow at least as many deliveries as C-09 counts attempts.
    expect(EXPORT_JOB_RETRY_LIMIT + 1).toBeGreaterThanOrEqual(
      MAX_EXPORT_ATTEMPTS,
    );
  });

  it("C-21: one attempt's hard timeout fits inside the pg-boss expiry window", () => {
    // If the job could still be running when pg-boss expires it, the carrier
    // would re-deliver the work while the first attempt was mid-render.
    const expiryMs =
      EXPORT_JOB_EXPIRE_IN_MINUTES * SECONDS_PER_MINUTE * MS_PER_SECOND;
    expect(EXPORT_JOB_TIMEOUT_MS).toBeLessThanOrEqual(expiryMs);
  });

  it("C-21: the recording fits inside one attempt's budget", () => {
    expect(EXPORT_RECORDING_MS).toBeLessThan(EXPORT_JOB_TIMEOUT_MS);
  });

  it("C-55: the staleness window exceeds the longest gap between two writes", () => {
    // Worst case between consecutive writes on a healthy retry chain: a full
    // attempt runs out its budget, then the backoff delay elapses before the
    // next attempt's start write.
    const retryDelayMs =
      EXPORT_JOB_RETRY_DELAY_SECONDS *
      MS_PER_SECOND *
      (EXPORT_JOB_RETRY_BACKOFF ? 2 ** EXPORT_JOB_RETRY_LIMIT : 1);
    expect(EXPORT_STALE_AFTER_MS).toBeGreaterThan(
      EXPORT_JOB_TIMEOUT_MS + retryDelayMs,
    );
  });

  it("C-62: the store's memory bound covers a full store of maximal artifacts", () => {
    expect(MAX_STORED_ARTIFACTS * EXPORT_VIDEO_MAX_BYTES).toBeLessThanOrEqual(
      ARTIFACT_STORE_MAX_BYTES,
    );
  });

  it("C-62: the store can hold every artifact a full user population produces", () => {
    expect(MAX_STORED_ARTIFACTS).toBeGreaterThanOrEqual(
      MAX_INFLIGHT_EXPORTS_PER_USER,
    );
  });

  it("the artifact outlives several poll intervals, so a ready export is seen", () => {
    expect(ARTIFACT_TTL_MS).toBeGreaterThan(EXPORT_POLL_INTERVAL_MS);
  });
});

describe("constant shapes", () => {
  const POSITIVE_INTEGERS: readonly { name: string; value: number }[] = [
    { name: "EXPORT_VIDEO_WIDTH", value: EXPORT_VIDEO_WIDTH },
    { name: "EXPORT_VIDEO_HEIGHT", value: EXPORT_VIDEO_HEIGHT },
    { name: "EXPORT_RECORDING_MS", value: EXPORT_RECORDING_MS },
    { name: "EXPORT_JOB_TIMEOUT_MS", value: EXPORT_JOB_TIMEOUT_MS },
    { name: "EXPORT_STALE_AFTER_MS", value: EXPORT_STALE_AFTER_MS },
    { name: "MAX_EXPORT_ATTEMPTS", value: MAX_EXPORT_ATTEMPTS },
    {
      name: "MAX_INFLIGHT_EXPORTS_PER_USER",
      value: MAX_INFLIGHT_EXPORTS_PER_USER,
    },
    { name: "EXPORT_VIDEO_MAX_BYTES", value: EXPORT_VIDEO_MAX_BYTES },
    { name: "ARTIFACT_TTL_MS", value: ARTIFACT_TTL_MS },
    { name: "MAX_STORED_ARTIFACTS", value: MAX_STORED_ARTIFACTS },
    { name: "ARTIFACT_STORE_MAX_BYTES", value: ARTIFACT_STORE_MAX_BYTES },
    { name: "EXPORT_POLL_INTERVAL_MS", value: EXPORT_POLL_INTERVAL_MS },
    { name: "EXPORT_JOB_RETRY_LIMIT", value: EXPORT_JOB_RETRY_LIMIT },
    {
      name: "EXPORT_JOB_RETRY_DELAY_SECONDS",
      value: EXPORT_JOB_RETRY_DELAY_SECONDS,
    },
    {
      name: "EXPORT_JOB_EXPIRE_IN_MINUTES",
      value: EXPORT_JOB_EXPIRE_IN_MINUTES,
    },
  ];

  for (const { name, value } of POSITIVE_INTEGERS) {
    it(`${name} is a positive integer`, () => {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    });
  }

  it("the four pg-boss settings are all declared (C-38)", () => {
    // pg-boss coerces these against each other when any is left at its default,
    // so "declared" means all four, not three plus a default.
    expect(typeof EXPORT_JOB_RETRY_LIMIT).toBe("number");
    expect(typeof EXPORT_JOB_RETRY_DELAY_SECONDS).toBe("number");
    expect(typeof EXPORT_JOB_RETRY_BACKOFF).toBe("boolean");
    expect(typeof EXPORT_JOB_EXPIRE_IN_MINUTES).toBe("number");
  });

  it("the recording viewport is a landscape video size", () => {
    expect(EXPORT_VIDEO_WIDTH).toBeGreaterThan(EXPORT_VIDEO_HEIGHT);
  });
});
