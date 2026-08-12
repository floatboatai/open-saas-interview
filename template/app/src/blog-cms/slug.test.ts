import { describe, expect, it } from "vitest";
import { ensureUniqueSlug, isValidSlug, slugify, tagSlug } from "./slug";

describe("slugify", () => {
  it("lowercases and hyphenates words", () => {
    expect(slugify("Hello World")).toBe("hello-world");
  });

  it("collapses runs of non-alphanumerics into a single hyphen", () => {
    expect(slugify("A  --  B / C")).toBe("a-b-c");
  });

  it("trims leading and trailing separators", () => {
    expect(slugify("  !!Hello!!  ")).toBe("hello");
  });

  it("strips accents to their base letters", () => {
    expect(slugify("Crème brûlée")).toBe("creme-brulee");
  });

  it("transliterates CJK text to pinyin instead of dropping it", () => {
    expect(slugify("你好世界")).toBe("ni-hao-shi-jie");
    expect(slugify("内容升级")).toBe("nei-rong-sheng-ji");
  });

  it("keeps embedded ASCII runs intact alongside pinyin", () => {
    expect(slugify("Floatboat 的成长")).toBe("floatboat-de-cheng-zhang");
  });

  it("returns an empty string only when nothing romanizes (e.g. emoji)", () => {
    expect(slugify("🎉🚀")).toBe("");
  });
});

describe("tagSlug", () => {
  it("uses the pinyin slug for CJK tag names", () => {
    expect(tagSlug("新闻")).toBe("xin-wen");
  });

  it("gives distinct, stable slugs to names that don't romanize", () => {
    const a = tagSlug("🎉");
    const b = tagSlug("🚀");
    expect(a).toMatch(/^tag-[a-z0-9]+$/);
    expect(b).toMatch(/^tag-[a-z0-9]+$/);
    expect(a).not.toBe(b); // distinct names never collapse to one slug
    expect(tagSlug("🎉")).toBe(a); // stable across calls
  });
});

describe("isValidSlug", () => {
  it("accepts well-formed slugs", () => {
    expect(isValidSlug("hello-world-2")).toBe(true);
  });

  it("rejects uppercase, spaces, and stray hyphens", () => {
    expect(isValidSlug("Hello")).toBe(false);
    expect(isValidSlug("hello world")).toBe(false);
    expect(isValidSlug("-hello")).toBe(false);
    expect(isValidSlug("hello--world")).toBe(false);
    expect(isValidSlug("")).toBe(false);
  });
});

describe("ensureUniqueSlug", () => {
  it("returns the desired slug when it is free", () => {
    expect(ensureUniqueSlug("hello", [])).toBe("hello");
  });

  it("appends the first available numeric suffix on collision", () => {
    expect(ensureUniqueSlug("hello", ["hello"])).toBe("hello-2");
    expect(ensureUniqueSlug("hello", ["hello", "hello-2"])).toBe("hello-3");
  });

  it("skips gaps and picks the lowest free suffix", () => {
    // "hello-2" is taken but "hello-3" is not, and base "hello" is taken.
    expect(ensureUniqueSlug("hello", ["hello", "hello-2"])).toBe("hello-3");
  });

  it("falls back to 'post' when the base is empty", () => {
    expect(ensureUniqueSlug("", [])).toBe("post");
    expect(ensureUniqueSlug("", ["post"])).toBe("post-2");
  });
});
