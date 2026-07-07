/**
 * SEO Checker API Endpoint
 *
 * GET /api/seo-check?slug=my-post-slug
 */
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { buildBlogPostContent } from '../../lib/blog-content';
import { auditSeo } from '../../lib/seo-checker';

/** Dynamic endpoint: query param `slug` required at request time */
export const prerender = false;

export const GET: APIRoute = async ({ url: requestUrl }) => {
  const slug = requestUrl.searchParams.get('slug');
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
    const blogPosts = await getCollection('blog');
    const post = blogPosts.find((p) => p.slug === slug || p.id === slug);
    if (!post) {
      return new Response(
        JSON.stringify({
          error: `Blog post not found: "${slug}"`,
          suggestion: 'Verify the slug matches a published blog post.',
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const rendered = await post.render();
    const content = buildBlogPostContent({
      slug: post.slug,
      origin: requestUrl.origin,
      title: post.data.title,
      description: post.data.description,
      canonicalUrl: post.data.canonicalUrl,
      body: post.body ?? '',
      headings: rendered.headings,
    });
    const report = auditSeo(content);

    return new Response(JSON.stringify(report, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch (error) {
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
