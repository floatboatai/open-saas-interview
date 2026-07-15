import { isValidSlug } from "./slug";

// A single, framework-free SEO rule engine.
//
// It has NO dependency on Prisma/Wasp/DB, so the exact same code runs:
//   - on the client, for live feedback while editing a post, and
//   - on the server, via the `analyzePostSeo` operation on a saved post.
// Keeping it pure also makes every rule trivially unit-testable.

export type SeoSeverity = "error" | "warning" | "ok";

// NOTE: these are `type` aliases (not `interface`s) on purpose. Wasp operation
// payloads must be SuperJSON-serializable, and TS object `type`s satisfy that
// structural (index-signature) constraint while `interface`s do not.
export type SeoCheck = {
  id: string;
  label: string;
  severity: SeoSeverity;
  message: string;
  suggestion?: string;
};

export type SeoReport = {
  score: number; // 0..100
  checks: SeoCheck[];
  summary: { errors: number; warnings: number; passed: number };
};

export type SeoCheckInput = {
  title: string;
  slug?: string | null;
  excerpt?: string | null;
  content: string;
  metaTitle?: string | null;
  metaDescription?: string | null;
  canonicalUrl?: string | null;
};

// Common SEO guidance thresholds (kept as named constants so they're easy to
// tune and to cite during review).
export const SEO_LIMITS = {
  titleMin: 30,
  titleMax: 60,
  metaDescMin: 50,
  metaDescMax: 160,
  minWordCount: 100,
} as const;

// Weighted scoring: errors hurt a lot, warnings a little. Clamped to [0, 100].
const PENALTY = { error: 20, warning: 8 } as const;

export function analyzeSeo(input: SeoCheckInput): SeoReport {
  const checks: SeoCheck[] = [
    checkTitle(input),
    checkMetaTitle(input),
    checkMetaDescription(input),
    checkSlug(input),
    checkSingleH1(input),
    checkSubheadings(input),
    checkImageAlts(input),
    checkLinks(input),
    checkCanonical(input),
    checkContentLength(input),
  ];

  const errors = checks.filter((c) => c.severity === "error").length;
  const warnings = checks.filter((c) => c.severity === "warning").length;
  const passed = checks.filter((c) => c.severity === "ok").length;

  const score = clamp(
    100 - errors * PENALTY.error - warnings * PENALTY.warning,
    0,
    100,
  );

  return { score, checks, summary: { errors, warnings, passed } };
}

// ─── individual rules ────────────────────────────────────────────────────────

function checkTitle({ title }: SeoCheckInput): SeoCheck {
  const id = "title";
  const label = "Title";
  const len = title.trim().length;
  if (len === 0) {
    return { id, label, severity: "error", message: "Title is empty.", suggestion: "Add a descriptive title." };
  }
  if (len < SEO_LIMITS.titleMin) {
    return {
      id,
      label,
      severity: "warning",
      message: `Title is short (${len} chars).`,
      suggestion: `Aim for ${SEO_LIMITS.titleMin}-${SEO_LIMITS.titleMax} characters.`,
    };
  }
  if (len > SEO_LIMITS.titleMax) {
    return {
      id,
      label,
      severity: "warning",
      message: `Title is long (${len} chars); it may be truncated in search results.`,
      suggestion: `Keep it under ${SEO_LIMITS.titleMax} characters.`,
    };
  }
  return { id, label, severity: "ok", message: `Good length (${len} chars).` };
}

function checkMetaTitle({ metaTitle, title }: SeoCheckInput): SeoCheck {
  const id = "metaTitle";
  const label = "Meta title";
  const effective = (metaTitle || title || "").trim();
  if (effective.length > SEO_LIMITS.titleMax) {
    return {
      id,
      label,
      severity: "warning",
      message: `Effective meta title is long (${effective.length} chars).`,
      suggestion: `Set a shorter metaTitle (< ${SEO_LIMITS.titleMax} chars).`,
    };
  }
  return {
    id,
    label,
    severity: "ok",
    message: metaTitle ? "Custom meta title set." : "Falls back to the post title.",
  };
}

function checkMetaDescription({
  metaDescription,
  excerpt,
}: SeoCheckInput): SeoCheck {
  const id = "metaDescription";
  const label = "Meta description";
  const effective = (metaDescription || excerpt || "").trim();
  if (effective.length === 0) {
    return {
      id,
      label,
      severity: "error",
      message: "No meta description or excerpt.",
      suggestion: "Add a meta description (or an excerpt used as fallback).",
    };
  }
  if (effective.length < SEO_LIMITS.metaDescMin) {
    return {
      id,
      label,
      severity: "warning",
      message: `Meta description is short (${effective.length} chars).`,
      suggestion: `Aim for ${SEO_LIMITS.metaDescMin}-${SEO_LIMITS.metaDescMax} characters.`,
    };
  }
  if (effective.length > SEO_LIMITS.metaDescMax) {
    return {
      id,
      label,
      severity: "warning",
      message: `Meta description is long (${effective.length} chars); it may be truncated.`,
      suggestion: `Keep it under ${SEO_LIMITS.metaDescMax} characters.`,
    };
  }
  return { id, label, severity: "ok", message: `Good length (${effective.length} chars).` };
}

function checkSlug({ slug }: SeoCheckInput): SeoCheck {
  const id = "slug";
  const label = "Slug";
  if (!slug) {
    return { id, label, severity: "ok", message: "Will be auto-generated from the title." };
  }
  if (!isValidSlug(slug)) {
    return {
      id,
      label,
      severity: "error",
      message: `Slug "${slug}" is not URL-safe.`,
      suggestion: "Use lowercase words separated by single hyphens.",
    };
  }
  return { id, label, severity: "ok", message: "URL-safe slug." };
}

