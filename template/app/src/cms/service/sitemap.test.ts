import { describe, expect, it } from "vitest";
import { buildPostOgMeta, buildSitemapXml } from "./sitemap";

describe("buildSitemapXml", () => {
  it("produces a valid urlset with one <url> per post", () => {
    const xml = buildSitemapXml("https://example.com", [
      {
        slug: "hello-world",
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        publishTime: new Date("2026-01-02T00:00:00.000Z"),
      },
    ]);

    expect(xml).toContain("<loc>https://example.com/blog/hello-world</loc>");
    expect(xml).toContain("<lastmod>2026-01-02T00:00:00.000Z</lastmod>");
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
  });

  it("falls back to updatedAt when publishTime is null", () => {
    const xml = buildSitemapXml("https://example.com", [
      {
        slug: "no-publish-time",
        updatedAt: new Date("2026-03-03T00:00:00.000Z"),
        publishTime: null,
      },
    ]);
    expect(xml).toContain("<lastmod>2026-03-03T00:00:00.000Z</lastmod>");
  });

  it("escapes XML-sensitive characters in the slug", () => {
    const xml = buildSitemapXml("https://example.com", [
      { slug: "a&b<c>", updatedAt: new Date(), publishTime: null },
    ]);
    expect(xml).toContain("a&amp;b&lt;c&gt;");
  });

  it("renders an empty urlset for no posts", () => {
    const xml = buildSitemapXml("https://example.com", []);
    expect(xml).toContain("<urlset");
    expect(xml).not.toContain("<url>");
  });
});

describe("buildPostOgMeta", () => {
  it("maps post fields to OG meta fields", () => {
    const meta = buildPostOgMeta("https://example.com", {
      slug: "hello",
      title: "Hello",
      summary: "A summary",
      coverImg: "https://cdn.example.com/x.png",
    });
    expect(meta).toEqual({
      title: "Hello",
      description: "A summary",
      image: "https://cdn.example.com/x.png",
      url: "https://example.com/blog/hello",
    });
  });

  it("passes through a null cover image", () => {
    const meta = buildPostOgMeta("https://example.com", {
      slug: "hello",
      title: "Hello",
      summary: "A summary",
      coverImg: null,
    });
    expect(meta.image).toBeNull();
  });
});
