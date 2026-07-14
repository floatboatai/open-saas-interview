export type ClaimedRender = {
  id: string;
  animationId: string;
  attemptCount: number;
  maxAttempts: number;
  userId: string;
  html: string;
  durationMs: number;
  width: number;
  height: number;
  title: string;
};

export type RenderFiles = {
  mp4Path: string;
  webmPath: string;
  posterPath: string;
};
