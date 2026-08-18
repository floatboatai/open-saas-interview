import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import type { ExportFormat, GeneratedArtifact } from "./contract";
import { buildSafeAnimationDocument } from "./safeDocument";

const execFileAsync = promisify(execFile);
let rendererChain: Promise<unknown> = Promise.resolve();

export type RenderProgress = {
  stage: "RENDERING" | "ENCODING";
  progress: number;
};

export type RenderAnimationVideoOptions = {
  exportId: string;
  format: ExportFormat;
  animation: Pick<
    GeneratedArtifact,
    "bodyHtml" | "css" | "javascript" | "title"
  > & {
    width: number;
    height: number;
    durationSeconds: number;
  };
  exportWidth: number;
  exportHeight: number;
  fps: number;
  loops: number;
  workDir?: string;
  onProgress?: (progress: RenderProgress) => void | Promise<void>;
  shouldCancel?: () => Promise<boolean>;
};

export class AnimationExportCanceledError extends Error {
  constructor() {
    super("Animation export was canceled");
    this.name = "AnimationExportCanceledError";
  }
}

export async function renderAnimationVideo(
  options: RenderAnimationVideoOptions,
): Promise<{ filePath: string; fileSizeBytes: number }> {
  const run = rendererChain.then(
    () => renderWithoutConcurrency(options),
    () => renderWithoutConcurrency(options),
  );

  rendererChain = run.catch(() => undefined);
  return run;
}

async function renderWithoutConcurrency(
  options: RenderAnimationVideoOptions,
): Promise<{ filePath: string; fileSizeBytes: number }> {
  const workDir =
    options.workDir ??
    (await mkdtemp(path.join(tmpdir(), "animation-export-")));
  let recordingPath: string | null = null;

  try {
    await throwIfCanceled(options);
    options.onProgress?.({ stage: "RENDERING", progress: 5 });
    recordingPath = await recordAnimation(options, workDir);
    await throwIfCanceled(options);

    options.onProgress?.({ stage: "ENCODING", progress: 65 });
    const outputPath = await encodeRecording(options, recordingPath, workDir);
    const fileStats = await stat(outputPath);
    options.onProgress?.({ stage: "ENCODING", progress: 95 });

    return {
      filePath: outputPath,
      fileSizeBytes: fileStats.size,
    };
  } finally {
    if (!options.workDir) {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}

async function recordAnimation(
  options: RenderAnimationVideoOptions,
  workDir: string,
): Promise<string> {
  const { animation } = options;
  const document = buildSafeAnimationDocument(
    {
      bodyHtml: animation.bodyHtml,
      css: animation.css,
      javascript: animation.javascript,
      title: animation.title,
    } as GeneratedArtifact,
    {
      width: animation.width,
      height: animation.height,
      durationSeconds: animation.durationSeconds,
    },
  );

  const browser = await chromium.launch({ headless: true });
  const browserContext = await browser.newContext({
    viewport: {
      width: animation.width,
      height: animation.height,
    },
    deviceScaleFactor: 1,
    reducedMotion: "no-preference",
    recordVideo: {
      dir: workDir,
      size: {
        width: animation.width,
        height: animation.height,
      },
    },
  });

  try {
    await browserContext.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "http:" || url.protocol === "https:") {
        return route.abort();
      }
      return route.continue();
    });

    const page = await browserContext.newPage();
    const video = page.video();
    if (!video) {
      throw new Error("Chromium did not start video recording");
    }

    await page.setContent(document, { waitUntil: "load" });
    options.onProgress?.({ stage: "RENDERING", progress: 25 });

    const recordingMs = animation.durationSeconds * options.loops * 1000 + 500;
    let elapsedMs = 0;
    while (elapsedMs < recordingMs) {
      const waitMs = Math.min(250, recordingMs - elapsedMs);
      await page.waitForTimeout(waitMs);
      elapsedMs += waitMs;
      await throwIfCanceled(options);
      options.onProgress?.({
        stage: "RENDERING",
        progress: 25 + Math.floor((elapsedMs / recordingMs) * 35),
      });
    }

    await browserContext.close();
    const filePath = await video.path();
    if (!filePath) {
      throw new Error("Chromium did not produce a recording");
    }
    return filePath;
  } finally {
    if (browserContext) {
      await browserContext.close();
    }
    await browser.close();
  }
}

async function encodeRecording(
  options: RenderAnimationVideoOptions,
  recordingPath: string,
  workDir: string,
): Promise<string> {
  const outputPath = path.join(
    workDir,
    `${options.exportId}.${options.format.toLowerCase()}`,
  );
  const needsScale =
    options.animation.width !== options.exportWidth ||
    options.animation.height !== options.exportHeight;

  if (options.format === "WEBM" && !needsScale) {
    await copyRecording(recordingPath, outputPath);
    return outputPath;
  }

  const codecArgs =
    options.format === "MP4"
      ? ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
      : ["-c:v", "libvpx", "-crf", "10", "-b:v", "0"];

  await runFfmpeg(options, [
    "-y",
    "-i",
    recordingPath,
    "-an",
    "-r",
    String(options.fps),
    "-vf",
    `scale=${options.exportWidth}:${options.exportHeight}`,
    ...codecArgs,
    outputPath,
  ]);

  return outputPath;
}

async function copyRecording(from: string, to: string) {
  const { copyFile } = await import("node:fs/promises");
  await copyFile(from, to);
}

async function runFfmpeg(options: RenderAnimationVideoOptions, args: string[]) {
  const ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg";
  const controller = new AbortController();
  const cancelCheck = setInterval(() => {
    void options.shouldCancel?.().then((canceled) => {
      if (canceled) {
        controller.abort();
      }
    });
  }, 500);

  try {
    await execFileAsync(ffmpegPath, args, {
      signal: controller.signal,
      windowsHide: true,
    });
  } finally {
    clearInterval(cancelCheck);
  }
}

async function throwIfCanceled(options: RenderAnimationVideoOptions) {
  if (await options.shouldCancel?.()) {
    throw new AnimationExportCanceledError();
  }
}
