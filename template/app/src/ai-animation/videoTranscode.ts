import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The one place that runs ffmpeg (C-23).
 *
 * Like `videoRender.ts` this is a *leaf module*: no relative imports, every
 * parameter passed in by the caller, so `tools/check-render.mjs` can load it
 * under Node's native type stripping (C-28). The encoder flags live in
 * `videoExportFormat.ts` and arrive as `ffmpegArgs` — this module knows how to
 * run a subprocess safely, not what a good MP4 looks like.
 *
 * The binary comes from `@ffmpeg-installer/ffmpeg`, which ships a prebuilt
 * per-platform executable rather than downloading one at install time, so a
 * plain `npm install` is enough to make exports work (C-41).
 */

/** Keep the tail of ffmpeg's chatter for diagnostics without unbounded growth. */
const MAX_STDERR_CHARS = 4000;

export interface TranscodeVideoOptions {
  /** The recorded source video. */
  bytes: Uint8Array;
  /** Encoder flags for the target format, from `EXPORT_FORMAT_SPECS`. */
  ffmpegArgs: readonly string[];
  /** Extension for the output file, from `EXPORT_FORMAT_SPECS`. */
  fileExtension: string;
  /** Milliseconds left of the job's hard timeout (C-21). */
  budgetMs: number;
}

function transcodeFailure(
  code: string,
  message: string,
): Error & { exportFailureCode: string } {
  return Object.assign(new Error(message), { exportFailureCode: code });
}

function isMissingBinary(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "ENOENT";
}

/**
 * Runs ffmpeg to completion, or kills it when the budget expires.
 *
 * The kill path still waits for `close`: a killed process is not gone until
 * the OS says so, and returning earlier would let the caller delete the
 * working directory out from under a live writer.
 */
function runFfmpeg(args: string[], budgetMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegInstaller.path, args, {
      stdio: ["ignore", "ignore", "pipe"],
    });

    let stderr = "";
    let timedOut = false;
    let spawnError: unknown = null;

    child.stderr.on("data", (chunk: unknown) => {
      if (stderr.length < MAX_STDERR_CHARS) {
        stderr += String(chunk);
      }
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, budgetMs);

    child.on("error", (error) => {
      spawnError = error;
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (spawnError !== null) {
        reject(
          isMissingBinary(spawnError)
            ? transcodeFailure(
                "transcodeUnavailable",
                "The bundled ffmpeg binary could not be started. Reinstall the app dependencies.",
              )
            : spawnError,
        );
        return;
      }
      if (timedOut) {
        reject(
          transcodeFailure(
            "renderTimeout",
            "The time budget for this attempt ran out before the conversion could finish.",
          ),
        );
        return;
      }
      if (code !== 0) {
        reject(
          transcodeFailure(
            "transcodeFailed",
            `The video conversion exited with code ${String(code)}: ${stderr.slice(-500)}`,
          ),
        );
        return;
      }
      resolve();
    });
  });
}

/**
 * Converts `bytes` into the target format and returns the result.
 *
 * The temporary directory is removed on every path, success or failure, so a
 * long-lived server does not accumulate multi-megabyte scratch files (C-27).
 * The input file is written without an extension on purpose — ffmpeg probes
 * the container by content, and naming it would duplicate format knowledge
 * that belongs in `videoExportFormat.ts` alone.
 */
export async function transcodeVideo({
  bytes,
  ffmpegArgs,
  fileExtension,
  budgetMs,
}: TranscodeVideoOptions): Promise<Uint8Array> {
  const directory = await mkdtemp(join(tmpdir(), "wasp-video-transcode-"));
  const inputPath = join(directory, "input");
  const outputPath = join(directory, `output.${fileExtension}`);

  try {
    await writeFile(inputPath, bytes);
    await runFfmpeg(
      ["-y", "-i", inputPath, ...ffmpegArgs, outputPath],
      budgetMs,
    );

    let output: Uint8Array;
    try {
      output = await readFile(outputPath);
    } catch {
      throw transcodeFailure(
        "transcodeFailed",
        "The video conversion produced no output file.",
      );
    }
    if (output.byteLength === 0) {
      throw transcodeFailure(
        "transcodeFailed",
        "The video conversion produced an empty output file.",
      );
    }
    return output;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
