import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ExportFormat } from "./contract";
import { renderAnimationVideo } from "./exportRenderer";
import { createTestArtifact } from "./testFixtures";

const shouldRunRendererTests = process.env.RUN_ANIMATION_RENDER_TESTS === "1";
const workDirs: string[] = [];

describe.skipIf(!shouldRunRendererTests)("animation export renderer", () => {
  beforeAll(async () => {
    workDirs.push(
      await mkdtemp(path.join(tmpdir(), "animation-mp4-")),
      await mkdtemp(path.join(tmpdir(), "animation-webm-")),
    );
  });

  afterAll(async () => {
    for (const dir of workDirs) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("renders the same rAF-driven animation to identical output", async () => {
    const renderOnce = async (exportId: string) => {
      const result = await renderAnimationVideo({
        exportId,
        format: "MP4",
        animation: {
          ...createTestArtifact({
            title: "Deterministic renderer test",
            documentHtml: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{width:100%;height:100%;margin:0}.scene{position:relative;width:100%;height:100%;background:#172554}#dot{position:absolute;left:0;top:0;width:32px;height:32px;background:#0ea5e9}</style></head><body><div class="scene"><div id="dot"></div></div><script>(function(){var dot=document.getElementById("dot");function draw(now){dot.style.transform="translateX("+Math.floor(now/20)+"px)";requestAnimationFrame(draw)}requestAnimationFrame(draw)})();</script></body></html>`,
          }),
          width: 320,
          height: 180,
          durationSeconds: 1,
        },
        exportWidth: 320,
        exportHeight: 180,
        fps: 5,
        loops: 1,
        workDir: workDirs[0],
      });
      const bytes = await readFile(result.filePath);
      return createHash("sha256").update(bytes).digest("hex");
    };

    expect(await renderOnce("deterministic-first")).toBe(
      await renderOnce("deterministic-second"),
    );
  }, 20000);

  it.each<ExportFormat>(["MP4", "WEBM"])(
    "renders a nonempty %s file",
    async (format) => {
      const result = await renderAnimationVideo({
        exportId: `test-${format.toLowerCase()}`,
        format,
        animation: {
          ...createTestArtifact({
            title: `Renderer ${format} test`,
            documentHtml: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{width:100%;height:100%;margin:0}.scene{width:100%;height:100%;background:linear-gradient(120deg,#172554,#0ea5e9)} .scene h1{color:#f8fafc;animation:move 2s ease-in-out infinite alternate} @keyframes move{to{transform:translateX(30%)}}</style></head><body><div class="scene"><h1>Renderer</h1></div></body></html>`,
          }),
          width: 320,
          height: 180,
          durationSeconds: 2,
        },
        exportWidth: 320,
        exportHeight: 180,
        fps: 30,
        loops: 1,
        workDir: format === "MP4" ? workDirs[0] : workDirs[1],
      });

      expect(path.extname(result.filePath)).toBe(`.${format.toLowerCase()}`);
      expect((await stat(result.filePath)).size).toBeGreaterThan(1000);
      expect(result.fileSizeBytes).toBeGreaterThan(1000);
    },
    20000,
  );
});
