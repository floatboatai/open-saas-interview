import { describe, expect, it } from "vitest";
import { assertHtmlSafeForPreview } from "./sanitize";

describe("assertHtmlSafeForPreview", () => {
  const safeHtml = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Demo</title></head>
<body><style>@keyframes spin { to { transform: rotate(360deg); } }</style>
<div style="animation: spin 1s linear infinite;">ok</div></body>
</html>`;

  it("accepts a self-contained HTML document", () => {
    expect(() => assertHtmlSafeForPreview(safeHtml)).not.toThrow();
  });

  it("rejects external script sources", () => {
    const html = safeHtml.replace(
      "<body>",
      '<body><script src="https://evil.test/x.js"></script>',
    );
    expect(() => assertHtmlSafeForPreview(html)).toThrow(/blocked patterns/i);
  });

  it("rejects inline event handlers", () => {
    const html = safeHtml.replace("<body>", '<body><div onclick="alert(1)">');
    expect(() => assertHtmlSafeForPreview(html)).toThrow(/blocked patterns/i);
  });

  it("requires a complete HTML document", () => {
    expect(() => assertHtmlSafeForPreview("<div>fragment</div>")).toThrow(
      /complete document/i,
    );
  });
});
