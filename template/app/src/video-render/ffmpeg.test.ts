import { describe, expect, it } from "vitest";
import { buildMp4FfmpegArgs } from "./ffmpeg";

describe("buildMp4FfmpegArgs", () => {
  it("builds a browser-friendly H.264 MP4 command", () => {
    const args = buildMp4FfmpegArgs("capture.webm", "output.mp4");

    expect(args).toContain("libx264");
    expect(args).toContain("yuv420p");
    expect(args).toContain("+faststart");
    expect(args.at(-1)).toBe("output.mp4");
  });

  it("keeps paths as separate spawn arguments instead of building a shell string", () => {
    const input = "folder/input name.webm";
    const output = "folder/output name.mp4";
    const args = buildMp4FfmpegArgs(input, output);

    expect(args).toContain(input);
    expect(args).toContain(output);
  });
});
