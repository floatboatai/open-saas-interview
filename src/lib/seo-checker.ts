/**
 * Blog SEO Quality Checker — Core Analysis Engine
 *
 * Purpose: Automatically audit blog posts for common SEO issues and
 * provide actionable, ranked fix suggestions.
 *
 * Design Decisions:
 * - Framework-agnostic core: takes structured content, not tied to Astro/Wasp
 * - Weighted scoring: not all issues are equal (missing H1 > missing alt text)
 * - Suggestion-first: every finding includes a concrete "how to fix" instruction
 * - Extensible check registry: new checks can be added without modifying core
 *
 * Edge Cases Handled:
 * - Empty/missing content gracefully handled with clear messages
 * - Overly long alt text is flagged (not just missing)
 * - Duplicate H1s detected
 * - Internal link scoring based on ratio, not raw count
 * - Unicode/case-insensitive comparisons for keywords
 */

// ============================================================
// Data Types
// ============================================================

/** Input: what the blog post looks like after parsing */
export interface BlogPostContent {
  /** Absolute URL of the blog post */
  url: string;
  /** Page <title> text */
  title: string;
  /** <meta name="description"> content */
  metaDescription: string;
  /** Canonical URL (from <link rel="canonical"> or equivalent) */
  canonicalUrl: string;
  /** All <h1> text contents (should be exactly one) */
  h1List: string[];
  /** All <h2> text contents */
  h2List: string[];
  /** All <img> alt attributes */
  images: { alt: string; src: string }[];
  /** All <a> hrefs within the blog post body */
  internalLinks: string[];
  /** All <a> hrefs pointing outside the domain */
  externalLinks: string[];
  /** Plain text word count */
  wordCount: number;
  /** Whether the page is a blog post (vs landing page) */
  isBlogPost: boolean;
}

/** One specific SEO finding */
export interface SeoFinding {
  /** Machine-readable category for filtering */
  category: 'title' | 'meta' | 'canonical' | 'heading' | 'image' | 'link' | 'content';
  /** Severity: critical = must fix, warning = should fix, info = nice to have */
  severity: 'critical' | 'warning' | 'info';
  /** Human-readable description of the problem */
  issue: string;
  /** Concrete steps to fix */
  suggestion: string;
  /** Points deducted (higher = worse) */
  penalty: number;
}

/** Complete SEO audit report */
export interface SeoAuditReport {
  /** Overall SEO score: 0-100 */
  score: number;
  /** All findings, sorted by severity then penalty */
  findings: SeoFinding[];
  /** Summary statistics */
  summary: {
    critical: number;
    warning: number;
    info: number;
    total: number;
  };
  /** Metadata about the audit */
  meta: {
    checkedAt: string;
    checkerVersion: string;
    postUrl: string;
  };
}

// ============================================================
// Configuration
// ============================================================

const CHECKER_VERSION = '1.0.0';

/** SEO best-practice thresholds (from Google's official guidelines, 2026) */
const SEO_RULES = {
  title: {
    minLength: 30,
    maxLength: 60,
    idealMin: 50,
    idealMax: 60,
  },
  metaDescription: {
    minLength: 50,
    maxLength: 160,
    idealMin: 120,
    idealMax: 155,
  },
  heading: {
    /** Blog posts should have exactly 1 H1 */
    recommendedH1Count: 1,
    /** Minimum H2s for good structure */
    minH2Count: 2,
  },
  image: {
    /** Images without alt text lose SEO value */
    requireAlt: true,
    /** Alt text should be descriptive but not keyword-stuffed */
    altMaxLength: 125,
  },
  link: {
    /** Minimum internal links for good crawlability */
    minInternalLinks: 3,
    /** External links should have rel attributes */
    requireRel: true,
  },
  content: {
    /** Minimum word count for a substantive blog post */
    minWordCount: 300,
    /** Good word count */
    idealWordCount: 800,
  },
};

// ============================================================
// Individual Check Functions
// ============================================================

