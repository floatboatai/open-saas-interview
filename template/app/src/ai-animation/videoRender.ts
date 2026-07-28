import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, BrowserContext } from "playwright";
import { chromium } from "playwright";

/**
 * The one place that drives a real browser (C-22).
 *
 * This is a *leaf module*: it has no relative imports and every knob — size,
 * recording window, remaining time budget — arrives as an argument. That shape
 * is forced, not stylistic: `tools/check-render.mjs` loads this file directly
 * under Node's native type stripping, which cannot resolve extension-less
 * relative specifiers, while writing them with a `.ts` extension would fail
 * `tsc` under this project's `composite`/`outDir` config (C-28). Type imports
 * must stay statement-level for the same reason: an inline `{ type X }` leaves
 * the `import` statement itself in place at runtime.
 *
 * Error codes are restated as string literals here for the same reason —
 * `videoExportFailure.ts` owns the canonical list and maps them to user-facing
 * text (C-12).
 */

export interface RenderAnimationOptions {
  /** The self-contained animation document, injected via `setContent`. */
  html: string;
  width: number;
  height: number;
  /** How long the context stays open, i.e. the recording window. */
  recordingMs: number;
  /** Milliseconds left of the job's hard timeout (C-21). */
  budgetMs: number;
}

export interface RenderAnimationResult {
  /** The recorded WebM. Also the transcoder's input for MP4 exports (C-23). */
  bytes: Uint8Array;
  /** How many network requests were intercepted and aborted (C-24). */
  blockedRequestCount: number;
}

function renderFailure(
  code: string,
  message: string,
): Error & { exportFailureCode: string } {
  return Object.assign(new Error(message), { exportFailureCode: code });
}

function isMissingBrowserBinary(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("Executable doesn't exist") ||
    message.includes("playwright install")
  );
}

/**
 * Records `html` and returns the raw WebM bytes.
 *
 * The context aborts every request it makes, so the recording depends on
 * nothing but the document itself — no network, no fonts, no analytics. The
 * browser and its context are always closed before returning, on the failure
 * path too; nothing is left for process exit to reclaim (C-27).
 */
export async function renderAnimationVideo({
  html,
  width,
  height,
  recordingMs,
  budgetMs,
}: RenderAnimationOptions): Promise<RenderAnimationResult> {
  const deadline = Date.now() + budgetMs;
  const remainingMs = (): number => deadline - Date.now();

  let blockedRequestCount = 0;
  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  const directory = await mkdtemp(join(tmpdir(), "wasp-video-render-"));

  try {
    try {
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      if (isMissingBrowserBinary(error)) {
        throw renderFailure(
          "browserUnavailable",
          "Chromium is not installed. Run: npx playwright install chromium",
        );
      }
      throw error;
    }

    context = await browser.newContext({
      viewport: { width, height },
      recordVideo: { dir: directory, size: { width, height } },
    });
    await context.route("**/*", (route) => {
      blockedRequestCount += 1;
      return route.abort();
    });

    const page = await context.newPage();
    try {
      await page.setContent(html);
    } catch (error) {
      throw renderFailure(
        "animationNotRenderable",
        `The animation document could not be loaded: ${error instanceof Error ? error.name : "unknown"}`,
      );
    }

    // The recording window is all-or-nothing: a partial recording would be a
    // silently truncated video, so if the budget cannot cover it we stop here
    // and let `finally` tear the browser down (C-21).
    if (remainingMs() < recordingMs) {
      throw renderFailure(
        "renderTimeout",
        "The time budget for this attempt ran out before the recording could finish.",
      );
    }
    await page.waitForTimeout(recordingMs);

    const video = page.video();
    // Closing the context is what flushes the video file to disk.
    await context.close();
    context = null;

    const videoPath = video === null ? null : await video.path();
    if (videoPath === null) {
      throw renderFailure(
        "animationNotRenderable",
        "The browser produced no recording for this animation.",
      );
    }
    const bytes = await readFile(videoPath);

    return { bytes, blockedRequestCount };
  } finally {
    if (context !== null) {
      await context.close();
    }
    if (browser !== null) {
      await browser.close();
    }
    await rm(directory, { recursive: true, force: true });
  }
}
