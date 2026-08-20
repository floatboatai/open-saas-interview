import type { GetBlogPosts } from "wasp/server/api";
import { prisma } from "wasp/server";

/**
 * Public, unauthenticated JSON feed of PUBLISHED blog posts.
 *
 *   GET /api/external/blog/posts
 *
 * Consumed by the static Astro blog during its build (a GitHub Actions
 * runner calls this endpoint, turns the JSON into Markdown, then renders the
 * site). It returns ONLY published posts in a flat, blog-friendly shape so the
 * consumer can render Markdown 1:1 — no internal ids, no drafts.
 */
export const getBlogPosts: GetBlogPosts = async (_req, res) => {
  const posts = await prisma.post.findMany({
    where: { status: "PUBLISHED" },
    orderBy: { publishedAt: "desc" },
    include: { author: true, tags: true },
  });

  // Public read API — CORS open for GET is fine and lets the blog build
  // (or any third party) fetch it from a different origin if needed.
  res.set("Access-Control-Allow-Origin", "*");

  res.json(
    posts.map((p) => ({
      slug: p.slug,
      title: p.title,
      excerpt: p.excerpt,
      content: p.content,
      publishedAt: (p.publishedAt ?? p.createdAt).toISOString(),
      authorName: p.author?.name ?? null,
      tags: p.tags.map((t) => t.name),
    })),
  );
};