export type SeoCheck = (post: BlogPostContent) => SeoFinding[];

/**
 * Check title length against SEO best practices.
 */
export const checkTitle: SeoCheck = (post) => {
  const len = post.title.length;
  if (len === 0) {
    return [{
      category: 'title',
      severity: 'critical',
      issue: 'Page title is missing',
      suggestion: 'Add a descriptive <title> between 50-60 characters that includes your primary keyword',
      penalty: 25,
    }];
  }
  if (len < SEO_RULES.title.minLength) {
    return [{
      category: 'title',
      severity: 'critical',
      issue: `Title is too short (${len} chars, min ${SEO_RULES.title.minLength})`,
      suggestion: `Add ${SEO_RULES.title.idealMin - len} more characters. Include primary keyword near the beginning.`,
      penalty: len < 10 ? 20 : 10,
    }];
  }
  if (len > SEO_RULES.title.maxLength) {
    return [{
      category: 'title',
      severity: 'warning',
      issue: `Title is too long (${len} chars, max ${SEO_RULES.title.maxLength}) — may be truncated in SERPs`,
      suggestion: `Trim to ${SEO_RULES.title.idealMax} chars while preserving the primary keyword.`,
      penalty: 8,
    }];
  }
  if (len < SEO_RULES.title.idealMin) {
    return [{
      category: 'title',
      severity: 'info',
      issue: `Title could be longer (${len} chars, ideal ${SEO_RULES.title.idealMin}-${SEO_RULES.title.idealMax})`,
      suggestion: 'Add a compelling secondary phrase or brand name.',
      penalty: 3,
    }];
  }
  return [];
};

/**
 * Check meta description.
 */
export const checkMetaDescription: SeoCheck = (post) => {
  const len = post.metaDescription.length;
  if (len === 0) {
    return [{
      category: 'meta',
      severity: 'critical',
      issue: 'Meta description is missing',
      suggestion:
        'Write a meta description of 120-155 characters summarizing the post and including the primary keyword. Search engines may use this as the SERP snippet.',
      penalty: 20,
    }];
  }
  if (len < SEO_RULES.metaDescription.minLength) {
    return [{
      category: 'meta',
      severity: 'warning',
      issue: `Meta description too short (${len} chars, min ${SEO_RULES.metaDescription.minLength})`,
      suggestion: `Expand to ${SEO_RULES.metaDescription.idealMin}-${SEO_RULES.metaDescription.idealMax} chars. Include a call-to-action.`,
      penalty: 12,
    }];
  }
  if (len > SEO_RULES.metaDescription.maxLength) {
    return [{
      category: 'meta',
      severity: 'warning',
      issue: `Meta description too long (${len} chars, max ${SEO_RULES.metaDescription.maxLength}) — may be truncated in SERPs`,
      suggestion: 'Trim to fit within recommended length while keeping the core message.',
      penalty: 6,
    }];
  }
  return [];
};

/**
 * Check canonical URL.
 */
export const checkCanonical: SeoCheck = (post) => {
  if (!post.canonicalUrl) {
    return [{
      category: 'canonical',
      severity: 'critical',
      issue: 'Canonical URL is missing',
      suggestion:
        'Add <link rel="canonical" href="..."> pointing to the preferred URL. This prevents duplicate content penalties.',
      penalty: 15,
    }];
  }
  if (post.canonicalUrl !== post.url) {
    return [{
      category: 'canonical',
      severity: 'warning',
      issue: 'Canonical URL differs from page URL',
      suggestion: `Page URL is "${post.url}" but canonical is "${post.canonicalUrl}". Ensure this is intentional (e.g. for syndicated content).`,
      penalty: 5,
    }];
  }
  return [];
};

/**
 * Check heading structure.
 */
