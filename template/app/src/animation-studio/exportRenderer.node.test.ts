import { mkdtemp, rm, stat } from "node:fs/promises";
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

  it.each<ExportFormat>(["MP4", "WEBM"])(
    "renders a nonempty %s file",
    async (format) => {
      const result = await renderAnimationVideo({
        exportId: `test-${format.toLowerCase()}`,
        format,
        animation: {
          ...createTestArtifact({
            title: `Renderer ${format} test`,
            css: `.scene{width:100%;height:100%;background:linear-gradient(120deg,#172554,#0ea5e9)} .scene h1{color:#f8fafc;animation:move 2s ease-in-out infinite alternate} @keyframes move{to{transform:translateX(30%)}}`,
            javascript: "",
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
