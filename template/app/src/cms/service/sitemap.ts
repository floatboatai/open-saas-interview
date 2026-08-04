export interface SitemapPostEntry {
  slug: string;
  updatedAt: Date;
  publishTime: Date | null;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildSitemapXml(siteUrl: string, posts: SitemapPostEntry[]): string {
  const urlEntries = posts
    .map((post) => {
      const loc = `${siteUrl}/blog/${post.slug}`;
      const lastmod = (post.publishTime ?? post.updatedAt).toISOString();
      return `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>`;
    })
    .join("\n");

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `${urlEntries}\n` +
    `</urlset>\n`
  );
}

export interface CmsPostOgMeta {
  title: string;
  description: string;
  image: string | null;
  url: string;
}

export function buildPostOgMeta(
  siteUrl: string,
  post: { slug: string; title: string; summary: string; coverImg: string | null },
): CmsPostOgMeta {
  return {
    title: post.title,
    description: post.summary,
    image: post.coverImg,
    url: `${siteUrl}/blog/${post.slug}`,
  };
}
