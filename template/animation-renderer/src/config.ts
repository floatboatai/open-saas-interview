function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function positiveInteger(name: string, fallback: number) {
  const raw = process.env[name];
  const value = raw ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

const storageDriver = process.env.ANIMATION_STORAGE_DRIVER ?? "s3";
if (storageDriver !== "s3" && storageDriver !== "local") {
  throw new Error("ANIMATION_STORAGE_DRIVER must be s3 or local");
}

export const config = {
  databaseUrl: required("DATABASE_URL"),
  storageDriver,
  localStorageDir:
    storageDriver === "local" ? required("ANIMATION_LOCAL_STORAGE_DIR") : "",
  awsRegion: storageDriver === "s3" ? required("AWS_S3_REGION") : "",
  awsAccessKeyId:
    storageDriver === "s3" ? required("AWS_S3_IAM_ACCESS_KEY") : "",
  awsSecretAccessKey:
    storageDriver === "s3" ? required("AWS_S3_IAM_SECRET_KEY") : "",
  bucket: storageDriver === "s3" ? required("AWS_S3_FILES_BUCKET") : "",
  concurrency: positiveInteger("ANIMATION_WORKER_CONCURRENCY", 1),
  pollMs: positiveInteger("ANIMATION_WORKER_POLL_MS", 2000),
  leaseMs: positiveInteger("ANIMATION_WORKER_LEASE_MS", 120000),
  port: positiveInteger("ANIMATION_WORKER_PORT", 8080),
  ffmpegPath: process.env.FFMPEG_PATH?.trim() || "ffmpeg",
};
