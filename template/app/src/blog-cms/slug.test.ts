import { describe, expect, it } from "vitest";
import { generateUniquePostSlug, isValidSlug, slugify } from "./slug";

describe("slugify", () => {
  it("lowercases and hyphenates words", () => {
    expect(slugify("Hello World")).toBe("hello-world");
  });

  it("strips punctuation and collapses separators", () => {
    expect(slugify("  Hello,   World!!  ")).toBe("hello-world");
  });

  it("removes diacritics", () => {
    expect(slugify("Crème brûlée")).toBe("creme-brulee");
  });

  it("returns an empty string when there are no usable characters", () => {
    expect(slugify("!!!")).toBe("");
  });
});

describe("isValidSlug", () => {
  it("accepts lowercase, hyphenated slugs", () => {
    expect(isValidSlug("my-post-2")).toBe(true);
    expect(isValidSlug("post")).toBe(true);
  });

  it("rejects spaces, casing, and stray hyphens", () => {
    expect(isValidSlug("My Post")).toBe(false);
    expect(isValidSlug("-leading")).toBe(false);
    expect(isValidSlug("trailing-")).toBe(false);
    expect(isValidSlug("double--hyphen")).toBe(false);
    expect(isValidSlug("")).toBe(false);
  });
});

describe("generateUniquePostSlug", () => {
  // Minimal fake of the Prisma `post` delegate: only `findUnique` is used.
  function makeDelegate(existingSlugs: string[]) {
    const set = new Set(existingSlugs);
    return {
      findUnique: async ({ where }: { where: { slug: string } }) =>
        set.has(where.slug) ? { id: `id-${where.slug}` } : null,
    } as unknown as Parameters<typeof generateUniquePostSlug>[1];
  }

  it("returns the base slug when it is free", async () => {
    expect(await generateUniquePostSlug("hello", makeDelegate([]))).toBe("hello");
  });

  it("appends an incrementing suffix on collision", async () => {
    expect(await generateUniquePostSlug("hello", makeDelegate(["hello"]))).toBe(
      "hello-2",
    );
    expect(
      await generateUniquePostSlug("hello", makeDelegate(["hello", "hello-2"])),
    ).toBe("hello-3");
  });

  it("lets a post keep its own slug when updating (excludePostId)", async () => {
    const delegate = {
      findUnique: async ({ where }: { where: { slug: string } }) =>
        where.slug === "hello" ? { id: "post-1" } : null,
    } as unknown as Parameters<typeof generateUniquePostSlug>[1];
    expect(await generateUniquePostSlug("hello", delegate, "post-1")).toBe(
      "hello",
    );
  });

  it("falls back to 'post' when the desired slug is empty", async () => {
    expect(await generateUniquePostSlug("", makeDelegate([]))).toBe("post");
  });
});
