import { describe, expect, it } from "vitest";
import { buildSafeAnimationDocument } from "./safeDocument";
import { createTestArtifact } from "./testFixtures";

describe("safe animation document", () => {
  it("validates and prepares the complete canonical HTML source", () => {
    const document = buildSafeAnimationDocument(createTestArtifact());

    expect(document).toContain("<!doctype html>");
    expect(document).toContain("var s=0x6d2b79f5");
    expect(document.indexOf("var s=0x6d2b79f5")).toBeLessThan(
      document.indexOf("</head>"),
    );
  });

  it("rejects fragments instead of complete documents", () => {
    expect(() =>
      buildSafeAnimationDocument(
        createTestArtifact({
          documentHtml: "<section><h1>Not a document</h1></section>",
        }),
      ),
    ).toThrow(/complete HTML document/i);
  });

  it("rejects forbidden elements and browser APIs", () => {
    expect(() =>
      buildSafeAnimationDocument(
        createTestArtifact({
          documentHtml: createTestArtifact().documentHtml.replace(
            "<body>",
            '<body><iframe src="about:blank"></iframe>',
          ),
        }),
      ),
    ).toThrow(/forbidden element/i);

    expect(() =>
      buildSafeAnimationDocument(
        createTestArtifact({
          documentHtml: createTestArtifact().documentHtml.replace(
            "</body>",
            "<script>fetch('https://example.com')</script></body>",
          ),
        }),
      ),
    ).toThrow(/forbidden browser API/i);
  });

  it("rejects external resources", () => {
    const base = createTestArtifact().documentHtml;
    expect(() =>
      buildSafeAnimationDocument(
        createTestArtifact({
          documentHtml: base.replace(
            "<body>",
            '<body><img src="https://example.com/a.png" alt="external">',
          ),
        }),
      ),
    ).toThrow(/external resource/i);
  });
});
