import { S3Client } from "@aws-sdk/client-s3";
import { getAgentRuntimeConfig } from "./config";
import {
  LocalVideoObjectStore,
  S3VideoObjectStore,
  type VideoObjectStore,
} from "./video-storage";

/** Creates the server-configured private object store adapter. */
export function createConfiguredVideoObjectStore(): VideoObjectStore {
  const config = getAgentRuntimeConfig();
  if (config.videoStorageMode === "s3") {
    if (!config.videoS3Bucket) {
      throw new Error("AI_VIDEO_S3_BUCKET is required in S3 storage mode");
    }
    return new S3VideoObjectStore(
      new S3Client({}),
      config.videoS3Bucket,
      config.videoS3Prefix,
    );
  }
  return new LocalVideoObjectStore(config.videoLocalStorageDir);
}
