import { describe, expect, it } from "vitest";
import {
  cancelVideoRenderJobInputSchema,
  createVideoRenderJobInputSchema,
  deleteVideoRenderJobInputSchema,
  RenderJobStatus,
  RenderStep,
  retryVideoRenderJobInputSchema,
  VideoFormat,
} from "../types";

describe("Video Render Types & Schemas", () => {
  it("should have correct RenderJobStatus enum values", () => {
    expect(RenderJobStatus.PENDING).toBe("PENDING");
    expect(RenderJobStatus.PROCESSING).toBe("PROCESSING");
    expect(RenderJobStatus.COMPLETED).toBe("COMPLETED");
    expect(RenderJobStatus.FAILED).toBe("FAILED");
    expect(RenderJobStatus.CANCELLED).toBe("CANCELLED");
  });

  it("should have correct VideoFormat and RenderStep enum values", () => {
    expect(VideoFormat.MP4).toBe("MP4");
    expect(VideoFormat.WEBM).toBe("WEBM");
    expect(RenderStep.INITIALIZING).toBe("INITIALIZING");
    expect(RenderStep.CAPTURING_FRAMES).toBe("CAPTURING_FRAMES");
    expect(RenderStep.ENCODING_VIDEO).toBe("ENCODING_VIDEO");
    expect(RenderStep.SAVING_ASSET).toBe("SAVING_ASSET");
  });

  describe("createVideoRenderJobInputSchema validation", () => {
    it("should accept valid parameters with defaults", () => {
      const input = {
        htmlContent: "<div><p>Test Animation</p></div>",
      };
      const result = createVideoRenderJobInputSchema.parse(input);
      expect(result.title).toBe("Untitled Animation");
      expect(result.durationSeconds).toBe(5);
      expect(result.fps).toBe(30);
      expect(result.width).toBe(1280);
      expect(result.height).toBe(720);
      expect(result.format).toBe("MP4");
    });

    it("should accept custom valid parameters", () => {
      const input = {
        title: "Neon Orbit",
        htmlContent: "<html><body><canvas></canvas></body></html>",
        durationSeconds: 10,
        fps: 60,
        width: 1920,
        height: 1080,
        format: "WEBM",
      };
      const result = createVideoRenderJobInputSchema.parse(input);
      expect(result.title).toBe("Neon Orbit");
      expect(result.fps).toBe(60);
      expect(result.durationSeconds).toBe(10);
      expect(result.format).toBe("WEBM");
    });

    it("should reject too short HTML content", () => {
      expect(() =>
        createVideoRenderJobInputSchema.parse({
          htmlContent: "short",
        }),
      ).toThrow();
    });

    it("should reject duration out of bounds (>60s or <1s)", () => {
      expect(() =>
        createVideoRenderJobInputSchema.parse({
          htmlContent: "<div>Valid content here</div>",
          durationSeconds: 0,
        }),
      ).toThrow();

      expect(() =>
        createVideoRenderJobInputSchema.parse({
          htmlContent: "<div>Valid content here</div>",
          durationSeconds: 61,
        }),
      ).toThrow();
    });

    it("should reject unsupported FPS values", () => {
      expect(() =>
        createVideoRenderJobInputSchema.parse({
          htmlContent: "<div>Valid content here</div>",
          fps: 45 as unknown as 30,
        }),
      ).toThrow();
    });

    it("should reject resolution out of bounds", () => {
      expect(() =>
        createVideoRenderJobInputSchema.parse({
          htmlContent: "<div>Valid content here</div>",
          width: 200,
        }),
      ).toThrow();

      expect(() =>
        createVideoRenderJobInputSchema.parse({
          htmlContent: "<div>Valid content here</div>",
          width: 3840, // 4K exceeds 1920 limit
        }),
      ).toThrow();
    });
  });

  describe("Job action schemas", () => {
    it("should validate retry, cancel and delete inputs", () => {
      expect(retryVideoRenderJobInputSchema.parse({ id: "job-123" })).toEqual({
        id: "job-123",
      });

      expect(cancelVideoRenderJobInputSchema.parse({ id: "job-456" })).toEqual({
        id: "job-456",
      });

      expect(deleteVideoRenderJobInputSchema.parse({ id: "job-789" })).toEqual({
        id: "job-789",
      });
    });

    it("should reject empty id", () => {
      expect(() => retryVideoRenderJobInputSchema.parse({ id: "" })).toThrow();
      expect(() => cancelVideoRenderJobInputSchema.parse({ id: "" })).toThrow();
      expect(() => deleteVideoRenderJobInputSchema.parse({ id: "" })).toThrow();
    });
  });
});
