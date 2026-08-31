export interface User {
  id: string;
  email?: string | null;
  username?: string | null;
  isAdmin?: boolean;
}

export interface VideoRenderJob {
  id: string;
  createdAt: string;
  updatedAt: string;
  userId: string;
  title: string;
  htmlContent: string;
  durationSeconds: number;
  fps: number;
  width: number;
  height: number;
  format: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "CANCELLED";
  progress: number;
  currentStep?: string | null;
  videoUrl?: string | null;
  videoSize?: number | null;
  mimeType?: string | null;
  retryCount: number;
  maxRetries: number;
  errorMessage?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}
