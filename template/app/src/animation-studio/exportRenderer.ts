import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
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
  animation: Pick<GeneratedArtifact, "documentHtml"> & {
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
    recordingPath = await renderDeterministicFrames(options, workDir);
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

async function renderDeterministicFrames(
  options: RenderAnimationVideoOptions,
  workDir: string,
): Promise<string> {
  const { animation } = options;
  const animationDocument = buildSafeAnimationDocument(animation);

  const framesDir = path.join(workDir, "frames");
  await mkdir(framesDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const browserContext = await browser.newContext({
    viewport: {
      width: animation.width,
      height: animation.height,
    },
    deviceScaleFactor: 1,
    reducedMotion: "no-preference",
  });

  // Install the fake clock before the document loads so generated JavaScript,
  // requestAnimationFrame, performance.now(), and timers all follow the
  // renderer's deterministic frame timeline rather than wall-clock time.
  await browserContext.clock.install({ time: -60_000 });
  await browserContext.clock.pauseAt(0);

  try {
    await browserContext.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "http:" || url.protocol === "https:") {
        return route.abort();
      }
      return route.continue();
    });

    const page = await browserContext.newPage();
    const client = await browserContext.newCDPSession(page);
    const animationIds = new Set<string>();

    client.on("Animation.animationStarted", (event) => {
      animationIds.add(event.animation.id);
    });
    client.on("Animation.animationUpdated", (event) => {
      animationIds.add(event.animation.id);
    });
    await client.send("Animation.enable");
    await page.setContent(animationDocument, { waitUntil: "load" });
    await page.evaluate(() => document.fonts?.ready);

    const totalFrames = Math.round(
      animation.durationSeconds * options.fps * options.loops,
    );
    if (totalFrames < 1) {
      throw new Error("Animation export requires at least one frame");
    }

    const frameIntervalMs = 1000 / options.fps;
    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
      if (frameIndex > 0) {
        await page.clock.runFor(frameIntervalMs);
      }

      const frameTimeMs = frameIndex * frameIntervalMs;
      const ids = [...animationIds];
      if (ids.length > 0) {
        // Seeking through the animation engine covers CSS animations,
        // transitions, and Web Animations, including delayed/infinite ones.
        await client.send("Animation.setPaused", {
          animations: ids,
          paused: true,
        });
        await client.send("Animation.seekAnimations", {
          animations: ids,
          currentTime: frameTimeMs,
        });
      }

      await throwIfCanceled(options);
      await page.screenshot({
        path: path.join(
          framesDir,
          `frame-${String(frameIndex).padStart(6, "0")}.png`,
        ),
        type: "png",
        fullPage: false,
      });

      options.onProgress?.({
        stage: "RENDERING",
        progress: 25 + Math.floor(((frameIndex + 1) / totalFrames) * 35),
      });
    }

    await browserContext.close();
    return framesDir;
  } finally {
    await browserContext.close();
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
  const codecArgs =
    options.format === "MP4"
      ? ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
      : ["-c:v", "libvpx", "-crf", "10", "-b:v", "0"];

  await runFfmpeg(options, [
    "-y",
    "-framerate",
    String(options.fps),
    "-start_number",
    "0",
    "-i",
    path.join(recordingPath, "frame-%06d.png"),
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
