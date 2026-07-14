import { cp, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { buildAnimationDocument } from "../../app/src/animation/runtime.js";
import { BrowserRenderError } from "./errors.js";
import { encodeMp4, encodeWebm } from "./ffmpeg.js";
import type { ClaimedRender, RenderFiles } from "./types.js";

const require = createRequire(import.meta.url);
const animeSource = await import("node:fs/promises").then(({ readFile }) =>
  readFile(require.resolve("animejs/lib/anime.min.js"), "utf8"),
);

export async function renderAnimation({
  browser,
  render,
  onProgress,
}: {
  browser: Browser;
  render: ClaimedRender;
  onProgress: (progress: number) => Promise<void>;
}): Promise<{ files: RenderFiles; cleanup: () => Promise<void> }> {
  const directory = join(tmpdir(), `animation-${render.id}`);
  const framesDirectory = join(directory, "frames");
  await rm(directory, { recursive: true, force: true });
  await mkdir(framesDirectory, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: render.width, height: render.height },
    deviceScaleFactor: 1,
    javaScriptEnabled: true,
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) => route.abort("blockedbyclient"));
  const page = await context.newPage();
  page.on("dialog", (dialog) => dialog.dismiss());
  page.on("pageerror", (error) => {
    console.warn(
      JSON.stringify({ event: "preview_page_error", error: error.message }),
    );
  });

  try {
    const htmlDocument = buildAnimationDocument({
      html: render.html,
      animeSource,
    });
    await page.setContent(htmlDocument, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      window.__animationController?.pause();
      window.__animationController?.seek(0);
    });

    const frameCount = Math.ceil((render.durationMs / 1000) * 30);
    for (let frame = 0; frame < frameCount; frame += 1) {
      const timeMs = (frame / 30) * 1000;
      await page.evaluate((time) => {
        window.__animationController?.seek(time);
        window.__animationController?.pause();
      }, timeMs);
      await page.screenshot({
        path: join(
          framesDirectory,
          `frame-${String(frame).padStart(6, "0")}.png`,
        ),
        type: "png",
        animations: "allow",
        timeout: 15000,
      });
      if (frame % 10 === 0) {
        await onProgress(5 + Math.floor((frame / frameCount) * 70));
      }
    }

    const posterPath = join(directory, "poster.png");
    const mp4Path = join(directory, "animation.mp4");
    const webmPath = join(directory, "animation.webm");
    await cp(join(framesDirectory, "frame-000000.png"), posterPath);
    const pattern = join(framesDirectory, "frame-%06d.png");
    await onProgress(78);
    await encodeMp4(pattern, mp4Path);
    await onProgress(88);
    await encodeWebm(pattern, webmPath);
    await onProgress(95);
    return {
      files: { mp4Path, webmPath, posterPath },
      cleanup: () => rm(directory, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    if (error instanceof Error) throw error;
    throw new BrowserRenderError("Unknown browser rendering failure");
  } finally {
    await context.close();
  }
}

export async function launchRendererBrowser() {
  return chromium.launch({
    headless: true,
    args: [
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-default-apps",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--disable-sync",
      "--metrics-recording-only",
      "--no-first-run",
    ],
  });
}

declare global {
  interface Window {
    __animationController?: {
      play(): void;
      pause(): void;
      resume(): void;
      restart(): void;
      seek(ms: number): void;
    };
  }
}
