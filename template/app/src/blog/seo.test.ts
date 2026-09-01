import { describe, expect, it } from "vitest";
import {
  appendBrokenInternalLinks,
  auditBlogPost,
  canonicalForSlug,
} from "./seo";

const siteUrl = "https://example.com";
const validInput = {
  title: "A practical guide to publishing better SaaS stories",
  slug: "publishing-better-saas-stories",
  excerpt:
    "Learn how an editorial workflow combines structured writing, reliable metadata, review permissions, and measurable SEO checks before every release.",
  canonicalUrl: "https://example.com/blog/publishing-better-saas-stories/",
  contentHtml:
    '<h2>Build a repeatable workflow</h2><p>Start with the <a href="/guides/example/">publishing guide</a>.</p><img src="https://example.com/editor.png" alt="Editor quality panel showing passed checks">',
  siteUrl,
};

describe("auditBlogPost", () => {
  it("accepts a complete post and accounts for the generated page H1", () => {
    const report = auditBlogPost(validInput);
    expect(report.publishable).toBe(true);
    expect(report.facts.h1Count).toBe(1);
    expect(report.facts.h2Count).toBe(1);
    expect(report.facts.imagesMissingAlt).toBe(0);
  });

  it("blocks duplicate H1, missing H2, missing alt, and invalid canonical", () => {
    const report = auditBlogPost({
      ...validInput,
      canonicalUrl: "http://example.com/wrong/",
      contentHtml: '<h1>Duplicate title</h1><p><img src="x.jpg"></p>',
    });
    expect(report.publishable).toBe(false);
    expect(report.findings.map((finding) => finding.rule)).toEqual(
      expect.arrayContaining([
        "headings.duplicate-h1",
        "headings.missing-h2",
        "images.missing-alt",
        "canonical.protocol",
      ]),
    );
  });

  it("turns broken internal links into a blocking publication issue", () => {
    const report = appendBrokenInternalLinks(auditBlogPost(validInput), [
      "/blog/missing/",
    ]);
    expect(report.publishable).toBe(false);
    expect(report.findings.at(-1)?.suggestion).toContain("先发布目标文章");
  });

  it("normalizes canonical URLs from a slug", () => {
    expect(canonicalForSlug("hello-world", "https://example.com/base")).toBe(
      "https://example.com/blog/hello-world/",
    );
  });

  it("allows loopback HTTP locally but blocks a different canonical origin", () => {
    const local = auditBlogPost({
      ...validInput,
      canonicalUrl:
        "http://127.0.0.1:3010/blog/publishing-better-saas-stories/",
      siteUrl: "http://127.0.0.1:3010",
    });
    expect(
      local.findings.some((finding) => finding.rule === "canonical.protocol"),
    ).toBe(false);

    const external = auditBlogPost({
      ...validInput,
      canonicalUrl:
        "https://elsewhere.example/blog/publishing-better-saas-stories/",
      siteUrl: "https://example.com",
    });
    expect(
      external.findings.some(
        (finding) => finding.rule === "canonical.origin-mismatch",
      ),
    ).toBe(true);
    expect(external.publishable).toBe(false);
  });

  it("blocks a canonical path that does not match the published route", () => {
    const report = auditBlogPost({
      ...validInput,
      canonicalUrl: "https://example.com/blog/a-different-post/",
    });

    expect(
      report.findings.some(
        (finding) => finding.rule === "canonical.slug-mismatch",
      ),
    ).toBe(true);
    expect(report.publishable).toBe(false);
  });
});