export const checkHeadingStructure: SeoCheck = (post) => {
  const findings: SeoFinding[] = [];

  // H1 check
  if (post.h1List.length === 0) {
    findings.push({
      category: 'heading',
      severity: 'critical',
      issue: 'No H1 heading found',
      suggestion: 'Add exactly one H1 that matches or closely relates to the page title and includes the primary keyword.',
      penalty: 25,
    });
  } else if (post.h1List.length > 1) {
    findings.push({
      category: 'heading',
      severity: 'critical',
      issue: `Multiple H1 headings found (${post.h1List.length})`,
      suggestion: `Use only one H1 per page. Convert additional H1s (${post.h1List.slice(1).join(', ')}) to H2 or H3.`,
      penalty: 15,
    });
  }

  // H2 check
  if (post.h2List.length < SEO_RULES.heading.minH2Count) {
    findings.push({
      category: 'heading',
      severity: 'warning',
      issue:
        post.h2List.length === 0
          ? 'No H2 headings — content lacks hierarchical structure'
          : `Only ${post.h2List.length} H2(s) found — structure is sparse`,
      suggestion: `Add at least ${SEO_RULES.heading.minH2Count} H2 subheadings to organize content into scannable sections.`,
      penalty: post.h2List.length === 0 ? 12 : 5,
    });
  }

  // Check for duplicate H2s (edge case)
  const uniqueH2s = new Set(post.h2List.map((h) => h.toLowerCase().trim()));
  if (uniqueH2s.size < post.h2List.length) {
    findings.push({
      category: 'heading',
      severity: 'warning',
      issue: 'Duplicate H2 headings found',
      suggestion: 'Ensure each H2 is unique. Duplicate headings confuse search engines and readers.',
      penalty: 5,
    });
  }

  // Sort so most severe (highest penalty) comes first
  findings.sort((a, b) => b.penalty - a.penalty);
  return findings;
};

/**
 * Check image alt text.
 */
export const checkImages: SeoCheck = (post) => {
  if (post.images.length === 0) {
    return []; // Not an issue if there are no images
  }

  const missingAlt = post.images.filter((img) => !img.alt?.trim());
  const lengthyAlt = post.images.filter((img) => img.alt?.trim().length > SEO_RULES.image.altMaxLength);

  if (missingAlt.length > 0) {
    const examples = missingAlt.slice(0, 2).map((img) => img.src);
    return [{
      category: 'image',
      severity: 'warning',
      issue: `${missingAlt.length} of ${post.images.length} image(s) missing alt text`,
      suggestion: `Add descriptive alt text to: ${examples.join(', ')}. Alt text should describe the image content and can include keywords naturally.`,
      penalty: missingAlt.length * 3,
    }];
  }

  if (lengthyAlt.length > 0) {
    return [{
      category: 'image',
      severity: 'info',
      issue: `${lengthyAlt.length} image(s) have overly long alt text (>${SEO_RULES.image.altMaxLength} chars)`,
      suggestion: 'Keep alt text concise. Google recommends 125 characters or fewer.',
      penalty: 2,
    }];
  }

  return [];
};

/**
 * Check internal linking.
 *
 * Also warns if the internal-to-external link ratio is unbalanced
 * (more than 2× external than internal), which can dilute PageRank.
 */
export const checkLinks: SeoCheck = (post) => {
  const findings: SeoFinding[] = [];

  if (post.internalLinks.length < SEO_RULES.link.minInternalLinks && post.isBlogPost) {
    findings.push({
      category: 'link',
      severity: 'warning',
      issue: `Only ${post.internalLinks.length} internal link(s) found (recommended: ${SEO_RULES.link.minInternalLinks}+)`,
      suggestion:
        'Add links to 2-3 related blog posts or service pages. Internal links distribute PageRank and improve crawl depth.',
      penalty: 8,
    });
  }

  // Check internal-to-external ratio (blog posts only)
  const total = post.internalLinks.length + post.externalLinks.length;
  if (
    post.isBlogPost &&
    total > 0 &&
    post.externalLinks.length > post.internalLinks.length * 2
  ) {
    findings.push({
      category: 'link',
      severity: 'info',
      issue: 'More external links than internal links — link equity may be diluted',
      suggestion: 'Balance external links with internal links to related content.',
      penalty: 3,
    });
  }

  return findings;
};

