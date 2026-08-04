import { pinyin } from "pinyin-pro";

const INVALID_SLUG_CHARS = /[^a-z0-9-]+/g;

export function slugify(input: string): string {
  const withPinyin = /[一-龥]/.test(input)
    ? pinyin(input, { toneType: "none", type: "array" }).join("-")
    : input;

  const base = withPinyin
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(INVALID_SLUG_CHARS, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return base || "post";
}

export function nextSlugCandidate(base: string, attempt: number): string {
  return attempt === 0 ? base : `${base}-${attempt}`;
}

export interface GenerateUniqueSlugResult {
  slug: string;
  wasAdjusted: boolean;
}

/**
 * `isSlugTaken` is injected so this stays a pure, easily unit-testable
 * function; callers (src/cms/post/operations.ts) pass a DB-backed check
 * that also excludes the post's own current id when editing.
 */
export async function generateUniqueSlug(
  desiredSlug: string,
  isSlugTaken: (slug: string) => Promise<boolean>,
): Promise<GenerateUniqueSlugResult> {
  const base = slugify(desiredSlug);
  let attempt = 0;
  let candidate = nextSlugCandidate(base, attempt);

  while (await isSlugTaken(candidate)) {
    attempt += 1;
    candidate = nextSlugCandidate(base, attempt);
  }

  return { slug: candidate, wasAdjusted: candidate !== base };
}
