import { copyFile, mkdir, stat, unlink } from "node:fs/promises";
import * as path from "node:path";
import { env } from "wasp/server";
import { uploadFileToS3 } from "../file-upload/s3Utils";

export type StoreExportResult = {
  storageKey: string;
  fileSizeBytes: number;
};

export async function storeAnimationExport({
  sourceFilePath,
  userId,
  exportId,
  format,
}: {
  sourceFilePath: string;
  userId: string;
  exportId: string;
  format: "MP4" | "WEBM";
}): Promise<StoreExportResult> {
  const storageKey = getAnimationExportStorageKey({
    userId,
    exportId,
    format,
  });

  if (env.ANIMATION_EXPORT_STORAGE === "s3") {
    await uploadFileToS3({
      s3Key: storageKey,
      filePath: sourceFilePath,
      contentType: format === "MP4" ? "video/mp4" : "video/webm",
    });
  } else {
    const destinationPath = getLocalAnimationExportPath(storageKey);
    await mkdir(path.dirname(destinationPath), { recursive: true });
    await copyFile(sourceFilePath, destinationPath);
  }

  const fileStats = await stat(sourceFilePath);
  return {
    storageKey,
    fileSizeBytes: fileStats.size,
  };
}

export function getAnimationExportStorageKey({
  userId,
  exportId,
  format,
}: {
  userId: string;
  exportId: string;
  format: "MP4" | "WEBM";
}) {
  return `animations/${userId}/exports/${exportId}.${format.toLowerCase()}`;
}

export function getLocalAnimationExportPath(storageKey: string) {
  if (
    storageKey.includes("..") ||
    path.isAbsolute(storageKey) ||
    !storageKey.startsWith("animations/")
  ) {
    throw new Error("Invalid animation export storage key");
  }

  return path.join(getLocalAnimationExportRoot(), storageKey);
}

export async function deleteAnimationExport(storageKey: string) {
  if (env.ANIMATION_EXPORT_STORAGE === "s3") {
    const { deleteFileFromS3 } = await import("../file-upload/s3Utils");
    await deleteFileFromS3({ s3Key: storageKey });
    return;
  }

  await unlink(getLocalAnimationExportPath(storageKey)).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  });
}

function getLocalAnimationExportRoot() {
  if (env.ANIMATION_EXPORT_LOCAL_DIR) {
    return path.resolve(env.ANIMATION_EXPORT_LOCAL_DIR);
  }

  // The generated server runs from template/app/.wasp/out/server in development.
  return path.resolve(process.cwd(), "../../../.animation-exports");
}
