export class FfmpegError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FfmpegError";
  }
}

export class BrowserRenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserRenderError";
  }
}

export function publicRenderError(error: unknown) {
  if (error instanceof FfmpegError) {
    return { code: "FFMPEG_FAILED", message: "Video encoding failed" };
  }
  if (error instanceof BrowserRenderError) {
    return { code: "BROWSER_FAILED", message: "Browser rendering failed" };
  }
  const text = error instanceof Error ? error.message : String(error);
  if (/s3|upload|bucket|credentials/i.test(text)) {
    return { code: "UPLOAD_FAILED", message: "Video upload failed" };
  }
  if (/timeout/i.test(text)) {
    return { code: "RENDER_TIMEOUT", message: "Animation rendering timed out" };
  }
  return { code: "RENDER_FAILED", message: "Animation rendering failed" };
}
