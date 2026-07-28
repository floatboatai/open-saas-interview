import { EXPORT_FAILURE_CODE, exportFailure } from "./videoExportFailure";
import { EXPORT_FORMAT_SPECS, type ExportFormat } from "./videoExportFormat";
import { EXPORT_STATUS } from "./videoExportStatus";

/**
 * Artifact validation and the display-side expiry predicate (C-29, C-63).
 *
 * Pure logic only — this module never holds video bytes beyond the call it is
 * validating, which is why (unlike `videoArtifactStore.ts`) the client is
 * allowed to import it.
 */

/**
 * Rejects anything that is not a plausible artifact of the requested format
 * (C-29). Both the offset and the byte pattern come from the format table:
 * WebM's magic sits at offset 0, MP4's `ftyp` at offset 4, so a single
 * "compare the file header" check would be wrong for one of them.
 *
 * @throws an error tagged for C-12's mapping — never returns a boolean, so a
 *   caller cannot forget to check the result.
 */
export function assertVideoArtifact(
  bytes: Uint8Array,
  format: ExportFormat,
  maxBytes: number,
): void {
  if (bytes.byteLength === 0) {
    throw exportFailure(
      EXPORT_FAILURE_CODE.artifactInvalidFormat,
      "The render produced no bytes.",
    );
  }
  if (bytes.byteLength > maxBytes) {
    throw exportFailure(
      EXPORT_FAILURE_CODE.artifactTooLarge,
      "The render produced more bytes than the configured maximum.",
    );
  }
  const { magicOffset, magicBytes } = EXPORT_FORMAT_SPECS[format];
  const matches = magicBytes.every(
    (expected, index) => bytes[magicOffset + index] === expected,
  );
  if (!matches) {
    throw exportFailure(
      EXPORT_FAILURE_CODE.artifactInvalidFormat,
      "The render produced bytes that do not carry the expected container signature.",
    );
  }
}

/** The task fields the expiry predicate reads. */
export interface DownloadableTaskSnapshot {
  readonly status: string;
  readonly artifactExpiresAt: Date | null;
}

/**
 * Whether the UI should offer a download for this task (C-63).
 *
 * This is a *display* predicate and a cheap pre-check, never the sole gate on
 * the download endpoint: after a server restart the row still looks fresh
 * while the in-process store is empty, and that case must end in C-17's 404.
 */
export function isArtifactDownloadable({
  task,
  now,
}: {
  task: DownloadableTaskSnapshot | null | undefined;
  now: Date;
}): boolean {
  if (!task || task.status !== EXPORT_STATUS.succeeded) {
    return false;
  }
  if (task.artifactExpiresAt === null) {
    return false;
  }
  return now.getTime() < task.artifactExpiresAt.getTime();
}
