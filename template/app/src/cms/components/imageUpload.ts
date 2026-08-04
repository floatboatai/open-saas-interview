import { addFileToDb, createFileUploadUrl } from "wasp/client/operations";
import {
  uploadFileWithProgress,
  validateFile,
  type FileWithValidType,
} from "../../file-upload/fileUploading";

const CMS_IMAGE_TYPES = ["image/jpeg", "image/png"] as const;
const MAX_DIMENSION_PX = 1600;
const JPEG_QUALITY = 0.82;

function isCmsImageType(type: string): type is (typeof CMS_IMAGE_TYPES)[number] {
  return (CMS_IMAGE_TYPES as readonly string[]).includes(type);
}

/**
 * Client-side resize/re-encode so large phone-camera photos don't get
 * uploaded at full size, satisfying the "自动压缩" NFR without a server-side
 * image-processing dependency (this sandbox couldn't install/test a native
 * binary like sharp, and a canvas-based resize needs no new dependency at
 * all). Falls back to the original file if the browser can't decode it.
 */
async function compressImage(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(bitmap.width, bitmap.height));
    if (scale >= 1) {
      bitmap.close();
      return file;
    }

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY),
    );
    if (!blob) return file;

    return new File([blob], file.name.replace(/\.\w+$/, ".jpg"), {
      type: "image/jpeg",
    });
  } catch {
    return file;
  }
}

/**
 * Cover/content images need a STABLE, PUBLIC url — unlike the private,
 * hour-long signed download URLs the rest of the app uses for user files
 * (see src/file-upload/s3Utils.ts) — because they're embedded in published
 * blog pages, the sitemap, and OG/Twitter meta that never re-fetch a fresh
 * signed URL. REACT_APP_AWS_S3_PUBLIC_BASE_URL must point at a bucket (or a
 * CDN in front of one) configured for public read — see .env.client.example.
 */
function buildPublicImageUrl(s3Key: string): string {
  const base = import.meta.env.REACT_APP_AWS_S3_PUBLIC_BASE_URL;
  return `${base}/${s3Key}`;
}

export async function uploadCmsImage(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<string> {
  if (!isCmsImageType(file.type)) {
    throw new Error("仅支持 JPEG / PNG 格式的图片");
  }

  const compressed = await compressImage(file);
  const validated: FileWithValidType = validateFile(compressed);

  const { s3UploadUrl, s3UploadFields, s3Key } = await createFileUploadUrl({
    fileName: validated.name,
    fileType: validated.type,
  });

  await uploadFileWithProgress({
    file: validated,
    s3UploadUrl,
    s3UploadFields,
    setUploadProgressPercent: (percent) => onProgress?.(percent),
  });

  await addFileToDb({
    s3Key,
    fileType: validated.type,
    fileName: validated.name,
  });

  return buildPublicImageUrl(s3Key);
}
