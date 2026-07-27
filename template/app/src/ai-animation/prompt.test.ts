import { describe, expect, it } from "vitest";
import { ANIMATION_SYSTEM_PROMPT } from "./prompt";

/**
 * The system prompt is a configuration rule (a text constant), so this suite is
 * table driven over the instruction categories the design requires.
 *
 * These assertions are a TEXT PROXY: they show the model is *told* not to use
 * external resources. They are not evidence that the generated document loads
 * nothing — that is enforced at render time by the preview CSP.
 *
 * Mutation check (performed manually, round 1): removing the "Never reference
 * external resources." sentence from `prompt.ts` turns the
 * "forbids external resources" row red; restored afterwards.
 */
const REQUIRED_INSTRUCTIONS: {
  category: string;
  phrases: string[];
}[] = [
  {
    category: "a single self-contained HTML document",
    phrases: ["single self-contained HTML document"],
  },
  {
    category: "inline CSS/JS only",
    phrases: ["only inline CSS and inline JS", "<style>", "<script>"],
  },
  {
    category: "forbids external resources",
    phrases: [
      "Never reference external resources",
      "<script src>",
      "<link> stylesheet",
      "remote font",
      "remote image URL",
      "fetch / XMLHttpRequest / WebSocket",
    ],
  },
];

describe("ANIMATION_SYSTEM_PROMPT", () => {
  it.each(REQUIRED_INSTRUCTIONS)(
    "instructs the model about $category",
    ({ phrases }) => {
      for (const phrase of phrases) {
        expect(ANIMATION_SYSTEM_PROMPT).toContain(phrase);
      }
    },
  );

  it("asks for a bare document with no markdown fence and no commentary", () => {
    expect(ANIMATION_SYSTEM_PROMPT).toContain(
      "do not wrap it in markdown code",
    );
    expect(ANIMATION_SYSTEM_PROMPT).toContain("<!DOCTYPE html>");
  });
});
