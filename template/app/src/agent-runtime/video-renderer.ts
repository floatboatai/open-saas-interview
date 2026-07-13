import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext } from "playwright";
import { buildAnimationSrcDoc } from "./preview";
import type { AnimationDraft } from "./types";

export type VideoRenderPhase = "CAPTURING" | "TRANSCODING";

export type VideoRenderRequest = {
  artifact: AnimationDraft;
  durationSeconds: 3 | 5 | 10;
  resolution: "HD_720" | "FULL_HD_1080";
  signal: AbortSignal;
  onProgress: (phase: VideoRenderPhase, progress: number) => Promise<void>;
};

export type RenderedVideoFiles = {
  webmPath: string;
  mp4Path: string;
  actualDurationSeconds: number;
  cleanup: () => Promise<void>;
};

/** Isolates browser capture and transcoding from the durable job runtime. */
export interface VideoRenderer {
  render(request: VideoRenderRequest): Promise<RenderedVideoFiles>;
}

/** Produces deterministic files for CI without launching Chromium or ffmpeg. */
export class FakeVideoRenderer implements VideoRenderer {
  /** Writes bounded fake assets while preserving real phase progress callbacks. */
  async render(request: VideoRenderRequest): Promise<RenderedVideoFiles> {
    const directory = await mkdtemp(join(tmpdir(), "agent-video-fake-"));
    const webmPath = join(directory, "animation.webm");
    const mp4Path = join(directory, "animation.mp4");
    try {
      await request.onProgress("CAPTURING", 5);
      assertNotAborted(request.signal);
      await writeFile(webmPath, Buffer.from("fake-webm-video"));
      await request.onProgress("CAPTURING", 55);
      assertNotAborted(request.signal);
      await request.onProgress("TRANSCODING", 70);
      await writeFile(mp4Path, Buffer.from("fake-mp4-video"));
      await request.onProgress("TRANSCODING", 80);
      return {
        webmPath,
        mp4Path,
        actualDurationSeconds: request.durationSeconds,
        cleanup: async () => rm(directory, { recursive: true, force: true }),
      };
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }
}

/** Captures the sandboxed animation in Chromium and creates an H.264 MP4. */
export class PlaywrightFfmpegVideoRenderer implements VideoRenderer {
  constructor(
    private readonly ffmpegPath: string,
    private readonly maxOutputBytes: number,
  ) {}

