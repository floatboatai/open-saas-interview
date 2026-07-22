import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { ensureDir } from "./exportStorage";

const execFileAsync = promisify(execFile);

export type RecordHtmlToVideoInput = {
  html: string;
  width: number;
  height: number;
  durationSeconds: number;
  /** 目标容器格式 */
  format: "mp4" | "webm";
  /** 成片绝对路径 */
  outputPath: string;
};

/**
 * 用 Playwright 录制 HTML，再用 FFmpeg 封装为静音 MP4/WebM。
 * 缺浏览器或 FFmpeg 时抛出带可读中文信息的 Error。
 */
export async function recordHtmlToVideo(
  input: RecordHtmlToVideoInput,
): Promise<void> {
  await assertFfmpegAvailable();
  await assertPlaywrightChromiumAvailable();

  await ensureDir(path.dirname(input.outputPath));

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "html-anim-export-"));
  try {
    const recordedWebm = await recordWithPlaywright({
      html: input.html,
      width: input.width,
      height: input.height,
      durationSeconds: input.durationSeconds,
      videoDir: tempRoot,
    });

    await encodeWithFfmpeg({
      inputPath: recordedWebm,
      outputPath: input.outputPath,
      format: input.format,
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function assertFfmpegAvailable(): Promise<void> {
  try {
    await execFileAsync("ffmpeg", ["-version"], { timeout: 10_000 });
  } catch {
    throw new Error(
      "未检测到 FFmpeg。请先安装系统 FFmpeg，并确保 `ffmpeg` 在 PATH 中。",
    );
  }
}

async function assertPlaywrightChromiumAvailable(): Promise<void> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Playwright Chromium 不可用（${detail}）。请在本机执行：npx playwright install chromium`,
    );
  }
}

async function recordWithPlaywright(params: {
  html: string;
  width: number;
  height: number;
  durationSeconds: number;
  videoDir: string;
}): Promise<string> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: params.width, height: params.height },
      recordVideo: {
        dir: params.videoDir,
        size: { width: params.width, height: params.height },
      },
    });
    const page = await context.newPage();
    const video = page.video();
    if (!video) {
      throw new Error("Playwright 未能开启视频录制");
    }

    await page.setContent(params.html, { waitUntil: "domcontentloaded" });
    // 按用户选定的时长录制；CSS 动画在此期间播放
    await page.waitForTimeout(params.durationSeconds * 1000);
    await page.close();
    await context.close();

    return await video.path();
  } finally {
    await browser.close();
  }
}

async function encodeWithFfmpeg(params: {
  inputPath: string;
  outputPath: string;
  format: "mp4" | "webm";
}): Promise<void> {
  // -an：无音轨；按目标格式选编码器
  // -r 30：成片固定 30fps；-an：无音轨
  const args =
    params.format === "mp4"
      ? [
          "-y",
          "-i",
          params.inputPath,
          "-an",
          "-r",
          "30",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          params.outputPath,
        ]
      : [
          "-y",
          "-i",
          params.inputPath,
          "-an",
          "-r",
          "30",
          "-c:v",
          "libvpx-vp9",
          "-b:v",
          "1M",
          params.outputPath,
        ];

  try {
    await execFileAsync("ffmpeg", args, {
      timeout: 5 * 60 * 1000,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`FFmpeg 封装失败：${detail}`);
  }
}
