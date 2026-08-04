import { describe, expect, it } from "vitest";
import { generateUniqueSlug, slugify } from "./slug";

describe("slugify", () => {
  it("converts Chinese titles to pinyin-based slugs", () => {
    expect(slugify("你好世界")).toBe("ni-hao-shi-jie");
  });

  it("lowercases, trims, and hyphenates English titles", () => {
    expect(slugify("  Java   Intro! ")).toBe("java-intro");
  });

  it("falls back to a default when nothing usable remains", () => {
    expect(slugify("###")).toBe("post");
  });
});

describe("generateUniqueSlug", () => {
  it("returns the base slug unadjusted when it is free", async () => {
    const result = await generateUniqueSlug("java-intro", async () => false);
    expect(result).toEqual({ slug: "java-intro", wasAdjusted: false });
  });

  it("appends an incrementing suffix on conflict", async () => {
    const taken = new Set(["java-intro", "java-intro-1", "java-intro-2"]);
    const result = await generateUniqueSlug("java-intro", async (slug) =>
      taken.has(slug),
    );
    expect(result).toEqual({ slug: "java-intro-3", wasAdjusted: true });
  });
});
