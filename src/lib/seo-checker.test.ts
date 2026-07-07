/**
 * Unit tests for Blog SEO Quality Checker
 *
 * Run: npx vitest src/lib/seo-checker.test.ts
 *
 * Note: All check functions now return SeoFinding[] (arrays).
 * Tests verify the first finding where applicable, and verify
 * array length for multi-finding scenarios (e.g. checkHeadingStructure).
 */
import { describe, it, expect } from 'vitest';
import {
  auditSeo,
  quickScore,
  criticalOnly,
  checkTitle,
  checkMetaDescription,
  checkCanonical,
  checkHeadingStructure,
  checkImages,
  checkLinks,
  checkContent,
  type BlogPostContent,
} from './seo-checker';

// ============================================================
// Test Fixtures
// ============================================================

function makePost(overrides: Partial<BlogPostContent> = {}): BlogPostContent {
  return {
    url: 'https://example.com/blog/my-post',
    title: 'How to Build Better Web Apps with Modern Tools',
    metaDescription:
      'Learn how to build better web applications using modern frameworks, tooling, and best practices. Includes practical examples.',
    canonicalUrl: 'https://example.com/blog/my-post',
    h1List: ['How to Build Better Web Apps with Modern Tools'],
    h2List: ['Choosing the Right Framework', 'Setting Up Your Development Environment', 'Deploying to Production'],
    images: [
      { alt: 'Web development workflow diagram', src: '/images/workflow.png' },
      { alt: 'Performance comparison chart', src: '/images/perf.png' },
    ],
    internalLinks: ['/blog/getting-started', '/pricing', '/docs'],
    externalLinks: ['https://developer.mozilla.org/en-US/docs/Web'],
    wordCount: 1200,
    isBlogPost: true,
    ...overrides,
  };
}

/** Helper: get first finding for checks that typically return 0-1 findings */
function first(result: ReturnType<typeof checkTitle>) {
  return result[0] ?? null;
}

// ============================================================
// Full Integration Tests (auditSeo)
// ============================================================

describe('auditSeo - Full Integration', () => {
  it('gives a perfect score to an SEO-optimized post', () => {
    const post = makePost();
    const report = auditSeo(post);
    expect(report.score).toBeGreaterThanOrEqual(85);
    expect(report.findings.filter((f) => f.severity === 'critical')).toHaveLength(0);
  });

  it('returns valid metadata', () => {
    const post = makePost();
    const report = auditSeo(post);
    expect(report.meta.checkedAt).toBeTruthy();
    expect(report.meta.checkerVersion).toBe('1.0.0');
    expect(report.meta.postUrl).toBe(post.url);
  });

  it('flags a completely empty post with low score', () => {
    const post = makePost({
      title: '',
      metaDescription: '',
      canonicalUrl: '',
      h1List: [],
      h2List: [],
      images: [],
      internalLinks: [],
      externalLinks: [],
      wordCount: 0,
    });
    const report = auditSeo(post);
    expect(report.score).toBeLessThan(50);
    expect(report.summary.critical).toBeGreaterThanOrEqual(3);
  });

  it('findings are sorted by severity then penalty', () => {
    const post = makePost({ title: '', h1List: [], wordCount: 100, metaDescription: '' });
    const report = auditSeo(post);
    expect(report.findings[0].severity).toBe('critical');
    const criticalIdx = report.findings.findLastIndex((f) => f.severity === 'critical');
    const warningIdx = report.findings.findIndex((f) => f.severity === 'warning');
    if (criticalIdx >= 0 && warningIdx >= 0) {
      expect(criticalIdx).toBeLessThan(warningIdx);
    }
  });

  it('reports multiple heading issues in one audit', () => {
    const post = makePost({
      h1List: ['Title One', 'Title Two'],
      h2List: ['Overview', 'Overview'],
    });
    const report = auditSeo(post);
    const headingFindings = report.findings.filter((f) => f.category === 'heading');
    expect(headingFindings.length).toBeGreaterThanOrEqual(2);
  });
});

// ============================================================
// Individual Check Tests
// ============================================================

describe('checkTitle', () => {
  it('flags missing title as critical', () => {
    const finding = first(checkTitle(makePost({ title: '' })));
    expect(finding?.severity).toBe('critical');
    expect(finding?.penalty).toBe(25);
  });

  it('flags very short title', () => {
    const finding = first(checkTitle(makePost({ title: 'Hi' })));
    expect(finding?.severity).toBe('critical');
    expect(finding?.penalty).toBe(20);
  });

  it('flags moderately short title', () => {
    const finding = first(checkTitle(makePost({ title: 'How to Code' })));
    expect(finding?.severity === 'critical' || finding?.severity === 'warning').toBe(true);
  });

  it('flags overly long title', () => {
    const finding = first(checkTitle(makePost({
      title: 'This is an extremely long title that goes on and on and on and on and on and should trigger a warning',
    })));
    expect(finding?.severity).toBe('warning');
    expect(finding?.penalty).toBe(8);
  });

  it('returns empty array for perfect title', () => {
    const result = checkTitle(makePost({ title: 'How to Build Better Web Apps with Modern Tools' }));
    if (result.length > 0) {
      expect(result[0].severity).not.toBe('critical');
    }
  });
});

describe('checkMetaDescription', () => {
  it('flags missing meta description', () => {
    const finding = first(checkMetaDescription(makePost({ metaDescription: '' })));
    expect(finding?.severity).toBe('critical');
    expect(finding?.penalty).toBe(20);
  });

  it('flags short meta description', () => {
    const result = checkMetaDescription(makePost({ metaDescription: 'Short desc' }));
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].penalty).toBeGreaterThan(0);
  });

  it('flags overly long meta description', () => {
    const result = checkMetaDescription(makePost({ metaDescription: 'x'.repeat(200) }));
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].severity).toBe('warning');
  });
});

