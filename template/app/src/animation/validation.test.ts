import { describe, expect, it } from "vitest";
import { MAX_HTML_LENGTH, validateGeneratedHtml } from "./validation";

const validHtml =
  "<!DOCTYPE html><html><head><style>@keyframes spin { to { transform: rotate(360deg); } }</style></head>" +
  '<body><div style="animation: spin 1s linear infinite">hi</div></body></html>';

describe("validateGeneratedHtml", () => {
  it("accepts a self-contained HTML document", () => {
    expect(validateGeneratedHtml(validHtml)).toEqual({ ok: true });
  });

  it("rejects empty or whitespace-only HTML", () => {
    expect(validateGeneratedHtml("")).toEqual({ ok: false, reason: "empty" });
    expect(validateGeneratedHtml("   ")).toEqual({
      ok: false,
      reason: "empty",
    });
  });

  it("rejects HTML that exceeds the length limit", () => {
    const tooLong = `<html>${"a".repeat(MAX_HTML_LENGTH + 1)}</html>`;
    expect(validateGeneratedHtml(tooLong)).toEqual({
      ok: false,
      reason: "too-long",
    });
  });

  it("rejects HTML that loads external resources", () => {
    const externalScript =
      '<html><script src="https://evil.example.com/x.js"></script></html>';
    expect(validateGeneratedHtml(externalScript)).toEqual({
      ok: false,
      reason: "external-resource",
    });

    const externalImage =
      '<html><img src="https://evil.example.com/x.png" /></html>';
    expect(validateGeneratedHtml(externalImage)).toEqual({
      ok: false,
      reason: "external-resource",
    });
  });

  it("allows inline scripts and data: URIs", () => {
    const inline =
      '<html><script>console.log(1)</script><img src="data:image/gif;base64,AAAA"></html>';
    expect(validateGeneratedHtml(inline)).toEqual({ ok: true });
  });
});
