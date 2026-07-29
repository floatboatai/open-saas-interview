/**
 * Canonical export formats and their per-format specs (C-56, C-58).
 *
 * This is the only module in `src/ai-animation/` allowed to contain the
 * `"webm"` / `"mp4"` literals. Every format-dependent decision — artifact
 * validation (C-29), download response headers (C-33) and whether the recorded
 * bytes go through ffmpeg at all (C-59) — is a lookup in `EXPORT_FORMAT_SPECS`
 * rather than a branch on `format`, so adding a format is a table entry and
 * never a new code path.
 */

/** The exhaustive set of legal export formats. */
export const EXPORT_FORMATS = {
  webm: "webm",
  mp4: "mp4",
} as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[keyof typeof EXPORT_FORMATS];

/** Type guard used by `requestVideoExport` to validate the request (C-57). */
export function isExportFormat(value: unknown): value is ExportFormat {
  return (
    typeof value === "string" &&
    Object.values(EXPORT_FORMATS).includes(value as ExportFormat)
  );
}

export interface ExportFormatSpec {
  /** `Content-Type` of a successful download (C-33). */
  readonly mimeType: string;
  /** Extension used in the `Content-Disposition` filename (C-33). */
  readonly fileExtension: string;
  /** Byte offset the container's magic bytes start at (C-29). */
  readonly magicOffset: number;
  /** Container magic bytes expected at `magicOffset` (C-29). */
  readonly magicBytes: readonly number[];
  /**
   * ffmpeg arguments placed between the input and output paths, or `null` when
   * the recorded bytes are already the final artifact (C-59). The transcoder
   * holds no ffmpeg constants of its own — everything it runs comes from here.
   */
  readonly ffmpegArgs: readonly string[] | null;
}

/**
 * The single source of truth for per-format behaviour.
 *
 * `webm` is what `browserContext.recordVideo` produces, so it needs no
 * transcoding at all. `mp4` reuses the very same recorded bytes and runs the
 * argument sequence measured end-to-end in the design document's experiment
 * E-H (H.264 / yuv420p, faststart, audio dropped).
 */
export const EXPORT_FORMAT_SPECS: {
  readonly [K in ExportFormat]: ExportFormatSpec;
} = {
  [EXPORT_FORMATS.webm]: {
    mimeType: "video/webm",
    fileExtension: "webm",
    magicOffset: 0,
    magicBytes: [0x1a, 0x45, 0xdf, 0xa3],
    ffmpegArgs: null,
  },
  [EXPORT_FORMATS.mp4]: {
    mimeType: "video/mp4",
    fileExtension: "mp4",
    magicOffset: 4,
    magicBytes: [0x66, 0x74, 0x79, 0x70],
    ffmpegArgs: [
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-an",
    ],
  },
};
