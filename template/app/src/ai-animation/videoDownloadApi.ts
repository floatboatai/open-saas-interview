import { type MiddlewareConfigFn } from "wasp/server";
import { type DownloadVideoExport } from "wasp/server/api";
import { isArtifactDownloadable } from "./videoArtifact";
import { artifactStore } from "./videoArtifactStore";
import { EXPORT_FORMAT_SPECS } from "./videoExportFormat";
import { ownedExportTaskArgs } from "./videoExportOwnership";

/**
 * The download endpoint for a finished export (C-17, C-32, C-33).
 *
 * Every way this can go wrong ends in the *same* 404 with the same body: a
 * missing task, somebody else's task, a task that has not succeeded, and an
 * artifact the store no longer holds are indistinguishable from outside. That
 * uniformity is the point — a different status or message for "not yours"
 * would turn this endpoint into an oracle for which task ids exist.
 *
 * The store, not the task row, is the authority on availability (C-63). The
 * row can say `succeeded` with an expiry still in the future while the process
 * that produced the bytes has since restarted; `isArtifactDownloadable` is
 * only a cheap pre-check, and the store lookup below is what actually decides.
 */

/**
 * Custom APIs do not get Wasp's default middleware the way operations do, so
 * without this namespace hook the browser's CORS preflight for the download
 * fetch (it carries an Authorization header) is answered with no
 * Access-Control-Allow-Origin and the request never leaves the client.
 * Returning the default config unchanged is exactly what enables CORS here.
 */
export const videoExportNamespaceMiddleware: MiddlewareConfigFn = (config) =>
  config;

const NOT_FOUND_BODY = { message: "Export not found" };

export const downloadVideoExport: DownloadVideoExport<{
  taskId: string;
}> = async (req, res, context) => {
  if (!context.user) {
    res.status(401).json({ message: "Not authorized" });
    return;
  }

  const { taskId } = req.params;
  const now = new Date();

  const task = await context.entities.VideoExportTask.findFirst(
    ownedExportTaskArgs(context.user.id, taskId),
  );
  if (!isArtifactDownloadable({ task, now })) {
    res.status(404).json(NOT_FOUND_BODY);
    return;
  }

  const artifact = artifactStore.get({ taskId, now });
  if (artifact === null) {
    res.status(404).json(NOT_FOUND_BODY);
    return;
  }

  // Both format-dependent header values come from the one format table, so a
  // new format cannot be half-supported here (C-33, C-58).
  res.setHeader("Content-Type", EXPORT_FORMAT_SPECS[artifact.format].mimeType);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="animation-${taskId}.${EXPORT_FORMAT_SPECS[artifact.format].fileExtension}"`,
  );
  // The bytes are private to one user and expire on their own schedule; no
  // cache anywhere on the way out may keep a copy.
  res.setHeader("Cache-Control", "private, no-store");
  res.status(200).send(Buffer.from(artifact.bytes));
};