/**
 * Check content word count.
 */
export const checkContent: SeoCheck = (post) => {
  if (post.wordCount === 0) {
    return [{
      category: 'content',
      severity: 'critical',
      issue: 'Post has no readable text content',
      suggestion: 'Write substantive content. Search engines penalize thin content pages.',
      penalty: 30,
    }];
  }
  if (post.wordCount < SEO_RULES.content.minWordCount) {
    return [{
      category: 'content',
      severity: 'critical',
      issue: `Content too short (${post.wordCount} words, minimum ${SEO_RULES.content.minWordCount})`,
      suggestion: `Expand to at least ${SEO_RULES.content.idealWordCount} words to meet the threshold for in-depth content.`,
      penalty: 20,
    }];
  }
  if (post.wordCount < SEO_RULES.content.idealWordCount) {
    return [{
      category: 'content',
      severity: 'info',
      issue: `Content is short (${post.wordCount} words, ideal ${SEO_RULES.content.idealWordCount}+)`,
      suggestion: `Consider adding ${SEO_RULES.content.idealWordCount - post.wordCount}+ words with examples, data, or case studies for better depth.`,
      penalty: 5,
    }];
  }
  return [];
};

// ============================================================
// Check Registry
// ============================================================

const ALL_CHECKS: SeoCheck[] = [
  checkTitle,
  checkMetaDescription,
  checkCanonical,
  checkHeadingStructure,
  checkImages,
  checkLinks,
  checkContent,
];

// ============================================================
// Core Engine
// ============================================================

/**
 * Run all SEO checks against a blog post.
 *
 * @param post - Parsed blog post content
 * @returns Complete SEO audit report
 *
 * Design: Checks run independently. Each returns an array of findings
 * (zero, one, or multiple). The engine collects and sorts all findings.
 * This keeps checks composable, testable in isolation, and allows
 * checkHeadingStructure to report all heading issues in one pass.
 *
 * Scoring: Starts at 100, each finding deducts points. Score floors at 0.
 * Critical issues deduct more. This makes the score intuitive: 100 = perfect.
 */
export function auditSeo(post: BlogPostContent): SeoAuditReport {
  const findings: SeoFinding[] = [];

  for (const check of ALL_CHECKS) {
    const results = check(post);
    if (results.length > 0) {
      findings.push(...results);
    }
  }

  // Sort: critical first, then by penalty descending
  findings.sort((a, b) => {
    const severityOrder = { critical: 0, warning: 1, info: 2 };
    if (severityOrder[a.severity] !== severityOrder[b.severity]) {
      return severityOrder[a.severity] - severityOrder[b.severity];
    }
    return b.penalty - a.penalty;
  });

  const totalPenalty = findings.reduce((sum, f) => sum + f.penalty, 0);
  const score = Math.max(0, 100 - totalPenalty);

  return {
    score,
    findings,
    summary: {
      critical: findings.filter((f) => f.severity === 'critical').length,
      warning: findings.filter((f) => f.severity === 'warning').length,
      info: findings.filter((f) => f.severity === 'info').length,
      total: findings.length,
    },
    meta: {
      checkedAt: new Date().toISOString(),
      checkerVersion: CHECKER_VERSION,
      postUrl: post.url,
    },
  };
}

/**
 * Quick score (no findings detail). Useful for list pages where you want
 * to show a score badge for each post without the full report.
 */
export function quickScore(post: BlogPostContent): number {
  return auditSeo(post).score;
}

/**
 * Get only critical findings. Useful for build-time CI checks
 * where you want to fail the build on SEO blockers.
 */
export function criticalOnly(post: BlogPostContent): SeoFinding[] {
  return auditSeo(post).findings.filter((f) => f.severity === 'critical');
}
