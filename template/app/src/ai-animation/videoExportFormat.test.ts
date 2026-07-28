import { describe, expect, it } from "vitest";
import {
  EXPORT_FORMAT_SPECS,
  EXPORT_FORMATS,
  isExportFormat,
} from "./videoExportFormat";

/**
 * The format table (C-56, C-57, C-58, C-59).
 *
 * The point of the table is that adding a format is a table entry and never a
 * new code path, so the assertions are about the table's *shape*: every format
 * has a spec, every spec has exactly the five documented fields, and no two
 * formats share a signature. A spec that silently lost a field would otherwise
 * only show up as a wrong `Content-Type` in a browser download.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`. The two
 * pinning cases at the end of this file were added because that proof caught
 * them missing: shape assertions alone stayed green when MP4's `magicOffset`
 * was flattened to zero and when an ffmpeg argument pair was dropped.
 */

const SPEC_FIELDS = [
  "ffmpegArgs",
  "fileExtension",
  "magicBytes",
  "magicOffset",
  "mimeType",
];

describe("isExportFormat", () => {
  const CASES: readonly { name: string; value: unknown; expected: boolean }[] =
    [
      { name: '"webm"', value: EXPORT_FORMATS.webm, expected: true },
      { name: '"mp4"', value: EXPORT_FORMATS.mp4, expected: true },
      { name: '"WEBM"', value: "WEBM", expected: false },
      { name: '"mp4 "', value: "mp4 ", expected: false },
      { name: '"gif"', value: "gif", expected: false },
      { name: "the empty string", value: "", expected: false },
      { name: "null", value: null, expected: false },
      { name: "undefined", value: undefined, expected: false },
      { name: "a number", value: 4, expected: false },
      { name: "an object", value: { format: "webm" }, expected: false },
      { name: "an array", value: ["webm"], expected: false },
      // `in`-style membership would let these through.
      { name: '"toString"', value: "toString", expected: false },
      { name: '"constructor"', value: "constructor", expected: false },
    ];

  for (const { name, value, expected } of CASES) {
    it(`${name} -> ${String(expected)}`, () => {
      expect(isExportFormat(value)).toBe(expected);
    });
  }

  it("accepts every canonical format and nothing else", () => {
    for (const format of Object.values(EXPORT_FORMATS)) {
      expect(isExportFormat(format)).toBe(true);
    }
  });
});

describe("EXPORT_FORMAT_SPECS", () => {
  const formats = Object.values(EXPORT_FORMATS);

  it("is keyed by exactly the canonical format set (C-56)", () => {
    expect(Object.keys(EXPORT_FORMAT_SPECS).sort()).toEqual(
      [...formats].sort(),
    );
    // The map's keys and values agree, so `EXPORT_FORMATS.webm` cannot drift
    // away from the string it is used as.
    for (const [key, value] of Object.entries(EXPORT_FORMATS)) {
      expect(key).toBe(value);
    }
  });

  for (const format of formats) {
    const spec = EXPORT_FORMAT_SPECS[format];

    it(`${format}'s spec carries exactly the five documented fields`, () => {
      expect(Object.keys(spec).sort()).toEqual(SPEC_FIELDS);
    });

    it(`${format}'s spec is internally consistent`, () => {
      expect(spec.mimeType).toBe(`video/${format}`);
      expect(spec.fileExtension).toBe(format);
      expect(Number.isInteger(spec.magicOffset)).toBe(true);
      expect(spec.magicOffset).toBeGreaterThanOrEqual(0);
      expect(spec.magicBytes.length).toBeGreaterThan(0);
      for (const byte of spec.magicBytes) {
        expect(Number.isInteger(byte)).toBe(true);
        expect(byte).toBeGreaterThanOrEqual(0);
        expect(byte).toBeLessThanOrEqual(255);
      }
    });

    it(`${format}'s ffmpeg arguments name no input or output path`, () => {
      // C-59: the transcoder supplies both paths itself; a path smuggled into
      // the argument list would be written wherever ffmpeg happened to run.
      if (spec.ffmpegArgs === null) {
        return;
      }
      for (const argument of spec.ffmpegArgs) {
        expect(argument).not.toContain("/");
        expect(argument).not.toContain("\\");
      }
      expect(spec.ffmpegArgs).not.toContain("-i");
    });
  }

  it("carries the container signatures C-29 measured, offset included", () => {
    // Pinned to the clause rather than to each other: "the two differ" and
    // "the offset is a non-negative integer" both stay true if MP4's offset is
    // flattened to 0, and the only thing that would notice is a real MP4
    // failing validation in production.
    expect(EXPORT_FORMAT_SPECS[EXPORT_FORMATS.webm].magicOffset).toBe(0);
    expect(EXPORT_FORMAT_SPECS[EXPORT_FORMATS.webm].magicBytes).toEqual([
      0x1a, 0x45, 0xdf, 0xa3,
    ]);
    expect(EXPORT_FORMAT_SPECS[EXPORT_FORMATS.mp4].magicOffset).toBe(4);
    expect(EXPORT_FORMAT_SPECS[EXPORT_FORMATS.mp4].magicBytes).toEqual([
      0x66, 0x74, 0x79, 0x70,
    ]);
  });

  it("runs exactly the ffmpeg argument sequence E-H measured", () => {
    // C-58 defers to experiment E-H for this list, and each pair earns its
    // place: `-pix_fmt yuv420p` for players that reject 4:4:4, `-movflags
    // +faststart` so the file streams before it has fully downloaded, `-an`
    // because the recording carries no audio. Dropping a pair still produces
    // an MP4, so nothing else in this file would go red.
    expect(EXPORT_FORMAT_SPECS[EXPORT_FORMATS.mp4].ffmpegArgs).toEqual([
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-an",
    ]);
  });

  it("gives the two formats different signatures", () => {
    const signatures = formats.map((format) => {
      const spec = EXPORT_FORMAT_SPECS[format];
      return `${spec.magicOffset}:${spec.magicBytes.join(",")}`;
    });
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it("skips ffmpeg for exactly the format the recorder already produces", () => {
    // WebM comes straight out of `browserContext.recordVideo`, so it is the one
    // format with no transcode step; everything else must have one.
    const passthrough = formats.filter(
      (format) => EXPORT_FORMAT_SPECS[format].ffmpegArgs === null,
    );
    expect(passthrough).toEqual([EXPORT_FORMATS.webm]);
    expect(EXPORT_FORMAT_SPECS[EXPORT_FORMATS.mp4].ffmpegArgs).not.toBeNull();
  });
});
