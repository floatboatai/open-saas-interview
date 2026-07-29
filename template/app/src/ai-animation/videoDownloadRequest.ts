import { api, handleApiError } from "wasp/client/api";
import { EXPORT_FORMAT_SPECS, type ExportFormat } from "./videoExportFormat";

/**
 * Fetches a finished export and hands it to the browser as a file (C-34).
 *
 * The download deliberately goes through Wasp's `api` (ky) instance rather
 * than an `<a href>` or `window.open` pointing at the endpoint: those are
 * plain browser navigations and carry no `Authorization` header, so they would
 * always come back 401. The bytes therefore arrive as a Blob here, and the
 * anchor below points at an object URL for that Blob — never at the endpoint.
 *
 * The same-shaped precedent for calling the endpoint directly through `api` is
 * `generationRequest.ts:1`.
 */
export async function downloadVideoExport({
  taskId,
  format,
}: {
  taskId: string;
  format: ExportFormat;
}): Promise<void> {
  let blob: Blob;
  try {
    blob = await api.get(`/video-export/${taskId}/download`).blob();
  } catch (error) {
    throw handleApiError(error);
  }

  triggerBlobDownload(
    blob,
    `animation-${taskId}.${EXPORT_FORMAT_SPECS[format].fileExtension}`,
  );
}

/**
 * The DOM half of a download: an object URL is the only way to make the
 * browser save bytes the page already holds. The URL is revoked immediately —
 * the click has already handed the Blob to the download manager by then, and
 * leaving it alive would pin the whole video in memory for the page's
 * lifetime.
 */
function triggerBlobDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.click();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
