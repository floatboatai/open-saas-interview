import { describe, expect, it } from "vitest";
import { createVideoRenderInputSchema } from "./validation";

const VALID_HTML = `<!doctype html><html><head><style>body{margin:0}</style></head><body><div>animation</div></body></html>`;

describe("createVideoRenderInputSchema", () => {
  it("accepts a bounded complete render request", () => {
    expect(
      createVideoRenderInputSchema.safeParse({
        html: VALID_HTML,
        format: "MP4",
        durationSeconds: 5,
        width: 1280,
        height: 720,
      }).success,
    ).toBe(true);
  });

  it("rejects incomplete HTML documents", () => {
    expect(
      createVideoRenderInputSchema.safeParse({
        html: "<div>This is not a complete HTML document at all.</div>",
        format: "WEBM",
        durationSeconds: 5,
        width: 1280,
        height: 720,
      }).success,
    ).toBe(false);
  });

  it("rejects renders longer than the server limit", () => {
    expect(
      createVideoRenderInputSchema.safeParse({
        html: VALID_HTML,
        format: "MP4",
        durationSeconds: 16,
        width: 1280,
        height: 720,
      }).success,
    ).toBe(false);
  });

  it("requires even dimensions for H.264-compatible output", () => {
    expect(
      createVideoRenderInputSchema.safeParse({
        html: VALID_HTML,
        format: "MP4",
        durationSeconds: 5,
        width: 1279,
        height: 720,
      }).success,
    ).toBe(false);
  });
});
