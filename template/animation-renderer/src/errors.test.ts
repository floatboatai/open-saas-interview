import { describe, expect, it } from "vitest";
import {
  BrowserRenderError,
  FfmpegError,
  publicRenderError,
} from "./errors.js";

describe("renderer public errors", () => {
  it("never exposes FFmpeg diagnostics", () => {
    expect(publicRenderError(new FfmpegError("secret command output"))).toEqual(
      {
        code: "FFMPEG_FAILED",
        message: "Video encoding failed",
      },
    );
  });

  it("maps browser, upload, timeout, and unknown failures", () => {
    expect(publicRenderError(new BrowserRenderError("page stack"))).toEqual({
      code: "BROWSER_FAILED",
      message: "Browser rendering failed",
    });
    expect(publicRenderError(new Error("S3 bucket unavailable")).code).toBe(
      "UPLOAD_FAILED",
    );
    expect(publicRenderError(new Error("operation timeout")).code).toBe(
      "RENDER_TIMEOUT",
    );
    expect(publicRenderError(new Error("unexpected")).code).toBe(
      "RENDER_FAILED",
    );
  });
});