  /** Runs capture, transcode, decode checks, and output size enforcement. */
  async render(request: VideoRenderRequest): Promise<RenderedVideoFiles> {
    const directory = await mkdtemp(join(tmpdir(), "agent-video-"));
    const captureDirectory = join(directory, "capture");
    const webmPath = join(directory, "animation.webm");
    const mp4Path = join(directory, "animation.mp4");
    let browser: Browser | null = null;
    let context: BrowserContext | null = null;
    try {
      const viewport = getViewport(request.resolution);
      await request.onProgress("CAPTURING", 5);
      await mkdir(captureDirectory, { recursive: true });
      browser = await chromium.launch({ headless: true });
      context = await browser.newContext({
        viewport,
        recordVideo: { dir: captureDirectory, size: viewport },
      });
      const page = await context.newPage();
      await page.route("**/*", async (route) => route.abort("blockedbyclient"));
      await page.setContent(buildAnimationSrcDoc(request.artifact), {
        waitUntil: "domcontentloaded",
      });
      const recordedVideo = page.video();
      if (!recordedVideo)
        throw new Error("Chromium did not create a video recorder");
      await waitForCapture(request);
      await context.close();
      context = null;
      await recordedVideo.saveAs(webmPath);
      await browser.close();
      browser = null;
      assertNotAborted(request.signal);

      await request.onProgress("TRANSCODING", 55);
      await runProcess(
        this.ffmpegPath,
        [
          "-y",
          "-i",
          webmPath,
          "-an",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          mp4Path,
        ],
        request.signal,
      );
      await request.onProgress("TRANSCODING", 75);
      await Promise.all([
        verifyDecodable(this.ffmpegPath, webmPath, request.signal),
        verifyDecodable(this.ffmpegPath, mp4Path, request.signal),
      ]);
      await enforceFileLimit(webmPath, this.maxOutputBytes);
      await enforceFileLimit(mp4Path, this.maxOutputBytes);
      await request.onProgress("TRANSCODING", 80);
      return {
        webmPath,
        mp4Path,
        actualDurationSeconds: request.durationSeconds,
        cleanup: async () => rm(directory, { recursive: true, force: true }),
      };
    } catch (error) {
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }
}

/** Maps the bounded API resolution enum to an exact Chromium viewport. */
function getViewport(resolution: VideoRenderRequest["resolution"]): {
  width: number;
  height: number;
} {
  return resolution === "FULL_HD_1080"
    ? { width: 1920, height: 1080 }
    : { width: 1280, height: 720 };
}

/** Waits the requested capture duration and emits elapsed-time progress. */
async function waitForCapture(request: VideoRenderRequest): Promise<void> {
  const startedAt = Date.now();
  const durationMs = request.durationSeconds * 1_000;
  let lastReportedSecond = -1;
  while (Date.now() - startedAt < durationMs) {
    assertNotAborted(request.signal);
    const elapsedMs = Date.now() - startedAt;
    const elapsedSecond = Math.floor(elapsedMs / 1_000);
    if (elapsedSecond !== lastReportedSecond) {
      lastReportedSecond = elapsedSecond;
      const progress =
        5 + Math.floor((Math.min(elapsedMs, durationMs) / durationMs) * 50);
      await request.onProgress("CAPTURING", progress);
    }
    await abortableDelay(Math.min(250, durationMs - elapsedMs), request.signal);
  }
  await request.onProgress("CAPTURING", 55);
}

/** Runs one ffmpeg command and terminates it cooperatively on cancellation. */
async function runProcess(
  executable: string,
  args: string[],
  signal: AbortSignal,
): Promise<void> {
  assertNotAborted(signal);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    let killTimer: NodeJS.Timeout | undefined;
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString("utf8")}`.slice(-8_000);
    });
    const abort = () => {
      killTimer = terminateProcess(child);
    };
    signal.addEventListener("abort", abort, { once: true });
    child.once("error", (error) => {
      signal.removeEventListener("abort", abort);
      reject(error);
    });
    child.once("exit", (code, exitSignal) => {
      signal.removeEventListener("abort", abort);
      if (killTimer) clearTimeout(killTimer);
      if (signal.aborted)
        return reject(new DOMException("Cancelled", "AbortError"));
      if (code === 0) return resolve();
      reject(
        new Error(
          `ffmpeg exited with ${code ?? exitSignal ?? "unknown"}: ${stderr}`,
        ),
      );
    });
  });
}

/** Sends SIGTERM and escalates to SIGKILL after five seconds. */
function terminateProcess(child: ChildProcess): NodeJS.Timeout {
  child.kill("SIGTERM");
  const timer = setTimeout(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  }, 5_000);
  timer.unref();
  return timer;
}

/** Uses ffmpeg decoding itself as a portable integrity check. */
async function verifyDecodable(
  ffmpegPath: string,
  path: string,
  signal: AbortSignal,
): Promise<void> {
  await runProcess(
    ffmpegPath,
    ["-v", "error", "-i", path, "-f", "null", "-"],
    signal,
  );
}

/** Rejects empty or oversized video outputs before publication. */
async function enforceFileLimit(path: string, maxBytes: number): Promise<void> {
  const file = await stat(path);
  if (file.size <= 0) throw new Error(`Video output is empty: ${path}`);
  if (file.size > maxBytes) {
    throw new Error(`Video output exceeds ${maxBytes} bytes: ${path}`);
  }
}

/** Waits without losing immediate AbortSignal cancellation. */
async function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const timer = setTimeout(
      () => {
        signal.removeEventListener("abort", abort);
        resolve();
      },
      Math.max(0, ms),
    );
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** Stops work at every explicit cancellation boundary. */
function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
}
