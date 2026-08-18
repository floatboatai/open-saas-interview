import { type ConvertVideoJob, convertVideoJob as convertVideoJobDefinition } from 'wasp/server/jobs';
import { logAIOperation } from '../shared/utils';
import { LIMITS, DEFAULTS, VIDEO_RESOLUTIONS } from '../shared/constants';
import puppeteer from 'puppeteer-core';
import { exec } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

// ============================================================================
// Video Converter Worker
// Background job that converts HTML animations to video using Puppeteer + FFmpeg
// Runs asynchronously via Wasp Jobs (PgBoss executor)
// ============================================================================

// ESM-compatible __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Public directory for serving videos
// At runtime: .wasp/out/server/bundle/server.js (rollup bundled)
// Need to go up to: template/app/public/videos/
const PUBLIC_DIR = path.resolve(__dirname, '../../../../public');
const VIDEOS_DIR = path.join(PUBLIC_DIR, 'videos');

// Ensure videos directory exists
function ensureVideosDir(): void {
  if (!fs.existsSync(VIDEOS_DIR)) {
    fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  }
}

// ============================================================================
// Job: convertVideoJob
// Main entry point for the video conversion background task
// ============================================================================

export const convertVideoJob: ConvertVideoJob<{ taskId: string }, void> =
  async ({ taskId }, context) => {
    const startTime = Date.now();

    // 1. Fetch the task from database (include the associated animation)
    const task = await context.entities.AnimationToVideoTask.findUnique({
      where: { id: taskId },
      include: { animation: true },
    });

    // Guard: task missing or already completed → nothing to do
    if (!task || task.status === 'completed') return;

    // Guard: prevent re-processing a task that is already being processed
    if (task.status === 'processing') {
      console.warn(`Task ${taskId} is already being processed, skipping.`);
      return;
    }

    try {
      // 2. Update status to processing
      await context.entities.AnimationToVideoTask.update({
        where: { id: taskId },
        data: { status: 'processing', startedAt: new Date() },
      });

      // 3. Validate that the associated animation has HTML code
      if (!task.animation?.htmlCode) {
        throw new Error('Associated animation has no HTML code to convert');
      }

      // 4. Capture frames from the HTML animation using Puppeteer
      const framesDir = await captureFrames(task.animation.htmlCode, {
        fps: task.fps ?? DEFAULTS.VIDEO_FPS,
        duration: task.duration ?? DEFAULTS.VIDEO_DURATION,
        resolution: (task.resolution ?? DEFAULTS.VIDEO_RESOLUTION) as '720p' | '1080p',
      });

      // 5. Convert captured frames to video using FFmpeg
      const videoPath = await convertWithFFmpeg(framesDir, {
        format: (task.videoFormat ?? DEFAULTS.VIDEO_FORMAT) as 'mp4' | 'webm',
        fps: task.fps ?? DEFAULTS.VIDEO_FPS,
        resolution: (task.resolution ?? DEFAULTS.VIDEO_RESOLUTION) as '720p' | '1080p',
        duration: task.duration ?? DEFAULTS.VIDEO_DURATION,
      });

      // 6. Move video to public directory and get URL
      const videoUrl = await uploadVideo(videoPath, task.userId);

      // 7. Mark task as completed with the resulting video URL
      await context.entities.AnimationToVideoTask.update({
        where: { id: taskId },
        data: {
          status: 'completed',
          videoUrl,
          completedAt: new Date(),
        },
      });

      // 8. Clean up temporary frames directory
      try {
        fs.rmSync(framesDir, { recursive: true, force: true });
        fs.unlinkSync(videoPath);
      } catch (cleanupErr) {
        console.warn('Cleanup failed (non-critical):', cleanupErr);
      }

      // 9. Log successful operation for auditing
      await logAIOperation({
        userId: task.userId,
        operation: 'video_convert',
        status: 'success',
        creditsUsed: 0,
        duration: Date.now() - startTime,
        metadata: {
          taskId,
          animationId: task.animationId,
          format: task.videoFormat,
          resolution: task.resolution,
          fps: task.fps,
          duration: task.duration,
          retryCount: task.retryCount,
        },
      });

      console.log(`✅ Task ${taskId} completed in ${Date.now() - startTime}ms, video: ${videoUrl}`);

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ Task ${taskId} failed: ${errorMessage}`);

      // 10. Retry logic: re-queue if under the max retry limit
      if (task.retryCount < LIMITS.MAX_VIDEO_RETRIES) {
        const nextRetryCount = task.retryCount + 1;

        await context.entities.AnimationToVideoTask.update({
          where: { id: taskId },
          data: {
            retryCount: nextRetryCount,
            status: 'pending',
            errorMessage: `Attempt ${nextRetryCount} failed: ${errorMessage}`,
          },
        });

        // Exponential backoff: 4s, 8s, 16s between retries (2^attempt * 2s base)
        const backoffMs = Math.pow(2, nextRetryCount) * 2000;
        console.log(
          `Retrying task ${taskId}, attempt ${nextRetryCount}/${LIMITS.MAX_VIDEO_RETRIES} after ${backoffMs}ms`
        );

        // Re-submit the job with delay for exponential backoff
        await convertVideoJobDefinition.submit(
          { taskId },
          { startAfter: Math.floor(backoffMs / 1000) }
        );

      } else {
        // Max retries exceeded → mark as permanently failed
        await context.entities.AnimationToVideoTask.update({
          where: { id: taskId },
          data: {
            status: 'failed',
            errorMessage,
            completedAt: new Date(),
          },
        });
      }

      // 11. Log the failure to AIOperationLog for monitoring & alerting
      await logAIOperation({
        userId: task.userId,
        operation: 'video_convert',
        status: 'failed',
        creditsUsed: 0,
        duration: Date.now() - startTime,
        errorMessage,
        metadata: {
          taskId,
          animationId: task.animationId,
          retryCount: task.retryCount,
          maxRetries: LIMITS.MAX_VIDEO_RETRIES,
          format: task.videoFormat,
          resolution: task.resolution,
        },
      });

      // Re-throw only if max retries exceeded so the job executor records the failure
      if (task.retryCount >= LIMITS.MAX_VIDEO_RETRIES) {
        throw error;
      }
    }
  };

// ============================================================================
// Helper: captureFrames
// Use Puppeteer to render HTML and capture individual frames as PNG images
// ============================================================================

async function captureFrames(
  htmlCode: string,
  options: {
    fps: number;
    duration: number;
    resolution: '720p' | '1080p';
  }
): Promise<string> {
  const totalFrames = options.fps * options.duration;
  const { width, height } = VIDEO_RESOLUTIONS[options.resolution];

  console.log(
    `[captureFrames] Capturing ${totalFrames} frames at ${width}x${height} (${options.fps}fps × ${options.duration}s)`
  );

  // Create temporary directory for frames
  const framesDir = path.join(os.tmpdir(), `video-frames-${Date.now()}`);
  fs.mkdirSync(framesDir, { recursive: true });

  let browser;
  try {
    // Launch headless Chrome (use system chromium if available)
    const executablePath = fs.existsSync('/usr/bin/chromium-browser')
      ? '/usr/bin/chromium-browser'
      : fs.existsSync('/usr/bin/chromium')
        ? '/usr/bin/chromium'
        : undefined; // fall back to puppeteer-bundled chrome

    browser = await puppeteer.launch({
      headless: true,
      executablePath,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        `--window-size=${width},${height}`,
      ],
    });

    const page = await browser.newPage();
    await page.setViewport({ width, height });

    // Load the HTML content
    await page.setContent(htmlCode, {
      waitUntil: 'load',
      timeout: 30000,
    });

    // Wait a bit for animations to initialize
    await new Promise(resolve => setTimeout(resolve, 500));

    // Capture each frame
    const frameInterval = 1000 / options.fps; // ms between frames

    for (let i = 0; i < totalFrames; i++) {
      const framePath = path.join(framesDir, `frame_${String(i).padStart(4, '0')}.png`);

      // Take screenshot
      await page.screenshot({
        path: framePath,
        type: 'png',
        clip: { x: 0, y: 0, width, height },
      });

      // Advance animation by frame interval
      if (i < totalFrames - 1) {
        await page.evaluate((interval) => {
          return new Promise<void>((resolve) => {
            setTimeout(() => {
              requestAnimationFrame(() => resolve());
            }, interval);
          });
        }, frameInterval);
      }

      if (i % 10 === 0) {
        console.log(`[captureFrames] Frame ${i + 1}/${totalFrames}`);
      }
    }

    console.log(`[captureFrames] Done: ${totalFrames} frames captured in ${framesDir}`);
    return framesDir;

  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

// ============================================================================
// Helper: convertWithFFmpeg
// Use FFmpeg to stitch captured PNG frames into a video file
// ============================================================================

async function convertWithFFmpeg(
  framesDir: string,
  options: {
    format: 'mp4' | 'webm';
    fps: number;
    resolution: '720p' | '1080p';
    duration: number;
  }
): Promise<string> {
  const { width, height } = VIDEO_RESOLUTIONS[options.resolution];
  const outputPath = path.join(os.tmpdir(), `video-${Date.now()}.${options.format}`);
  const codec = options.format === 'mp4' ? 'libx264' : 'libvpx';
  const pixFmt = options.format === 'mp4' ? 'yuv420p' : 'yuv420p';

  console.log(
    `[convertWithFFmpeg] Converting frames → ${outputPath} ` +
    `(${width}x${height}, ${options.fps}fps, ${options.format}, codec: ${codec})`
  );

  // Build ffmpeg command
  const inputPattern = path.join(framesDir, 'frame_%04d.png');
  const ffmpegCmd = [
    'ffmpeg',
    '-y', // overwrite output
    '-framerate', String(options.fps),
    '-i', `"${inputPattern}"`,
    '-c:v', codec,
    '-pix_fmt', pixFmt,
    '-s', `${width}x${height}`,
    '-frames:v', String(options.fps * options.duration),
  ];

  // Add format-specific options
  if (options.format === 'mp4') {
    ffmpegCmd.push('-preset', 'fast', '-crf', '23');
  } else {
    ffmpegCmd.push('-b:v', '2M');
  }

  ffmpegCmd.push(`"${outputPath}"`);

  const fullCmd = ffmpegCmd.join(' ');
  console.log(`[convertWithFFmpeg] Running: ${fullCmd}`);

  return new Promise<string>((resolve, reject) => {
    exec(fullCmd, { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        console.error(`[convertWithFFmpeg] FFmpeg error: ${error.message}`);
        console.error(`[convertWithFFmpeg] stderr: ${stderr}`);
        reject(new Error(`FFmpeg conversion failed: ${error.message}`));
        return;
      }

      // Verify output file exists and has content
      if (!fs.existsSync(outputPath)) {
        reject(new Error('FFmpeg output file not found'));
        return;
      }

      const stats = fs.statSync(outputPath);
      if (stats.size === 0) {
        reject(new Error('FFmpeg output file is empty'));
        return;
      }

      console.log(`[convertWithFFmpeg] Done: ${outputPath} (${(stats.size / 1024).toFixed(1)} KB)`);
      resolve(outputPath);
    });
  });
}

// ============================================================================
// Helper: uploadVideo
// Move video to public directory for serving, return the URL
// ============================================================================

async function uploadVideo(videoPath: string, userId: string): Promise<string> {
  ensureVideosDir();

  const ext = path.extname(videoPath);
  const fileName = `video_${userId.slice(0, 8)}_${Date.now()}${ext}`;
  const destPath = path.join(VIDEOS_DIR, fileName);

  console.log(`[uploadVideo] Moving ${videoPath} → ${destPath}`);

  // Copy file to public/videos/ directory
  fs.copyFileSync(videoPath, destPath);

  // Return URL relative to the app's base URL
  // In development: http://localhost:3000/videos/filename.mp4
  // The Vite dev server serves the public/ directory
  const videoUrl = `/videos/${fileName}`;
  console.log(`[uploadVideo] Video available at: ${videoUrl}`);

  return videoUrl;
}
