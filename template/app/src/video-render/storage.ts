import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { env } from "wasp/server";
import { s3Client } from "../file-upload/s3Utils";
import type { VideoRenderFormat } from "./types";

const DOWNLOAD_URL_TTL_SECONDS = 15 * 60;

export async function uploadRenderedVideo({
  filePath,
  userId,
  renderId,
  format,
}: {
  filePath: string;
  userId: string;
  renderId: string;
  format: VideoRenderFormat;
}) {
  const extension = format.toLowerCase();
  const key = `video-renders/${userId}/${renderId}.${extension}`;
  const fileStats = await stat(filePath);

  await s3Client.send(
    new PutObjectCommand({
      Bucket: env.AWS_S3_FILES_BUCKET,
      Key: key,
      Body: createReadStream(filePath),
      ContentLength: fileStats.size,
      ContentType: getContentType(format),
    }),
  );

  return {
    key,
    fileName: `animation-${renderId}.${extension}`,
    sizeBytes: fileStats.size,
  };
}

export async function createRenderedVideoDownloadUrl({
  key,
  fileName,
  format,
}: {
  key: string;
  fileName: string;
  format: VideoRenderFormat;
}) {
  const command = new GetObjectCommand({
    Bucket: env.AWS_S3_FILES_BUCKET,
    Key: key,
    ResponseContentType: getContentType(format),
    ResponseContentDisposition: `attachment; filename="${sanitizeFileName(fileName)}"`,
  });

  return getSignedUrl(s3Client, command, {
    expiresIn: DOWNLOAD_URL_TTL_SECONDS,
  });
}

function getContentType(format: VideoRenderFormat) {
  return format === "MP4" ? "video/mp4" : "video/webm";
}

function sanitizeFileName(fileName: string) {
  return fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
}
