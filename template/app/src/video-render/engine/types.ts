export interface RenderEngineOptions {
  jobId: string;
  htmlContent: string;
  durationSeconds: number;
  fps: number;
  width: number;
  height: number;
  format: "MP4" | "WEBM";
  outputDir?: string;
}

export interface RenderEngineResult {
  filePath: string;
  videoUrl: string;
  videoSize: number;
  mimeType: string;
  durationSeconds: number;
  frameCount: number;
}

export interface IVideoRenderEngine {
  readonly engineName: string;
  render(
    options: RenderEngineOptions,
    onProgress: (progress: number, step: string) => Promise<void>,
  ): Promise<RenderEngineResult>;
}
