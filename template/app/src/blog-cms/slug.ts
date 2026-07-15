import type { PrismaClient } from "@prisma/client";

// URL-safe slug: lowercase alphanumeric words separated by single hyphens.
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Turns arbitrary text into a URL-safe slug.
 * Handles diacritics (é -> e), spaces/punctuation, and repeated separators.
 */
export function slugify(text: string): string {
  return text
    .normalize("NFKD") // split accented chars into base char + diacritic
    .replace(/[\u0300-\u036f]/g, "") // strip diacritics
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-") // non-alphanumeric -> hyphen
    .replace(/^-+|-+$/g, ""); // trim leading/trailing hyphens
}

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}

/**
 * Returns a slug that is unique across all posts.
 *
 * Application-level uniqueness gives friendly slugs (`my-post`, `my-post-2`, …)
 * for the common case, while the DB's `@unique` constraint remains the ultimate
 * guard against races (handled by the caller catching P2002).
 *
 * @param excludePostId  When updating a post, ignore its own row so a post can
 *                       keep its slug.
 */
export async function generateUniquePostSlug(
  desiredSlug: string,
  postDelegate: PrismaClient["post"],
  excludePostId?: string,
): Promise<string> {
  const base = desiredSlug || "post";
  let candidate = base;
  let suffix = 2;

  // Loop is bounded in practice by the number of existing collisions.
  while (true) {
    const existing = await postDelegate.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });

    const isFree = !existing || existing.id === excludePostId;
    if (isFree) {
      return candidate;
    }

    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
}
