import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const runIntegration = process.env.RUN_RENDERER_INTEGRATION === "true";
const execFileAsync = promisify(execFile);

describe.skipIf(!runIntegration)("Playwright and FFmpeg renderer", () => {
  it("creates valid 1080p MP4 and WebM outputs", async () => {
    const { launchRendererBrowser, renderAnimation } =
      await import("./render.js");
    const browser = await launchRendererBrowser();
    let cleanup: (() => Promise<void>) | undefined;
    try {
      const result = await renderAnimation({
        browser,
        render: {
          id: "integration-render",
          animationId: "integration-animation",
          userId: "integration-user",
          title: "Fixture",
          html: `<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:#123}div{width:200px;height:200px;background:#fff;animation:move 1s linear 1 both}@keyframes move{to{transform:translateX(500px)}}</style></head><body><div></div></body></html>`,
          durationMs: 1000,
          width: 1920,
          height: 1080,
          attemptCount: 1,
          maxAttempts: 3,
        },
        onProgress: async () => undefined,
      });
      cleanup = result.cleanup;
      for (const path of [result.files.mp4Path, result.files.webmPath]) {
        const { stdout } = await execFileAsync("ffprobe", [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=width,height,r_frame_rate",
          "-of",
          "json",
          path,
        ]);
        const metadata = JSON.parse(stdout).streams[0];
        expect(metadata).toMatchObject({
          width: 1920,
          height: 1080,
          r_frame_rate: "30/1",
        });
        expect((await readFile(path)).byteLength).toBeGreaterThan(1000);
      }
    } finally {
      await cleanup?.();
      await browser.close();
      await rm("/tmp/animation-integration-render", {
        recursive: true,
        force: true,
      });
    }
  }, 120000);
});
