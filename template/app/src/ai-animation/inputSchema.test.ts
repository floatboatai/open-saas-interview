import { describe, expect, it } from "vitest";
import {
  ANIMATION_API_BASE_URL,
  ANIMATION_MODEL,
  HTML_MAX_BYTES,
  PROMPT_MAX_LENGTH,
} from "./constants";
import { generateHtmlAnimationInputSchema } from "./inputSchema";

/**
 * The input schema is a multi-factor guard, so this suite is boundary-value
 * table driven rather than a list of happy-path examples.
 *
 * Mutation check: injected into `inputSchema.ts` / `constants.ts`, one defect
 * at a time, by `prompt/output/unit-suite-mutation-proof.sh` (log: same name,
 * `.log`), which restores the file and re-verifies green after each injection.
 */
describe("generateHtmlAnimationInputSchema", () => {
  const lengthCases: { label: string; length: number; accepted: boolean }[] = [
    { label: "empty", length: 0, accepted: false },
    { label: "one character", length: 1, accepted: true },
    { label: "exactly the maximum", length: PROMPT_MAX_LENGTH, accepted: true },
    {
      label: "one over the maximum",
      length: PROMPT_MAX_LENGTH + 1,
      accepted: false,
    },
  ];

  it.each(lengthCases)(
    "$accepted for a prompt of $label",
    ({ length, accepted }) => {
      const result = generateHtmlAnimationInputSchema.safeParse({
        prompt: "a".repeat(length),
      });
      expect(result.success).toBe(accepted);
    },
  );

  const malformedCases: { label: string; input: unknown }[] = [
    { label: "a missing prompt field", input: {} },
    { label: "a number prompt", input: { prompt: 42 } },
    { label: "a null prompt", input: { prompt: null } },
    { label: "an array prompt", input: { prompt: ["hello"] } },
    { label: "an object prompt", input: { prompt: { text: "hello" } } },
    { label: "a non-object payload", input: "hello" },
    { label: "undefined", input: undefined },
  ];

  it.each(malformedCases)("rejects $label", ({ input }) => {
    expect(generateHtmlAnimationInputSchema.safeParse(input).success).toBe(
      false,
    );
  });

  it("returns the parsed prompt untouched", () => {
    const prompt = "  a bouncing ball  ";
    const result = generateHtmlAnimationInputSchema.safeParse({ prompt });
    expect(result.success).toBe(true);
    expect(result.success && result.data.prompt).toBe(prompt);
  });
});

describe("canonical constants", () => {
  it("pins the values the design fixes", () => {
    expect(ANIMATION_MODEL).toBe("glm-5.2");
    expect(ANIMATION_API_BASE_URL).toBe("https://open.bigmodel.cn/api/paas/v4");
    expect(PROMPT_MAX_LENGTH).toBe(1000);
    expect(HTML_MAX_BYTES).toBe(100000);
  });
});
