import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createReadStream } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import * as path from "node:path";
import { config } from "./config.js";
import type { ClaimedRender, RenderFiles } from "./types.js";

const s3 =
  config.storageDriver === "s3"
    ? new S3Client({
        region: config.awsRegion,
        credentials: {
          accessKeyId: config.awsAccessKeyId,
          secretAccessKey: config.awsSecretAccessKey,
        },
      })
    : null;

async function upload(path: string, key: string, contentType: string) {
  if (!s3) throw new Error("S3 storage is not enabled");
  await s3.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: createReadStream(path),
      ContentType: contentType,
      CacheControl: "private, max-age=31536000, immutable",
    }),
  );
  return key;
}

async function saveLocally(sourcePath: string, key: string) {
  const relativePath = key.slice("local/".length);
  const destination = path.resolve(config.localStorageDir, relativePath);
  const root = path.resolve(config.localStorageDir);
  if (!destination.startsWith(`${root}${path.sep}`)) {
    throw new Error("Invalid local animation storage key");
  }
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(sourcePath, destination);
  return key;
}

export async function uploadRenderFiles(
  render: ClaimedRender,
  files: RenderFiles,
) {
  const prefix = `animations/${render.userId}/${render.animationId}/${render.id}`;
  if (config.storageDriver === "local") {
    const localPrefix = `local/${prefix}`;
    const [mp4S3Key, webmS3Key, posterS3Key] = await Promise.all([
      saveLocally(files.mp4Path, `${localPrefix}.mp4`),
      saveLocally(files.webmPath, `${localPrefix}.webm`),
      saveLocally(files.posterPath, `${localPrefix}.png`),
    ]);
    return { mp4S3Key, webmS3Key, posterS3Key };
  }
  const [mp4S3Key, webmS3Key, posterS3Key] = await Promise.all([
    upload(files.mp4Path, `${prefix}.mp4`, "video/mp4"),
    upload(files.webmPath, `${prefix}.webm`, "video/webm"),
    upload(files.posterPath, `${prefix}.png`, "image/png"),
  ]);
  return { mp4S3Key, webmS3Key, posterS3Key };
}
