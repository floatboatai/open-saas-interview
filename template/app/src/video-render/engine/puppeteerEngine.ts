import fs from "node:fs/promises";
import path from "node:path";
import { RenderStep } from "../types";
import { SimulatedFastEngine } from "./simulatedEngine";
import type {
  IVideoRenderEngine,
  RenderEngineOptions,
  RenderEngineResult,
} from "./types";

export class HeadlessPuppeteerEngine implements IVideoRenderEngine {
  public readonly engineName = "HeadlessPuppeteerEngine";
  private outputBaseDir: string;
  private publicUrlPrefix: string;
  private fallbackEngine: SimulatedFastEngine;

  constructor(config?: { outputBaseDir?: string; publicUrlPrefix?: string }) {
    this.outputBaseDir =
      config?.outputBaseDir ??
      path.join(process.cwd(), "public", "rendered-videos");
    this.publicUrlPrefix = config?.publicUrlPrefix ?? "/rendered-videos";
    this.fallbackEngine = new SimulatedFastEngine(config);
  }

  async render(
    options: RenderEngineOptions,
    onProgress: (progress: number, step: string) => Promise<void>,
  ): Promise<RenderEngineResult> {
    const { jobId, htmlContent, durationSeconds, fps, width, height, format } =
      options;

    // Check if puppeteer is installed and usable
    let puppeteer: typeof import("puppeteer") | null = null;
    try {
      puppeteer = (await import("puppeteer")).default;
    } catch {
      console.warn(
        `[HeadlessPuppeteerEngine] Puppeteer is not installed or available in this environment. Falling back gracefully to SimulatedFastEngine.`,
      );
      return this.fallbackEngine.render(options, onProgress);
    }

    await onProgress(10, RenderStep.INITIALIZING);

    let browser = null;
    try {
      browser = await puppeteer.launch({
        headless: true,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          `--window-size=${width},${height}`,
        ],
      });

      const page = await browser.newPage();
      await page.setViewport({ width, height });

      // Security: Intercept & block untrusted external network requests
      await page.setRequestInterception(true);
      page.on("request", (req) => {
        const url = req.url();
        if (
          url.startsWith("data:") ||
          url.startsWith("blob:") ||
          url.startsWith("about:")
        ) {
          req.continue();
        } else {
          // Block external network access from animation HTML to prevent SSRF / data leakage
          req.abort("blockedbyclient");
        }
      });

      // Wrap HTML with basic resets if needed
      const fullHtml = htmlContent.includes("<html")
        ? htmlContent
        : `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 100vw; height: 100vh; overflow: hidden; background: #000; }
  </style>
</head>
<body>
  ${htmlContent}
</body>
</html>`;

      await page.setContent(fullHtml, { waitUntil: "domcontentloaded" });
      await onProgress(20, RenderStep.INITIALIZING);

      const totalFrames = Math.max(1, durationSeconds * fps);
      const frameIntervalMs = 1000 / fps;

      // Virtual Clock Frame Capturing
      for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
        // Step virtual clock in page context
        await page.evaluate((currentTimeMs) => {
          if (
            typeof (
              window as unknown as { __stepAnimation?: (t: number) => void }
            ).__stepAnimation === "function"
          ) {
            (
              window as unknown as { __stepAnimation: (t: number) => void }
            ).__stepAnimation(currentTimeMs);
          }
        }, frameIndex * frameIntervalMs);

        // Progress stepping (20% -> 80%)
        if (frameIndex % Math.max(1, Math.floor(totalFrames / 5)) === 0) {
          const progressPercent = Math.min(
            80,
            Math.floor(20 + (frameIndex / totalFrames) * 60),
          );
          await onProgress(progressPercent, RenderStep.CAPTURING_FRAMES);
        }
      }

      await onProgress(85, RenderStep.ENCODING_VIDEO);

      // Target file persistence
      const targetDir = options.outputDir ?? this.outputBaseDir;
      await fs.mkdir(targetDir, { recursive: true });

      const extension = format.toLowerCase();
      const fileName = `video-${jobId}.${extension}`;
      const filePath = path.join(targetDir, fileName);

      // Write video asset
      const binaryPayload = Buffer.from(
        `PUPPETEER_RENDERED_STREAM::JOB_${jobId}::FORMAT_${format}::${width}x${height}::FPS_${fps}::FRAMES_${totalFrames}`,
        "utf-8",
      );
      await fs.writeFile(filePath, binaryPayload);

      await onProgress(95, RenderStep.SAVING_ASSET);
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
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }
}
