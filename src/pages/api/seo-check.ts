/**
 * SEO Checker API Endpoint
 *
 * GET /api/seo-check?slug=my-post-slug
 *
 * Accepts a blog post slug, fetches the post content, runs the SEO
 * checker, and returns a full audit report with score and fix suggestions.
 *
 * Design Decisions:
 * - Server-side only: all analysis runs at request/build time, not client-side
 * - Slug-based: works with Astro content collections (posts identified by slug)
 * - Caching friendly: reports can be cached due to deterministic output
 *   (same post → same report)
 *
 * Edge Cases:
 * - Missing slug → 400 with helpful error
 * - Non-existent post → 404 with slug in error message
 * - Post parse failure → 500 with structured error
 */
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { auditSeo, type BlogPostContent } from '../../lib/seo-checker';

/**
 * Extract plain text from Astro's rendered blog post body.
 * Removes HTML tags, code blocks, and Markdown syntax.
 *
 * Strategy: strip HTML → remove Markdown → count words
 */
function extractPlainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')         // Strip HTML tags
    .replace(/```[\s\S]*?```/g, ' ')  // Strip code blocks
    .replace(/`[^`]*`/g, ' ')         // Strip inline code
    .replace(/[#*_~>\[\]()|]/g, ' ')  // Strip Markdown syntax
    .replace(/\s+/g, ' ')             // Collapse whitespace
    .trim();
}

/**
 * Count words in a string.
 */
function countWords(text: string): number {
  if (!text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

/**
 * Extract all <a href="..."> links from HTML.
 * Filters to internal (relative/absolute with same domain) and external.
 */
function extractLinks(html: string): { internal: string[]; external: string[] } {
  const hrefRegex = /<a\s+(?:[^>]*?\s+)?href="([^"]*)"/gi;
  const links: string[] = [];
  let match;
  while ((match = hrefRegex.exec(html)) !== null) {
    links.push(match[1]);
  }

  const internal = links.filter(
    (l) => l.startsWith('/') || l.startsWith('#') || l.startsWith('./') || l.startsWith('../')
  );
  const external = links.filter(
    (l) => l.startsWith('http://') || l.startsWith('https://')
  );

  return { internal, external };
}

/**
 * Extract all <img alt="..."> attributes from HTML.
 */
function extractImages(html: string): { alt: string; src: string }[] {
  const imgRegex = /<img\s+(?:[^>]*?\s+)?(?:alt="([^"]*)"\s+src="([^"]*)"|src="([^"]*)"\s+alt="([^"]*)")[^>]*>/gi;
  const images: { alt: string; src: string }[] = [];
  let match;
  while ((match = imgRegex.exec(html)) !== null) {
    const alt = match[1] || match[4] || '';
    const src = match[2] || match[3] || '';
    images.push({ alt, src });
  }
  // Also catch img tags without alt
  const imgWithoutAltRegex = /<img\s+(?!.*alt=)[^>]*src="([^"]*)"[^>]*>/gi;
  while ((match = imgWithoutAltRegex.exec(html)) !== null) {
    images.push({ alt: '', src: match[1] });
  }
  return images;
}

/**
 * Extract all H1 and H2 headings from HTML.
 */
function extractHeadings(html: string): { h1: string[]; h2: string[] } {
  const h1Regex = /<h1[^>]*>(.*?)<\/h1>/gi;
  const h2Regex = /<h2[^>]*>(.*?)<\/h2>/gi;

  const h1: string[] = [];
  const h2: string[] = [];
  let match;

  while ((match = h1Regex.exec(html)) !== null) {
    h1.push(match[1].replace(/<[^>]*>/g, '').trim());
  }
  while ((match = h2Regex.exec(html)) !== null) {
    h2.push(match[1].replace(/<[^>]*>/g, '').trim());
  }

  return { h1, h2 };
}

export const GET: APIRoute = async ({ request, url: requestUrl }) => {
  const slug = requestUrl.searchParams.get('slug');

  // Edge case: missing slug
  if (!slug) {
    return new Response(
      JSON.stringify({
        error: 'Missing required parameter: slug',
        usage: '/api/seo-check?slug=my-blog-post-slug',
      }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  try {
    // Fetch the blog post from Astro content collection
    const blogPosts = await getCollection('blog');
    const post = blogPosts.find((p) => p.slug === slug || p.id === slug);

    // Edge case: post not found
    if (!post) {
      return new Response(
        JSON.stringify({
          error: `Blog post not found: "${slug}"`,
          suggestion: `Check available posts via /api/blog-list or verify the slug.`,
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Render the post body to HTML (needed for heading/link/image extraction)
    const { Content } = await post.render();
    // Astro components can't be serialized; we extract from the raw body
    const rawBody = post.body || '';

    // Build the structured content for the SEO checker
    const content: BlogPostContent = {
      url: `${requestUrl.origin}/blog/${slug}`,
      title: post.data.title || '',
      metaDescription: post.data.description || post.data.excerpt || '',
      canonicalUrl: post.data.canonicalUrl || `${requestUrl.origin}/blog/${slug}`,
      h1List: extractHeadings(rawBody).h1,
      h2List: extractHeadings(rawBody).h2,
      images: extractImages(rawBody),
      internalLinks: extractLinks(rawBody).internal,
      externalLinks: extractLinks(rawBody).external,
      wordCount: countWords(extractPlainText(rawBody)),
      isBlogPost: true,
    };

    // Run the SEO audit
    const report = auditSeo(content);

    return new Response(JSON.stringify(report, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch (error) {
    // Edge case: unexpected errors during parsing
    return new Response(
      JSON.stringify({
        error: 'Failed to analyze blog post',
        details: error instanceof Error ? error.message : String(error),
        suggestion: 'Check that the blog post is properly formatted.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
