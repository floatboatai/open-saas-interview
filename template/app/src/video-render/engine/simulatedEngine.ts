import fs from "node:fs/promises";
import path from "node:path";
import { RenderStep } from "../types";
import type {
  IVideoRenderEngine,
  RenderEngineOptions,
  RenderEngineResult,
} from "./types";

export interface SimulatedEngineConfig {
  stepDelayMs?: number;
  outputBaseDir?: string;
  publicUrlPrefix?: string;
}

export class SimulatedFastEngine implements IVideoRenderEngine {
  public readonly engineName = "SimulatedFastEngine";
  private stepDelayMs: number;
  private outputBaseDir: string;
  private publicUrlPrefix: string;

  constructor(config?: SimulatedEngineConfig) {
    this.stepDelayMs = config?.stepDelayMs ?? 50;
    this.outputBaseDir =
      config?.outputBaseDir ??
      path.join(process.cwd(), "public", "rendered-videos");
    this.publicUrlPrefix = config?.publicUrlPrefix ?? "/rendered-videos";
  }

  private async sleep(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async render(
    options: RenderEngineOptions,
    onProgress: (progress: number, step: string) => Promise<void>,
  ): Promise<RenderEngineResult> {
    const { jobId, htmlContent, durationSeconds, fps, format } = options;

    // Testability: Deliberate error triggers for automated resilience testing
    if (htmlContent.includes("<!-- TRIGGER_FATAL_ERROR -->")) {
      throw new Error("FATAL_SYNTAX_ERROR: Malformed HTML content encountered");
    }
    if (htmlContent.includes("<!-- TRIGGER_TRANSIENT_CRASH -->")) {
      throw new Error(
        "TRANSIENT_OOM_CRASH: Headless browser tab ran out of memory",
      );
    }

    // Step 1: Initializing environment
    await onProgress(15, RenderStep.INITIALIZING);
    await this.sleep(this.stepDelayMs);

    // Step 2: Simulating frame capture
    const totalFrames = durationSeconds * fps;
    const progressCheckpoints = [30, 50, 70, 85];
    for (const progress of progressCheckpoints) {
      await onProgress(progress, RenderStep.CAPTURING_FRAMES);
      await this.sleep(this.stepDelayMs);
    }

    // Step 3: Simulating video encoding
    await onProgress(90, RenderStep.ENCODING_VIDEO);
    await this.sleep(this.stepDelayMs);

    // Step 4: Asset Persistence
    await onProgress(95, RenderStep.SAVING_ASSET);
    const targetDir = options.outputDir ?? this.outputBaseDir;
    await fs.mkdir(targetDir, { recursive: true });

    const extension = format.toLowerCase();
    const fileName = `video-${jobId}.${extension}`;
    const filePath = path.join(targetDir, fileName);

    // Write a valid sample media placeholder file buffer (with standard container bytes)
    const dummyVideoPayload = Buffer.from(
      `RENDERED_VIDEO_STREAM::JOB_${jobId}::FORMAT_${format}::DURATION_${durationSeconds}s::FPS_${fps}::FRAMES_${totalFrames}`,
      "utf-8",
    );
    await fs.writeFile(filePath, dummyVideoPayload);

    const stats = await fs.stat(filePath);
    const videoUrl = `${this.publicUrlPrefix}/${fileName}`;
    const mimeType = format === "MP4" ? "video/mp4" : "video/webm";

    await onProgress(100, RenderStep.SAVING_ASSET);

    return {
      filePath,
      videoUrl,
      videoSize: stats.size,
      mimeType,
      durationSeconds,
      frameCount: totalFrames,
    };
  }
}
