import { PostStatus } from "@prisma/client";
import { config } from "wasp/server";
import { type GetSitemap } from "wasp/server/api";

// Dynamic sitemap: generated from the DB on each request, so publishing or
// unpublishing a post is reflected immediately with no file to rebuild or
// cache to invalidate. The DB is the single source of truth.
export const getSitemap: GetSitemap = async (_req, res, context) => {
  const posts = await context.entities.Post.findMany({
    where: { status: PostStatus.PUBLISHED },
    select: { slug: true, updatedAt: true, publishedAt: true, canonicalUrl: true },
    orderBy: { publishedAt: "desc" },
  });

  const entries = posts
    .map((post) => {
      const loc = post.canonicalUrl ?? `${config.frontendUrl}/blog/${post.slug}`;
      const lastmod = (post.publishedAt ?? post.updatedAt).toISOString();
      return `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>`;
    })
    .join("\n");

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `${entries}\n` +
    `</urlset>`;

  res.set("Content-Type", "application/xml").send(xml);
};

const XML_ESCAPES: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  "'": "&apos;",
  '"': "&quot;",
};

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (char) => XML_ESCAPES[char]);
}
