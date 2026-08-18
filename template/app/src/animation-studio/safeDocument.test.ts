import { describe, expect, it } from "vitest";
import { buildSafeAnimationDocument } from "./safeDocument";
import { createTestArtifact } from "./testFixtures";

describe("safe animation document", () => {
  it("embeds the canvas, CSP, and script nonce", () => {
    const document = buildSafeAnimationDocument(createTestArtifact(), {
      width: 1280,
      height: 720,
      durationSeconds: 6,
      nonce: "a".repeat(32),
    });

    expect(document).toContain("--animation-width:1280px");
    expect(document).toContain("--animation-height:720px");
    expect(document).toContain('class="animation-viewport"');
    expect(document).toContain('class="animation-artifact animation-stage"');
    expect(document).toContain("viewport.clientWidth / 1280");
    expect(document).toContain("viewport.clientHeight / 720");
    expect(document).toContain("Content-Security-Policy");
    expect(document).toContain(
      "script-src &#39;nonce-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&#39;",
    );
    expect(document).toContain('nonce="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"');
  });

  it("rejects forbidden body elements", () => {
    expect(() =>
      buildSafeAnimationDocument(
        createTestArtifact({
          bodyHtml: '<iframe src="https://example.com"></iframe>',
        }),
        { width: 1280, height: 720, durationSeconds: 6 },
      ),
    ).toThrow(/forbidden element/i);
  });

  it("rejects network APIs and external CSS", () => {
    expect(() =>
      buildSafeAnimationDocument(
        createTestArtifact({ javascript: "fetch('https://example.com')" }),
        { width: 1280, height: 720, durationSeconds: 6 },
      ),
    ).toThrow(/forbidden API/i);

    expect(() =>
      buildSafeAnimationDocument(
        createTestArtifact({
          css: ".a{background:url(https://example.com/a.png)}",
        }),
        { width: 1280, height: 720, durationSeconds: 6 },
      ),
    ).toThrow(/external resource/i);
  });
});
