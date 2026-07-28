/**
 * The single generator of the user-visible `failureReason` (C-12).
 *
 * Everything a user ever sees about a failed export comes from the closed
 * table below: no stack traces, no filesystem paths, no host environment, and
 * never the raw exception message. Adapters signal *which* row applies by
 * tagging their errors with a stable `exportFailureCode` property; anything
 * untagged or unrecognised maps to the "unknown" row.
 *
 * The codes are plain strings rather than imported constants because
 * `videoRender.ts` and `videoTranscode.ts` are leaf modules and may not import
 * from here (C-28). This module owns the canonical list; the two adapters
 * restate the individual code they throw.
 */

/** The exhaustive set of failure codes an adapter may tag an error with. */
export const EXPORT_FAILURE_CODE = {
  browserUnavailable: "browserUnavailable",
  transcodeUnavailable: "transcodeUnavailable",
  renderTimeout: "renderTimeout",
  transcodeFailed: "transcodeFailed",
  artifactTooLarge: "artifactTooLarge",
  artifactInvalidFormat: "artifactInvalidFormat",
  animationNotRenderable: "animationNotRenderable",
  unknown: "unknown",
} as const;

export type ExportFailureCode =
  (typeof EXPORT_FAILURE_CODE)[keyof typeof EXPORT_FAILURE_CODE];

/**
 * The closed enumeration of user-facing failure messages.
 *
 * The "browser unavailable" row repeats the install command verbatim because
 * that is the one failure the reader can act on themselves (C-43).
 */
export const EXPORT_FAILURE_REASON: {
  readonly [K in ExportFailureCode]: string;
} = {
  [EXPORT_FAILURE_CODE.browserUnavailable]:
    "Video export needs the Chromium browser binary, which is not installed. Run: npx playwright install chromium",
  [EXPORT_FAILURE_CODE.transcodeUnavailable]:
    "The video converter could not be started, so this export could not be produced.",
  [EXPORT_FAILURE_CODE.renderTimeout]:
    "Rendering this animation took too long and was stopped.",
  [EXPORT_FAILURE_CODE.transcodeFailed]:
    "Converting the recorded video failed.",
  [EXPORT_FAILURE_CODE.artifactTooLarge]:
    "The exported video came out larger than the allowed maximum.",
  [EXPORT_FAILURE_CODE.artifactInvalidFormat]:
    "The exported video did not have the expected format.",
  [EXPORT_FAILURE_CODE.animationNotRenderable]:
    "This animation could not be rendered.",
  [EXPORT_FAILURE_CODE.unknown]: "The export failed for an unknown reason.",
};

/** Builds an error carrying a code this module knows how to map. */
export function exportFailure(
  code: ExportFailureCode,
  message: string,
): Error & { exportFailureCode: ExportFailureCode } {
  return Object.assign(new Error(message), { exportFailureCode: code });
}

function readFailureCode(error: unknown): ExportFailureCode {
  if (error === null || typeof error !== "object") {
    return EXPORT_FAILURE_CODE.unknown;
  }
  const code = (error as { exportFailureCode?: unknown }).exportFailureCode;
  // `hasOwnProperty`, not `in`: `in` also walks the prototype chain, so a value
  // tagged `"toString"` or `"constructor"` would "match" and the lookup would
  // hand back a function instead of one of the eight messages.
  return typeof code === "string" &&
    Object.prototype.hasOwnProperty.call(EXPORT_FAILURE_REASON, code)
    ? (code as ExportFailureCode)
    : EXPORT_FAILURE_CODE.unknown;
}

/**
 * Maps an arbitrary thrown value to one of the eight fixed messages.
 *
 * Total by construction: an input that is not a tagged error yields the
 * "unknown" row, so the output is always drawn from the closed enumeration.
 *
 * The wording avoids "<colon> any", which G-GUARD (3) reads as an `any`
 * annotation; the gate is a text gate and prose is not exempt from it.
 */
export function toReadableFailureReason(error: unknown): string {
  return EXPORT_FAILURE_REASON[readFailureCode(error)];
}
