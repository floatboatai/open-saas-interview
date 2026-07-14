// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  ANIMATION_SYSTEM_PROMPT_VERSION,
  buildAnimationSystemPrompt,
} from "./systemPrompt";

describe("animation system prompt", () => {
  it("pins the safe resource and duration contract", () => {
    const prompt = buildAnimationSystemPrompt({
      durationMs: 10_000,
      width: 1920,
      height: 1080,
    });

    expect(ANIMATION_SYSTEM_PROMPT_VERSION).toBe("2026-07-14.v2");
    expect(prompt).toContain("CSS url(...)");
    expect(prompt).toContain("must finish within 10000 milliseconds");
    expect(prompt).toContain("fixed 1920x1080 canvas");
  });
});
