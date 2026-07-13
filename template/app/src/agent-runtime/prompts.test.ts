import { describe, expect, it } from "vitest";
import { buildRevisionPrompt } from "./prompts";

describe("revision prompt", () => {
  it("carries the requested delta and complete parent artifact", () => {
    const prompt = buildRevisionPrompt("Make it blue and slower", {
      title: "Pulse",
      html: '<main class="pulse">Loading</main>',
      css: ".pulse{animation:pulse 1s infinite}",
      javascript: "requestAnimationFrame(() => undefined)",
      explanation: "A pulse loader.",
      warnings: [],
    });

    expect(prompt).toContain("Make it blue and slower");
    expect(prompt).toContain('<main class=\\"pulse\\">Loading</main>');
    expect(prompt).toContain("animation:pulse 1s infinite");
    expect(prompt).toContain("requestAnimationFrame");
    expect(prompt).toContain("does not explicitly change");
    expect(prompt).toContain("complete replacement artifact");
  });
});
