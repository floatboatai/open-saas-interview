import { spawn } from "node:child_process";
import { config } from "./config.js";
import { FfmpegError } from "./errors.js";

async function runFfmpeg(args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(config.ffmpegPath, args, {
      stdio: ["ignore", "ignore", "pipe"],
      shell: false,
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.once("error", (error) =>
      reject(new FfmpegError(`Could not start FFmpeg: ${error.message}`)),
    );
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new FfmpegError(`FFmpeg exited with ${code}: ${stderr}`));
    });
  });
}

export async function encodeMp4(framePattern: string, outputPath: string) {
  await runFfmpeg([
    "-y",
    "-framerate",
    "30",
    "-i",
    framePattern,
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    outputPath,
  ]);
}

export async function encodeWebm(framePattern: string, outputPath: string) {
  await runFfmpeg([
    "-y",
    "-framerate",
    "30",
    "-i",
    framePattern,
    "-an",
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "0",
    "-crf",
    "30",
    "-row-mt",
    "1",
    "-pix_fmt",
    "yuv420p",
    outputPath,
  ]);
}