function checkSingleH1({ content }: SeoCheckInput): SeoCheck {
  const id = "h1";
  const label = "Headings (H1)";
  const h1Count = countHeadings(content, 1);
  if (h1Count > 0) {
    return {
      id,
      label,
      severity: "warning",
      message: `Content contains ${h1Count} H1 heading(s).`,
      suggestion:
        "The page title is already the H1 — start in-content headings at H2.",
    };
  }
  return { id, label, severity: "ok", message: "No competing H1 in the content." };
}

function checkSubheadings({ content }: SeoCheckInput): SeoCheck {
  const id = "h2";
  const label = "Headings (H2)";
  const words = wordCount(content);
  const h2Count = countHeadings(content, 2);
  if (words > 300 && h2Count === 0) {
    return {
      id,
      label,
      severity: "warning",
      message: "Long content without any H2 subheadings.",
      suggestion: "Break the article into sections with H2 headings.",
    };
  }
  return { id, label, severity: "ok", message: `${h2Count} H2 subheading(s).` };
}

function checkImageAlts({ content }: SeoCheckInput): SeoCheck {
  const id = "imageAlt";
  const label = "Image alt text";
  const { total, missingAlt } = analyzeImages(content);
  if (total === 0) {
    return { id, label, severity: "ok", message: "No images." };
  }
  if (missingAlt > 0) {
    return {
      id,
      label,
      severity: "warning",
      message: `${missingAlt} of ${total} image(s) missing alt text.`,
      suggestion: "Add descriptive alt text to every image.",
    };
  }
  return { id, label, severity: "ok", message: `All ${total} image(s) have alt text.` };
}

function checkLinks({ content }: SeoCheckInput): SeoCheck {
  const id = "links";
  const label = "Links";
  const links = countLinks(content);
  if (links === 0) {
    return {
      id,
      label,
      severity: "warning",
      message: "No links found.",
      suggestion: "Add relevant internal/external links for context and SEO.",
    };
  }
  return { id, label, severity: "ok", message: `${links} link(s).` };
}

function checkCanonical({ canonicalUrl }: SeoCheckInput): SeoCheck {
  const id = "canonical";
  const label = "Canonical URL";
  if (!canonicalUrl) {
    return { id, label, severity: "ok", message: "Not set (self-canonical by default)." };
  }
  if (!isValidHttpUrl(canonicalUrl)) {
    return {
      id,
      label,
      severity: "error",
      message: "Canonical URL is not a valid absolute URL.",
      suggestion: "Use a full https:// URL, or leave it empty.",
    };
  }
  return { id, label, severity: "ok", message: "Valid canonical URL." };
}

function checkContentLength({ content }: SeoCheckInput): SeoCheck {
  const id = "contentLength";
  const label = "Content length";
  const words = wordCount(content);
  if (words < SEO_LIMITS.minWordCount) {
    return {
      id,
      label,
      severity: "warning",
      message: `Thin content (${words} words).`,
      suggestion: `Aim for at least ${SEO_LIMITS.minWordCount} words.`,
    };
  }
  return { id, label, severity: "ok", message: `${words} words.` };
}

// ─── content parsing helpers (markdown + basic HTML) ─────────────────────────

/** Counts headings of a given level in markdown (`## `) and HTML (`<h2>`). */
export function countHeadings(content: string, level: number): number {
  const md = new RegExp(`^#{${level}}\\s+\\S`, "gm");
  const html = new RegExp(`<h${level}[\\s>]`, "gi");
  return (content.match(md)?.length ?? 0) + (content.match(html)?.length ?? 0);
}

/** Returns total images and how many are missing (empty) alt text. */
export function analyzeImages(content: string): {
  total: number;
  missingAlt: number;
} {
  let total = 0;
  let missingAlt = 0;

  // Markdown images: ![alt](src)
  const mdImg = /!\[([^\]]*)\]\([^)]+\)/g;
  for (const m of content.matchAll(mdImg)) {
    total += 1;
    if (m[1].trim().length === 0) missingAlt += 1;
  }

  // HTML images: <img ...>
  const htmlImg = /<img\b[^>]*>/gi;
  for (const m of content.matchAll(htmlImg)) {
    total += 1;
    const altMatch = /\balt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(m[0]);
    const alt = altMatch ? (altMatch[2] ?? altMatch[3] ?? "") : "";
    if (alt.trim().length === 0) missingAlt += 1;
  }

  return { total, missingAlt };
}

/** Counts markdown `[text](href)` links (excluding images) and HTML `<a href>`. */
export function countLinks(content: string): number {
  // Negative lookbehind for "!" so images aren't counted as links.
  const mdLinks = content.match(/(?<!!)\[[^\]]+\]\([^)]+\)/g)?.length ?? 0;
  const htmlLinks = content.match(/<a\b[^>]*\bhref\s*=/gi)?.length ?? 0;
  return mdLinks + htmlLinks;
}

/** Rough word count after stripping markdown/HTML syntax. */
export function wordCount(content: string): number {
  const text = content
    .replace(/<[^>]+>/g, " ") // html tags
    .replace(/[#>*_`~\-!\[\]()]/g, " ") // common markdown punctuation
    .replace(/\s+/g, " ")
    .trim();
  if (text.length === 0) return 0;
  return text.split(" ").length;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
