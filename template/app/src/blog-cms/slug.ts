// URL slug helpers for blog posts. Kept as pure functions so the tricky bits
// (normalization + collision resolution) are unit-testable without a DB.
import { pinyin } from "pinyin-pro";

// A valid slug is lowercase alphanumeric words joined by single hyphens,
// with no leading/trailing/duplicate hyphens.
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}

/**
 * Normalize arbitrary text into a slug candidate. Chinese (and other CJK) text
 * is first transliterated to pinyin so titles like "内容升级" become readable,
 * SEO-friendly slugs ("nei-rong-sheng-ji") instead of collapsing to an empty
 * string. Any remaining non-ASCII is stripped, so the result can still be empty
 * for exotic scripts — callers fall back with `slugify(title) || "post"`.
 */
export function slugify(input: string): string {
  // `nonZh: "consecutive"` leaves runs of non-Chinese text (e.g. "Floatboat")
  // intact rather than splitting them character-by-character.
  const romanized = pinyin(input, { toneType: "none", nonZh: "consecutive" });
  return romanized
    .normalize("NFKD") // split accents from their base letters
    .replace(/[\u0300-\u036f]/g, "") // drop the accent marks
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-") // any run of non-alphanumerics -> single hyphen
    .replace(/^-+|-+$/g, ""); // trim leading/trailing hyphens
}

/**
 * Given a desired (already-normalized) slug and the set of slugs already taken,
 * return the desired slug if free, otherwise append `-2`, `-3`, ... until unique.
 *
 * `taken` is passed in (rather than queried here) to keep this pure and testable;
 * the operations layer supplies it from the DB.
 */
export function ensureUniqueSlug(desired: string, taken: Iterable<string>): string {
  const base = desired || "post";
  const takenSet = new Set(taken);
  if (!takenSet.has(base)) {
    return base;
  }
  let n = 2;
  while (takenSet.has(`${base}-${n}`)) {
    n++;
  }
  return `${base}-${n}`;
}

/**
 * Slug for a Tag. A Tag's `slug` is `@unique`, so — unlike a post, whose empty
 * slug can safely fall back to a shared literal that the collision resolver then
 * disambiguates — two tag names that both `slugify` to an empty string (e.g. any
 * two non-ASCII/Chinese tags) must NOT collapse to the same literal, or creating
 * both in one write trips the unique constraint. When `slugify` yields nothing,
 * derive a stable hash of the name instead: distinct names get distinct slugs,
 * and the same name always maps to the same slug so a later write connects the
 * existing tag rather than trying to recreate it.
 */
export function tagSlug(name: string): string {
  const base = slugify(name);
  if (base) return base;
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) | 0;
  }
  return `tag-${(h >>> 0).toString(36)}`;
}
