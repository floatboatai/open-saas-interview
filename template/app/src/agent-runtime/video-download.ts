import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { DownloadAnimationVideo } from "wasp/server/api";
import {
  getOwnedVideoAssetDownload,
  verifyAnimationVideoDownloadToken,
} from "./video-runtime";

/** Streams or redirects one authorized video asset download. */
export const downloadAnimationVideo: DownloadAnimationVideo = async (
  request,
  response,
) => {
  if (request.method === "OPTIONS") return response.status(204).send();
  if (request.method !== "GET") {
    return response.status(405).json({ error: "Method not allowed" });
  }
  const assetId = request.params.assetId;
  if (typeof assetId !== "string") {
    return response.status(400).json({ error: "Video asset id is required" });
  }
  try {
    const token =
      typeof request.query.token === "string" ? request.query.token : "";
    const userId = verifyAnimationVideoDownloadToken(assetId, token);
    const { asset, target } = await getOwnedVideoAssetDownload(assetId, userId);
    if (target.kind === "redirect") return response.redirect(302, target.url);
    const extension = asset.format.toLowerCase();
    response.type(asset.mimeType);
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="animation-${assetId}.${extension}"`,
    );
    await pipeline(createReadStream(target.path), response);
    return response;
  } catch (error) {
    if (response.headersSent) {
      response.destroy(error instanceof Error ? error : undefined);
      return response;
    }
    const statusCode = getHttpStatus(error);
    return response.status(statusCode).json({
      error: error instanceof Error ? error.message : "Video download failed",
    });
  }
};

/** Reads Wasp HttpError status without exposing arbitrary exception fields. */
function getHttpStatus(error: unknown): number {
  if (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
  ) {
    return error.statusCode;
  }
  return 500;
}
