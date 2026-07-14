import { describe, expect, it } from "vitest";
import {
  authorInputSchema,
  postInputSchema,
  slugSchema,
  slugify,
  tagInputSchema,
} from "./validation";

describe("blog slug utilities", () => {
  it("creates normalized kebab-case slugs", () => {
    expect(slugify("  Café Launch 2026! ")).toBe("cafe-launch-2026");
  });

  it("returns an empty slug for non-Latin-only titles", () => {
    expect(slugify("中文文章")).toBe("");
  });

  it.each(["Uppercase", "two--hyphens", "-leading", "trailing-", "ab"])(
    "rejects invalid slug %s",
    (slug) => expect(slugSchema.safeParse(slug).success).toBe(false),
  );

  it("accepts a valid slug", () => {
    expect(slugSchema.parse("cms-launch-2026")).toBe("cms-launch-2026");
  });
});

describe("blog input validation", () => {
  it("rejects non-http image URLs", () => {
    expect(
      authorInputSchema.safeParse({
        name: "Ada",
        slug: "ada",
        avatarUrl: "javascript:alert(1)",
      }).success,
    ).toBe(false);
  });

  it("validates tags", () => {
    expect(
      tagInputSchema.safeParse({ name: "Product", slug: "product" }).success,
    ).toBe(true);
    expect(
      tagInputSchema.safeParse({ name: "", slug: "product" }).success,
    ).toBe(false);
  });

  it("requires post content, excerpt, author, and valid URLs", () => {
    const base = {
      title: "Hello",
      slug: "hello-world",
      excerpt: "Summary",
      content: "# Body",
      coverImageUrl: "https://example.com/cover.jpg",
      authorId: "9b49baad-32c0-456b-a140-1556d41b1299",
      tagIds: [],
    };
    expect(postInputSchema.safeParse(base).success).toBe(true);
    expect(postInputSchema.safeParse({ ...base, content: "" }).success).toBe(
      false,
    );
    expect(
      postInputSchema.safeParse({
        ...base,
        coverImageUrl: "ftp://example.com/a",
      }).success,
    ).toBe(false);
  });
});
