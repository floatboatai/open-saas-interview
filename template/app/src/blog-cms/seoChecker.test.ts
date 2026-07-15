import { describe, expect, it } from "vitest";
import {
  analyzeImages,
  analyzeSeo,
  countHeadings,
  countLinks,
  type SeoCheckInput,
  wordCount,
} from "./seoChecker";

// A well-formed post used as a baseline; individual tests override single fields.
function goodPost(overrides: Partial<SeoCheckInput> = {}): SeoCheckInput {
  return {
    title: "A practical guide to technical SEO for SaaS",
    slug: "a-practical-guide-to-technical-seo",
    excerpt: "Everything you need to know about canonical tags and sitemaps.",
    metaDescription:
      "A hands-on guide to technical SEO for SaaS: canonical tags, sitemaps, structured data, and metadata that actually move the needle.",
    canonicalUrl: "https://example.com/blog/technical-seo",
    content: [
      "## Introduction",
      "This is a fairly long article about SEO. " + "word ".repeat(120),
      "## Details",
      "See [our docs](https://example.com/docs) and ![a chart](chart.png).",
    ].join("\n\n"),
    ...overrides,
  };
}

describe("analyzeSeo (integration)", () => {
  it("gives a high score to a well-formed post", () => {
    const report = analyzeSeo(goodPost());
    expect(report.summary.errors).toBe(0);
    expect(report.score).toBeGreaterThanOrEqual(90);
  });

  it("flags an empty title as an error and lowers the score", () => {
    const report = analyzeSeo(goodPost({ title: "" }));
    const titleCheck = report.checks.find((c) => c.id === "title");
    expect(titleCheck?.severity).toBe("error");
    expect(report.score).toBeLessThan(100);
  });

  it("errors when there is neither meta description nor excerpt", () => {
    const report = analyzeSeo(
      goodPost({ metaDescription: null, excerpt: null }),
    );
    expect(report.checks.find((c) => c.id === "metaDescription")?.severity).toBe(
      "error",
    );
  });

  it("uses the excerpt as a meta description fallback", () => {
    const report = analyzeSeo(
      goodPost({
        metaDescription: null,
        excerpt:
          "A sufficiently long excerpt that stands in for a meta description nicely here.",
      }),
    );
    expect(report.checks.find((c) => c.id === "metaDescription")?.severity).toBe(
      "ok",
    );
  });

  it("errors on an invalid slug and an invalid canonical URL", () => {
    const report = analyzeSeo(
      goodPost({ slug: "Not A Slug", canonicalUrl: "not-a-url" }),
    );
    expect(report.checks.find((c) => c.id === "slug")?.severity).toBe("error");
    expect(report.checks.find((c) => c.id === "canonical")?.severity).toBe(
      "error",
    );
  });

  it("warns about a competing H1 in the content", () => {
    const report = analyzeSeo(goodPost({ content: "# Another title\n\ntext" }));
    expect(report.checks.find((c) => c.id === "h1")?.severity).toBe("warning");
  });

  it("warns when an image is missing alt text", () => {
    const report = analyzeSeo(
      goodPost({ content: "## H\n\n![](no-alt.png) " + "word ".repeat(120) }),
    );
    expect(report.checks.find((c) => c.id === "imageAlt")?.severity).toBe(
      "warning",
    );
  });
});

describe("content parsing helpers", () => {
  it("counts markdown and HTML headings by level", () => {
    const content = "# a\n## b\n## c\n<h2>d</h2>\n<H1>e</H1>";
    expect(countHeadings(content, 1)).toBe(2); // "# a" + <H1>
    expect(countHeadings(content, 2)).toBe(3); // "## b", "## c", <h2>
  });

  it("analyzes image alt text in markdown and HTML", () => {
    const content =
      '![good](a.png) ![](b.png) <img src="c.png" alt="ok"> <img src="d.png">';
    expect(analyzeImages(content)).toEqual({ total: 4, missingAlt: 2 });
  });

  it("counts links but not images", () => {
    const content =
      '[link](a) ![img](b.png) <a href="c">x</a> plain text';
    expect(countLinks(content)).toBe(2);
  });

  it("counts words after stripping markdown/HTML", () => {
    expect(wordCount("## Hello **world**\n\n<p>from code</p>")).toBe(4);
    expect(wordCount("   ")).toBe(0);
  });
});
