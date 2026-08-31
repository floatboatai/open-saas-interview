import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createRenderEngine,
  getDefaultRenderEngine,
  SimulatedFastEngine,
} from "../engine";
import { RenderStep } from "../types";

describe("Video Render Engines", () => {
  let tempOutputDir: string;

  beforeEach(async () => {
    tempOutputDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "video-render-engine-test-"),
    );
  });

  afterEach(async () => {
    await fs
      .rm(tempOutputDir, { recursive: true, force: true })
      .catch(() => {});
  });

  it("should provide default engine instance and factory", () => {
    const defaultEngine = getDefaultRenderEngine();
    expect(defaultEngine).toBeDefined();
    expect(defaultEngine.engineName).toBe("SimulatedFastEngine");

    const simEngine = createRenderEngine("simulated");
    expect(simEngine.engineName).toBe("SimulatedFastEngine");
  });

  describe("SimulatedFastEngine", () => {
    it("should successfully render video through all steps and report progress", async () => {
      const engine = new SimulatedFastEngine({
        stepDelayMs: 0, // Fast execution for unit tests
        outputBaseDir: tempOutputDir,
        publicUrlPrefix: "/test-videos",
      });

      const progressLog: Array<{ progress: number; step: string }> = [];

      const result = await engine.render(
        {
          jobId: "test-job-100",
          htmlContent: "<div><canvas></canvas></div>",
          durationSeconds: 3,
          fps: 30,
          width: 1280,
          height: 720,
          format: "MP4",
          outputDir: tempOutputDir,
        },
        async (progress, step) => {
          progressLog.push({ progress, step });
        },
      );

      // Verify result
      expect(result.durationSeconds).toBe(3);
      expect(result.frameCount).toBe(90);
      expect(result.mimeType).toBe("video/mp4");
      expect(result.videoUrl).toBe("/test-videos/video-test-job-100.mp4");
      expect(result.videoSize).toBeGreaterThan(0);

      // Verify output file existence
      const fileExists = await fs
        .access(result.filePath)
        .then(() => true)
        .catch(() => false);
      expect(fileExists).toBe(true);

      // Verify progress steps
      const steps = progressLog.map((p) => p.step);
      expect(steps).toContain(RenderStep.INITIALIZING);
      expect(steps).toContain(RenderStep.CAPTURING_FRAMES);
      expect(steps).toContain(RenderStep.ENCODING_VIDEO);
      expect(steps).toContain(RenderStep.SAVING_ASSET);

      // Verify progress reached 100
      expect(progressLog[progressLog.length - 1].progress).toBe(100);
    });

    it("should throw fatal error when HTML contains fatal error trigger", async () => {
      const engine = new SimulatedFastEngine({ stepDelayMs: 0 });

      await expect(
        engine.render(
          {
            jobId: "fatal-job",
            htmlContent: "<div><!-- TRIGGER_FATAL_ERROR --></div>",
            durationSeconds: 5,
            fps: 30,
            width: 1280,
            height: 720,
            format: "MP4",
            outputDir: tempOutputDir,
          },
          async () => {},
        ),
      ).rejects.toThrow("FATAL_SYNTAX_ERROR");
    });

    it("should throw transient crash when HTML contains transient crash trigger", async () => {
      const engine = new SimulatedFastEngine({ stepDelayMs: 0 });

      await expect(
        engine.render(
          {
            jobId: "crash-job",
            htmlContent: "<div><!-- TRIGGER_TRANSIENT_CRASH --></div>",
            durationSeconds: 5,
            fps: 30,
            width: 1280,
            height: 720,
            format: "MP4",
            outputDir: tempOutputDir,
          },
          async () => {},
        ),
      ).rejects.toThrow("TRANSIENT_OOM_CRASH");
    });
  });
});
