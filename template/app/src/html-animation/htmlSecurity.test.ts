import { describe, expect, it } from "vitest";
import {
  buildSandboxedHtmlDocument,
  HtmlAnimationSecurityError,
  sanitizeHtmlAnimation,
  stripDisallowedHtmlTags,
} from "./htmlSecurity";

describe("htmlSecurity", () => {
  it("wraps fragment HTML with CSP meta tag", () => {
    const html = sanitizeHtmlAnimation(
      "<div><style>.orb{width:40px;height:40px;background:red;}</style></div>",
    );

    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("<body>");
    expect(html).toContain("<div>");
  });

  it("strips disallowed tags", () => {
    const html = stripDisallowedHtmlTags(
      "<div>ok</div><iframe src='x'></iframe><span>still ok</span>",
    );

    expect(html).toContain("<div>ok</div>");
    expect(html).toContain("<span>still ok</span>");
    expect(html).not.toContain("iframe");
  });

  it("rejects external URLs and inline event handlers", () => {
    expect(() =>
      buildSandboxedHtmlDocument('<div onclick="alert(1)">bad</div>'),
    ).toThrow(HtmlAnimationSecurityError);

    expect(() =>
      buildSandboxedHtmlDocument('<script>fetch("http://example.com")</script>'),
    ).toThrow(HtmlAnimationSecurityError);
  });
});
