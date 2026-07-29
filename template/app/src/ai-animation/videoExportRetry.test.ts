import { describe, expect, it } from "vitest";
import { MAX_EXPORT_ATTEMPTS } from "./videoExportConstants";
import {
  EXPORT_FAILURE_CODE,
  EXPORT_FAILURE_REASON,
  exportFailure,
} from "./videoExportFailure";
import { decideExportOutcome } from "./videoExportRetry";
import { EXPORT_STATUS } from "./videoExportStatus";

/**
 * The retry decision (C-08, C-09, C-11).
 *
 * `attemptCount` is taken at the four values that can distinguish a correct
 * `>=` from the three ways of getting the comparison wrong: `0`, one below the
 * cap, exactly at the cap, and one above it. The cap itself is the imported
 * constant — writing `3` here would keep the suite green after someone changed
 * the business rule.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`.
 */

const ATTEMPT_COUNTS: readonly number[] = [
  0,
  MAX_EXPORT_ATTEMPTS - 1,
  MAX_EXPORT_ATTEMPTS,
  MAX_EXPORT_ATTEMPTS + 1,
];

const ERRORS: readonly { name: string; error: unknown }[] = [
  {
    name: "a tagged render timeout",
    error: exportFailure(EXPORT_FAILURE_CODE.renderTimeout, "took too long"),
  },
  {
    name: "a tagged missing browser",
    error: exportFailure(
      EXPORT_FAILURE_CODE.browserUnavailable,
      "no chromium at /home/someone/.cache/ms-playwright",
    ),
  },
  { name: "an untagged error", error: new Error("boom") },
  { name: "a thrown string", error: "boom" },
  { name: "null", error: null },
  { name: "undefined", error: undefined },
];

describe("decideExportOutcome", () => {
  for (const attemptCount of ATTEMPT_COUNTS) {
    for (const { name, error } of ERRORS) {
      const exhausted = attemptCount >= MAX_EXPORT_ATTEMPTS;

      it(`attempt ${attemptCount} of ${MAX_EXPORT_ATTEMPTS} with ${name}`, () => {
        const outcome = decideExportOutcome({
          attemptCount,
          maxAttempts: MAX_EXPORT_ATTEMPTS,
          error,
        });
        expect(outcome.nextStatus).toBe(
          exhausted ? EXPORT_STATUS.failed : EXPORT_STATUS.queued,
        );
        // Rethrowing is what makes pg-boss re-deliver the work, so it has to
        // agree with the status: a `failed` row that still rethrows would be
        // retried after the business cap said to stop.
        expect(outcome.shouldRethrow).toBe(!exhausted);
      });
    }
  }

  it("holds its two invariants across every case", () => {
    const reasons: readonly string[] = Object.values(EXPORT_FAILURE_REASON);
    for (const attemptCount of ATTEMPT_COUNTS) {
      for (const { error } of ERRORS) {
        const outcome = decideExportOutcome({
          attemptCount,
          maxAttempts: MAX_EXPORT_ATTEMPTS,
          error,
        });
        expect(outcome.shouldRethrow).toBe(
          outcome.nextStatus === EXPORT_STATUS.queued,
        );
        expect(reasons).toContain(outcome.failureReason);
      }
    }
  });

  it("never carries the raw exception message through", () => {
    const outcome = decideExportOutcome({
      attemptCount: 1,
      maxAttempts: MAX_EXPORT_ATTEMPTS,
      error: new Error("ENOENT /var/run/secret-token"),
    });
    expect(outcome.failureReason).toBe(
      EXPORT_FAILURE_REASON[EXPORT_FAILURE_CODE.unknown],
    );
  });

  it("respects a cap passed in rather than the imported one", () => {
    // The cap is a parameter, so the job could be asked to stop earlier; if the
    // implementation ever read `MAX_EXPORT_ATTEMPTS` directly this turns red.
    expect(
      decideExportOutcome({ attemptCount: 1, maxAttempts: 1, error: null })
        .nextStatus,
    ).toBe(EXPORT_STATUS.failed);
    expect(
      decideExportOutcome({
        attemptCount: MAX_EXPORT_ATTEMPTS,
        maxAttempts: MAX_EXPORT_ATTEMPTS + 5,
        error: null,
      }).nextStatus,
    ).toBe(EXPORT_STATUS.queued);
  });
});
