export type VideoRenderFormat = "MP4" | "WEBM";

export type VideoRenderStatus =
  | "QUEUED"
  | "RENDERING"
  | "ENCODING"
  | "UPLOADING"
  | "RETRYING"
  | "SUCCEEDED"
  | "FAILED";

export type VideoRenderListItem = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  format: VideoRenderFormat;
  status: VideoRenderStatus;
  progress: number;
  attempt: number;
  maxAttempts: number;
  durationSeconds: number;
  width: number;
  height: number;
  outputFileName: string | null;
  outputSizeBytes: number | null;
  error: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
};

export type CreateVideoRenderResult = {
  id: string;
  status: VideoRenderStatus;
};
