import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NUM_RUNS, SEED } from "./testFixtures";
import {
  EXPORT_FAILURE_CODE,
  EXPORT_FAILURE_REASON,
  exportFailure,
  toReadableFailureReason,
  type ExportFailureCode,
} from "./videoExportFailure";

/**
 * The failure-reason mapping (C-12, C-43).
 *
 * `toReadableFailureReason` takes an *arbitrary thrown value*, so the case list
 * cannot be enumerated: the interesting inputs are the ones nobody thought of.
 * The properties below therefore hold over generated values, and the closed
 * enumeration is what makes them checkable — whatever goes in, what comes out
 * must be one of the eight fixed strings and must not describe the machine.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`.
 */

const REASONS: readonly string[] = Object.values(EXPORT_FAILURE_REASON);
const CODES = Object.values(EXPORT_FAILURE_CODE);

/** A path fragment such as `/var/run/x` or `C:\Users\x`. */
const PATH_FRAGMENT = /(^|\s)([A-Za-z]:\\|\/)[\w.-]+[/\\][\w.-]+/;

/** A stack frame line, e.g. `    at Object.<anonymous> (file:1:2)`. */
const STACK_FRAME = /(^|\n)\s*at\s+\S+/;

const anyThrownValue = (): fc.Arbitrary<unknown> =>
  fc.oneof(
    fc.anything(),
    fc.string().map((message) => new Error(message)),
    // Errors tagged with a code, including codes this build does not know.
    fc
      .tuple(fc.constantFrom(...CODES), fc.string())
      .map(([code, message]) => exportFailure(code, message)),
    fc
      .tuple(fc.string(), fc.string())
      .map(([code, message]) =>
        Object.assign(new Error(message), { exportFailureCode: code }),
      ),
    // A value that lies about its own shape.
    fc.record({
      exportFailureCode: fc.oneof(
        fc.integer(),
        fc.constant(null),
        fc.array(fc.string()),
      ),
    }),
  );

describe("toReadableFailureReason", () => {
  it("always returns one of the eight fixed reasons", () => {
    fc.assert(
      fc.property(anyThrownValue(), (error) => {
        expect(REASONS).toContain(toReadableFailureReason(error));
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("never leaks a path fragment or a stack frame", () => {
    fc.assert(
      fc.property(anyThrownValue(), (error) => {
        const reason = toReadableFailureReason(error);
        expect(reason).not.toMatch(PATH_FRAGMENT);
        expect(reason).not.toMatch(STACK_FRAME);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("never returns the message of the error it was given", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 12 }).filter((s) => !REASONS.includes(s)),
        (message) => {
          expect(toReadableFailureReason(new Error(message))).not.toContain(
            message,
          );
        },
      ),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("is a positive control: each tagged code reaches its own row", () => {
    // Without this the two properties above would still pass against an
    // implementation that returned the "unknown" row for absolutely everything.
    for (const code of CODES) {
      expect(toReadableFailureReason(exportFailure(code, "detail"))).toBe(
        EXPORT_FAILURE_REASON[code],
      );
    }
    expect(new Set(REASONS).size).toBe(CODES.length);
  });

  it("falls back to the unknown row for untagged and unknown-tagged values", () => {
    const unknownRow = EXPORT_FAILURE_REASON[EXPORT_FAILURE_CODE.unknown];
    expect(toReadableFailureReason(new Error("plain"))).toBe(unknownRow);
    expect(toReadableFailureReason(null)).toBe(unknownRow);
    expect(toReadableFailureReason(undefined)).toBe(unknownRow);
    expect(toReadableFailureReason("renderTimeout")).toBe(unknownRow);
    expect(toReadableFailureReason({ exportFailureCode: "notACode" })).toBe(
      unknownRow,
    );
    expect(toReadableFailureReason({ exportFailureCode: "toString" })).toBe(
      unknownRow,
    );
  });
});

describe("exportFailure", () => {
  it("tags the error while keeping it a real Error", () => {
    const error = exportFailure(
      EXPORT_FAILURE_CODE.transcodeFailed,
      "ffmpeg exited 1",
    );
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("ffmpeg exited 1");
    expect(error.exportFailureCode).toBe(EXPORT_FAILURE_CODE.transcodeFailed);
  });
});

describe("EXPORT_FAILURE_REASON", () => {
  it("has a row for every code and no extras", () => {
    expect(Object.keys(EXPORT_FAILURE_REASON).sort()).toEqual(
      [...CODES].sort(),
    );
  });

  it("repeats the install command for the one actionable failure (C-43)", () => {
    expect(
      EXPORT_FAILURE_REASON[EXPORT_FAILURE_CODE.browserUnavailable],
    ).toContain("npx playwright install chromium");
  });

  it("names no host path in any row", () => {
    for (const code of CODES as readonly ExportFailureCode[]) {
      expect(EXPORT_FAILURE_REASON[code]).not.toMatch(PATH_FRAGMENT);
    }
  });
});
