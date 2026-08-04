import fs from "fs";
import path from "path";
// @ts-ignore
import ffmpegPath from "ffmpeg-static";
// @ts-ignore
import ffmpeg from "fluent-ffmpeg";
import puppeteer from "puppeteer";
import { prisma } from "wasp/server";

if (ffmpegPath) {
  ffmpeg.setFfmpegPath(ffmpegPath);
}

/**
 * Background video task processor.
 * Uses Puppeteer to render HTML Animation frames and FFmpeg to encode real MP4 video.
 */
export async function executeVideoConversion(videoTaskId: string): Promise<void> {
  console.log(`Starting real Puppeteer+FFmpeg video processing for task: ${videoTaskId}`);

  // 1. Update status to PROCESSING
  await prisma.videoTask.update({
    where: { id: videoTaskId },
    data: { status: "PROCESSING" },
  });

  const videoTask = await prisma.videoTask.findUnique({
    where: { id: videoTaskId },
    include: { animation: true },
  });

  if (!videoTask || !videoTask.animation) {
    throw new Error("VideoTask or associated Animation not found");
  }

  const { animation } = videoTask;
  const tempFramesDir = path.join(process.cwd(), "public", "temp-frames", videoTaskId);
  const publicVideosDir = path.join(process.cwd(), "public", "videos");
  const appPublicVideosDir = path.resolve(process.cwd(), "../../../public/videos");

  if (!fs.existsSync(tempFramesDir)) {
    fs.mkdirSync(tempFramesDir, { recursive: true });
  }
  if (!fs.existsSync(publicVideosDir)) {
    fs.mkdirSync(publicVideosDir, { recursive: true });
  }
  if (!fs.existsSync(appPublicVideosDir)) {
    fs.mkdirSync(appPublicVideosDir, { recursive: true });
  }

  const outputMp4Name = `animation-${videoTask.id}.mp4`;
  const outputMp4Path = path.join(publicVideosDir, outputMp4Name);

  let browser;
  try {
    // 2. Launch Puppeteer Headless Browser
    browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 800, height: 600 });

    // Set HTML Animation content
    await page.setContent(animation.htmlContent, {
      waitUntil: "networkidle0",
    });

    // 3. Capture 30 animation frames (3 seconds at 10 fps)
    const totalFrames = 30;
    const frameIntervalMs = 100;

    for (let i = 0; i < totalFrames; i++) {
      const frameFileName = path.join(tempFramesDir, `frame_${String(i).padStart(4, "0")}.png`);
      await page.screenshot({ path: frameFileName, type: "png" });
      await new Promise((resolve) => setTimeout(resolve, frameIntervalMs));
    }

    await browser.close();
    browser = undefined;

    // 4. Use FFmpeg to encode captured frame PNG sequence into MP4 video
    await new Promise<void>((resolve, reject) => {
      ffmpeg()
        .input(path.join(tempFramesDir, "frame_%04d.png"))
        .inputFPS(10)
        .outputOptions([
          "-c:v libx264",
          "-pix_fmt yuv420p",
          "-vf scale=800:600",
        ])
        .output(outputMp4Path)
        .on("end", () => {
          console.log(`FFmpeg encoding completed for ${outputMp4Path}`);
          resolve();
        })
        .on("error", (err: any) => {
          console.error("FFmpeg encoding error:", err);
          reject(err);
        })
        .run();
    });

    // Copy generated MP4 to app frontend public directory for Vite static serving
    try {
      fs.copyFileSync(outputMp4Path, path.join(appPublicVideosDir, outputMp4Name));
    } catch (e) {
      console.warn("Could not copy mp4 to frontend public directory:", e);
    }

    // Clean up temporary PNG frames
    fs.rmSync(tempFramesDir, { recursive: true, force: true });

    const videoUrl = `/videos/${outputMp4Name}`;

    // 5. Update status to COMPLETED
    await prisma.videoTask.update({
      where: { id: videoTaskId },
      data: {
        status: "COMPLETED",
        videoUrl,
        errorReason: null,
      },
    });

    console.log(`Video task ${videoTaskId} successfully completed with URL: ${videoUrl}`);
  } catch (err) {
    if (browser) {
      await browser.close().catch(() => {});
    }

    // Clean up temporary frame folder if error
    if (fs.existsSync(tempFramesDir)) {
      fs.rmSync(tempFramesDir, { recursive: true, force: true });
    }

    const errorReason = err instanceof Error ? err.message : "Video conversion failed";
    console.error(`Video conversion failed for task ${videoTaskId}:`, errorReason);

    // Update status to FAILED
    await prisma.videoTask.update({
      where: { id: videoTaskId },
      data: {
        status: "FAILED",
        errorReason,
      },
    });
  }
}