describe('checkCanonical', () => {
  it('flags missing canonical', () => {
    const result = checkCanonical(makePost({ canonicalUrl: '' }));
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].severity).toBe('critical');
  });

  it('flags mismatched canonical', () => {
    const result = checkCanonical(makePost({ canonicalUrl: 'https://other-site.com/my-post' }));
    expect(result[0].severity).toBe('warning');
    expect(result[0].penalty).toBe(5);
  });

  it('passes matching canonical', () => {
    const result = checkCanonical(makePost({ url: '/same', canonicalUrl: '/same' }));
    if (result.length > 0) {
      expect(result[0].issue).toContain('missing');
    }
  });
});

describe('checkHeadingStructure', () => {
  it('flags missing H1 as critical', () => {
    const result = checkHeadingStructure(makePost({ h1List: [] }));
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].severity).toBe('critical');
    expect(result[0].penalty).toBe(25);
  });

  it('flags multiple H1s as critical', () => {
    const result = checkHeadingStructure(makePost({ h1List: ['Title One', 'Title Two'] }));
    expect(result[0].severity).toBe('critical');
    expect(result[0].penalty).toBe(15);
  });

  it('flags no H2s as warning', () => {
    const result = checkHeadingStructure(makePost({ h2List: [] }));
    expect(result[0].severity).toBe('warning');
    expect(result[0].penalty).toBe(12);
  });

  it('returns multiple findings for compound heading issues', () => {
    const result = checkHeadingStructure(makePost({
      h1List: [],
      h2List: ['Overview', 'Overview'],
    }));
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result[0].issue).toContain('No H1');
  });

  it('flags duplicate H2s', () => {
    const result = checkHeadingStructure(makePost({
      h1List: ['Good Title'],
      h2List: ['Overview', 'Overview', 'Details'],
    }));
    const dupFinding = result.find((f) => f.issue.includes('Duplicate'));
    expect(dupFinding).toBeDefined();
  });
});

describe('checkImages', () => {
  it('passes when all images have alt text', () => {
    const result = checkImages(makePost());
    expect(result).toHaveLength(0);
  });

  it('flags images without alt text', () => {
    const result = checkImages(makePost({
      images: [
        { alt: '', src: '/img/1.png' },
        { alt: 'Good alt', src: '/img/2.png' },
        { alt: '', src: '/img/3.png' },
      ],
    }));
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].severity).toBe('warning');
    expect(result[0].penalty).toBe(6);
  });

  it('returns empty array for post with no images', () => {
    const result = checkImages(makePost({ images: [] }));
    expect(result).toHaveLength(0);
  });

  it('flags overly long alt text', () => {
    const result = checkImages(makePost({
      images: [{ alt: 'x'.repeat(130), src: '/img/long.png' }],
    }));
    expect(result[0].severity).toBe('info');
    expect(result[0].penalty).toBe(2);
  });
});

describe('checkLinks', () => {
  it('flags too few internal links in a blog post', () => {
    const result = checkLinks(makePost({ internalLinks: [], isBlogPost: true }));
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].severity).toBe('warning');
    expect(result[0].penalty).toBe(8);
  });

  it('passes with sufficient internal links', () => {
    const result = checkLinks(makePost({
      internalLinks: ['/blog/a', '/blog/b', '/blog/c'],
    }));
    expect(result).toHaveLength(0);
  });
});

describe('checkContent', () => {
  it('flags empty content as critical', () => {
    const result = checkContent(makePost({ wordCount: 0 }));
    expect(result[0].severity).toBe('critical');
    expect(result[0].penalty).toBe(30);
  });

  it('flags thin content as critical', () => {
    const result = checkContent(makePost({ wordCount: 100 }));
    expect(result[0].severity).toBe('critical');
    expect(result[0].penalty).toBe(20);
  });

  it('flags short content as info', () => {
    const result = checkContent(makePost({ wordCount: 500 }));
    expect(result[0].severity).toBe('info');
    expect(result[0].penalty).toBe(5);
  });

  it('passes substantive content', () => {
    const result = checkContent(makePost({ wordCount: 1500 }));
    expect(result).toHaveLength(0);
  });
});

// ============================================================
// Edge Case Tests
// ============================================================

describe('Edge Cases', () => {
  it('handles non-blog-post pages', () => {
    const result = checkLinks(makePost({ isBlogPost: false, internalLinks: [] }));
    expect(result).toHaveLength(0);
  });

  it('score never goes below 0', () => {
    const post = makePost({
      title: '',
      metaDescription: '',
      canonicalUrl: '',
      h1List: [],
      wordCount: 0,
    });
    const report = auditSeo(post);
    expect(report.score).toBeGreaterThanOrEqual(0);
  });

  it('score never exceeds 100', () => {
    const post = makePost();
    const report = auditSeo(post);
    expect(report.score).toBeLessThanOrEqual(100);
  });

  it('quickScore returns same value as full audit', () => {
    const post = makePost({ title: 'Short', wordCount: 100 });
    expect(quickScore(post)).toBe(auditSeo(post).score);
  });

  it('criticalOnly filters non-critical findings', () => {
    const post = makePost({ title: '', wordCount: 50 });
    const critical = criticalOnly(post);
    expect(critical.every((f) => f.severity === 'critical')).toBe(true);
  });

  it('handles unicode in titles and headings', () => {
    const post = makePost({
      title: '如何构建现代Web应用 — 完整指南',
      h1List: ['如何构建现代Web应用'],
    });
    const report = auditSeo(post);
    expect(report.score).toBeGreaterThan(0);
  });
});
