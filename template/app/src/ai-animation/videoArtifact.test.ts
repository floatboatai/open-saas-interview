import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NUM_RUNS, SEED } from "./testFixtures";
import { assertVideoArtifact, isArtifactDownloadable } from "./videoArtifact";
import { EXPORT_VIDEO_MAX_BYTES } from "./videoExportConstants";
import { EXPORT_FAILURE_CODE } from "./videoExportFailure";
import {
  EXPORT_FORMAT_SPECS,
  EXPORT_FORMATS,
  type ExportFormat,
} from "./videoExportFormat";
import { EXPORT_STATUS } from "./videoExportStatus";

/**
 * Artifact validation (C-29) and the download-offer predicate (C-63).
 *
 * The magic-byte check is the one place where "webm" and "mp4" genuinely differ
 * in *shape* — WebM's signature sits at offset 0, MP4's at offset 4 — so the
 * properties below are quantified over both formats and would catch an
 * implementation that checked a single fixed offset.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`.
 */

const FORMATS = Object.values(EXPORT_FORMATS);

/** Bytes that a correct implementation must accept for `format`. */
function validBytes(format: ExportFormat, length: number): Uint8Array {
  const { magicOffset, magicBytes } = EXPORT_FORMAT_SPECS[format];
  const bytes = new Uint8Array(
    Math.max(length, magicOffset + magicBytes.length),
  );
  magicBytes.forEach((byte, index) => {
    bytes[magicOffset + index] = byte;
  });
  return bytes;
}

function failureCodeOf(run: () => void): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return (error as { exportFailureCode?: string }).exportFailureCode ?? null;
  }
}

describe("assertVideoArtifact", () => {
  it("accepts well-formed bytes of any length within the cap", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...FORMATS),
        fc.integer({ min: 1, max: EXPORT_VIDEO_MAX_BYTES }),
        (format, length) => {
          expect(
            failureCodeOf(() =>
              assertVideoArtifact(
                validBytes(format, Math.min(length, 4096)),
                format,
                EXPORT_VIDEO_MAX_BYTES,
              ),
            ),
          ).toBeNull();
        },
      ),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("rejects bytes whose signature is wrong anywhere in the pattern", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...FORMATS),
        fc.nat(),
        fc.integer({ min: 1, max: 255 }),
        (format, index, delta) => {
          const spec = EXPORT_FORMAT_SPECS[format];
          const corrupted = validBytes(format, 64);
          const at = spec.magicOffset + (index % spec.magicBytes.length);
          corrupted[at] = (corrupted[at] + delta) % 256;
          expect(
            failureCodeOf(() =>
              assertVideoArtifact(corrupted, format, EXPORT_VIDEO_MAX_BYTES),
            ),
          ).toBe(EXPORT_FAILURE_CODE.artifactInvalidFormat);
        },
      ),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("rejects one format's bytes offered as the other", () => {
    // The positive control for the offset table: an implementation that looked
    // for either signature anywhere would pass the two properties above.
    for (const format of FORMATS) {
      const other = FORMATS.find((candidate) => candidate !== format);
      expect(other).toBeDefined();
      if (other === undefined) {
        continue;
      }
      expect(
        failureCodeOf(() =>
          assertVideoArtifact(
            validBytes(other, 64),
            format,
            EXPORT_VIDEO_MAX_BYTES,
          ),
        ),
      ).toBe(EXPORT_FAILURE_CODE.artifactInvalidFormat);
    }
  });

  it("rejects a signature that is present but sits at the wrong offset", () => {
    // The other positive control for the offset table, and the one the two
    // properties above cannot supply: here the format's *own* signature really
    // is in the buffer, just not where the container puts it. An
    // implementation that searched the whole buffer — `bytes.includes(magic)`
    // — would accept these, and every other case in this file would stay
    // green while it did.
    for (const format of FORMATS) {
      const spec = EXPORT_FORMAT_SPECS[format];
      const shifted = new Uint8Array(64);
      const wrongOffset = spec.magicOffset + spec.magicBytes.length + 1;
      spec.magicBytes.forEach((byte, index) => {
        shifted[wrongOffset + index] = byte;
      });
      expect(
        failureCodeOf(() =>
          assertVideoArtifact(shifted, format, EXPORT_VIDEO_MAX_BYTES),
        ),
      ).toBe(EXPORT_FAILURE_CODE.artifactInvalidFormat);
    }
  });

  it("rejects an empty render as an invalid artifact", () => {
    for (const format of FORMATS) {
      expect(
        failureCodeOf(() =>
          assertVideoArtifact(
            new Uint8Array(0),
            format,
            EXPORT_VIDEO_MAX_BYTES,
          ),
        ),
      ).toBe(EXPORT_FAILURE_CODE.artifactInvalidFormat);
    }
  });

  it("accepts exactly the cap and rejects one byte more", () => {
    for (const format of FORMATS) {
      const atCap = validBytes(format, 64);
      expect(
        failureCodeOf(() =>
          assertVideoArtifact(atCap, format, atCap.byteLength),
        ),
      ).toBeNull();
      expect(
        failureCodeOf(() =>
          assertVideoArtifact(atCap, format, atCap.byteLength - 1),
        ),
      ).toBe(EXPORT_FAILURE_CODE.artifactTooLarge);
    }
  });

  it("reports oversize before signature, so a huge blob is not mislabelled", () => {
    for (const format of FORMATS) {
      const garbage = new Uint8Array(64);
      expect(failureCodeOf(() => assertVideoArtifact(garbage, format, 8))).toBe(
        EXPORT_FAILURE_CODE.artifactTooLarge,
      );
    }
  });
});

describe("isArtifactDownloadable", () => {
  const NOW = new Date("2026-03-04T05:06:07.000Z");
  const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

  const CASES: readonly {
    name: string;
    task: { status: string; artifactExpiresAt: Date | null } | null | undefined;
    expected: boolean;
  }[] = [
    { name: "no task", task: null, expected: false },
    { name: "undefined task", task: undefined, expected: false },
    {
      name: "succeeded, expiring one millisecond from now",
      task: { status: EXPORT_STATUS.succeeded, artifactExpiresAt: at(1) },
      expected: true,
    },
    {
      name: "succeeded, expiring exactly now",
      task: { status: EXPORT_STATUS.succeeded, artifactExpiresAt: at(0) },
      expected: false,
    },
    {
      name: "succeeded, expired one millisecond ago",
      task: { status: EXPORT_STATUS.succeeded, artifactExpiresAt: at(-1) },
      expected: false,
    },
    {
      name: "succeeded with no expiry recorded",
      task: { status: EXPORT_STATUS.succeeded, artifactExpiresAt: null },
      expected: false,
    },
    {
      name: "queued with a future expiry",
      task: { status: EXPORT_STATUS.queued, artifactExpiresAt: at(60000) },
      expected: false,
    },
    {
      name: "processing with a future expiry",
      task: { status: EXPORT_STATUS.processing, artifactExpiresAt: at(60000) },
      expected: false,
    },
    {
      name: "failed with a future expiry",
      task: { status: EXPORT_STATUS.failed, artifactExpiresAt: at(60000) },
      expected: false,
    },
    {
      name: "a status outside C-04 with a future expiry",
      task: { status: "archived", artifactExpiresAt: at(60000) },
      expected: false,
    },
  ];

  for (const { name, task, expected } of CASES) {
    it(`${name} -> ${String(expected)}`, () => {
      expect(isArtifactDownloadable({ task, now: NOW })).toBe(expected);
    });
  }
});
