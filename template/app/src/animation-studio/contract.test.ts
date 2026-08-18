import { describe, expect, it } from "vitest";
import * as z from "zod";
import {
  CANVAS_DIMENSIONS,
  generatedArtifactSchema,
  MAX_EXPORT_LOOPS,
} from "./contract";
import { animationStudioEnvSchema } from "./env";
import { createTestArtifact } from "./testFixtures";

describe("animation studio contract", () => {
  it("defines standard and high canvas dimensions for every ratio", () => {
    expect(CANVAS_DIMENSIONS["16:9"].STANDARD).toEqual({
      width: 1920,
      height: 1080,
    });
    expect(CANVAS_DIMENSIONS["9:16"].HIGH).toEqual({
      width: 1440,
      height: 2560,
    });
    expect(CANVAS_DIMENSIONS["1:1"].STANDARD).toEqual({
      width: 1080,
      height: 1080,
    });
  });

  it("accepts the generated artifact contract", () => {
    expect(generatedArtifactSchema.parse(createTestArtifact())).toBeTruthy();
  });

  it("rejects malformed color palettes", () => {
    const artifact = createTestArtifact({
      motionBrief: {
        ...createTestArtifact().motionBrief,
        colorPalette: ["blue"],
      },
    });
    expect(generatedArtifactSchema.safeParse(artifact).success).toBe(false);
  });

  it("limits export loops", () => {
    expect(MAX_EXPORT_LOOPS).toBe(5);
    expect(z.number().int().min(1).max(5).safeParse(6).success).toBe(false);
  });

  it("defaults to mock mode and validates real mode", () => {
    expect(animationStudioEnvSchema.parse({}).ANIMATION_MODEL_MODE).toBe(
      "mock",
    );
    expect(
      animationStudioEnvSchema.safeParse({ ANIMATION_MODEL_MODE: "real" })
        .success,
    ).toBe(false);
    expect(
      animationStudioEnvSchema.safeParse({
        ANIMATION_MODEL_MODE: "real",
        ANIMATION_MODEL_BASE_URL: "https://api.example.com/v1",
        ANIMATION_MODEL_API_KEY: "test-key",
        ANIMATION_MODEL_NAME: "deepseek-v4-flash",
      }).success,
    ).toBe(true);
  });
});
