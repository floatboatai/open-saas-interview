import type {
  AnimationCategory,
  AspectRatio,
  ExportFormat,
  ExportFps,
  ExportResolution,
  MotionBrief,
} from "./contract";

export type HtmlAnimationDTO = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  originalPrompt: string;
  optimizedPrompt: string;
  motionBrief: MotionBrief;
  title: string;
  summary: string;
  category: AnimationCategory;
  aspectRatio: AspectRatio;
  durationSeconds: number;
  loop: boolean;
  width: number;
  height: number;
  bodyHtml: string;
  css: string;
  javascript: string;
  accessibilityNotes: string;
  modelProvider: string;
  modelName: string;
  promptTokens: number | null;
  completionTokens: number | null;
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  requestKey: string;
  creditReserved: boolean;
  creditRefunded: boolean;
  error: string | null;
};

export type AnimationExportDTO = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  animationId: string;
  format: ExportFormat;
  resolution: ExportResolution;
  width: number;
  height: number;
  fps: ExportFps;
  loops: number;
  status:
    | "QUEUED"
    | "RENDERING"
    | "ENCODING"
    | "CANCELING"
    | "SUCCEEDED"
    | "FAILED"
    | "CANCELED";
  stage: string;
  progress: number;
  errorMessage: string | null;
  outputS3Key: string | null;
  fileSizeBytes: number | null;
  startedAt: Date | null;
  completedAt: Date | null;
  creditReserved: boolean;
  creditRefunded: boolean;
  retryOfId: string | null;
};

export type AnimationStudioData = {
  user: {
    username: string | null;
    email: string | null;
    credits: number;
    isSubscribed: boolean;
    dailyAttemptsRemaining: number;
  };
  animations: HtmlAnimationDTO[];
  exports: AnimationExportDTO[];
};

export type HtmlAnimationDetail = HtmlAnimationDTO & {
  exports: AnimationExportDTO[];
};

export type AnimationExportDownload = {
  url: string;
  requiresAuthHeaders: boolean;
  filename?: string;
};
