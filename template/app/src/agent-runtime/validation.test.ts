import { describe, expect, it } from "vitest";
import { buildAnimationSrcDoc } from "./preview";
import type { AnimationDraft } from "./types";
import { validateAnimationDraft } from "./validation";

const SAFE_DRAFT: AnimationDraft = {
  title: "Pulse",
  html: '<div id="pulse" role="img" aria-label="Pulsing circle"></div>',
  css: "#pulse{width:80px;height:80px;border-radius:50%;background:#0ea5e9;animation:pulse 1s infinite}@keyframes pulse{50%{transform:scale(.8)}}",
  javascript:
    'const node=document.querySelector("#pulse");requestAnimationFrame(()=>node?.classList.add("ready"));',
  explanation: "A self-contained CSS pulse.",
  warnings: [],
};

describe("Animation safety validation", () => {
  it("accepts self-contained DOM animation code", () => {
    expect(validateAnimationDraft(SAFE_DRAFT)).toEqual({
      valid: true,
      issues: [],
    });
  });

  it("rejects network, external CSS, and blocked markup", () => {
    const report = validateAnimationDraft({
      ...SAFE_DRAFT,
      html: '<iframe src="https://example.com"></iframe>',
      css: ".x{background:url(https://example.com/a.png)}",
      javascript: 'fetch("https://example.com")',
    });
    expect(report.valid).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "HTML_TAG_BLOCKED",
        "HTML_ATTRIBUTE_BLOCKED",
        "CSS_EXTERNAL_URL_BLOCKED",
        "JAVASCRIPT_GLOBAL_BLOCKED",
      ]),
    );
  });

  it("builds a sandbox document with a network-denying CSP", () => {
    const srcDoc = buildAnimationSrcDoc(SAFE_DRAFT);
    expect(srcDoc).toContain("default-src 'none'");
    expect(srcDoc).toContain("connect-src 'none'");
  });
});
