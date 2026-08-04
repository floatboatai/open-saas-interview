import { describe, expect, it } from "vitest";
import { checkPostSeo } from "./seoCheck";

const base = {
  title: "A Perfectly Good Title",
  summary: "a".repeat(80),
  content: "Some body text with no images at all.",
  slug: "a-perfectly-good-title",
};

describe("checkPostSeo", () => {
  it("passes a well-formed post", () => {
    expect(checkPostSeo(base)).toEqual({ passed: true, issues: [] });
  });

  it("flags an empty title", () => {
    const result = checkPostSeo({ ...base, title: "  " });
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.includes("标题"))).toBe(true);
  });

  it("flags a too-short summary", () => {
    const result = checkPostSeo({ ...base, summary: "short" });
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.includes("摘要"))).toBe(true);
  });

  it("flags a too-long summary", () => {
    const result = checkPostSeo({ ...base, summary: "a".repeat(200) });
    expect(result.passed).toBe(false);
  });

  it("flags markdown images missing alt text", () => {
    const result = checkPostSeo({
      ...base,
      content: "![]( https://example.com/x.png )",
    });
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.includes("alt"))).toBe(true);
  });

  it("does not flag images that have alt text", () => {
    const result = checkPostSeo({
      ...base,
      content: "![a cat](https://example.com/x.png)",
    });
    expect(result.passed).toBe(true);
  });

  it("flags an empty slug", () => {
    const result = checkPostSeo({ ...base, slug: "" });
    expect(result.passed).toBe(false);
  });

  it("flags a slug with invalid characters", () => {
    const result = checkPostSeo({ ...base, slug: "Not_Valid Slug" });
    expect(result.passed).toBe(false);
  });
});
