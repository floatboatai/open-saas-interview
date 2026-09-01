import { env } from "wasp/server";
import type { SiteSitemap } from "wasp/server/api";
import { PUBLIC_SITEMAP_ROUTES, publicSiteUrl } from "./site";

type SitemapUrl = {
  loc: string;
  lastmod?: string;
  changefreq: string;
  priority: string;
};

export const siteSitemap: SiteSitemap = async (_request, response, context) => {
  const entries = await context.entities.BlogSitemapEntry.findMany({
    orderBy: { loc: "asc" },
  });

  const staticUrls: SitemapUrl[] = PUBLIC_SITEMAP_ROUTES.map((route) => ({
    loc: publicSiteUrl(route.path, env.BLOG_SITE_URL),
    changefreq: route.changefreq,
    priority: route.priority,
  }));
  const articleUrls: SitemapUrl[] = entries.map((entry) => ({
    loc: entry.loc,
    lastmod: entry.lastModified.toISOString(),
    changefreq: "monthly",
    priority: "0.7",
  }));
  const urls = [...staticUrls, ...articleUrls]
    .map(
      (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>${
      entry.lastmod
        ? `
    <lastmod>${entry.lastmod}</lastmod>`
        : ""
    }
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`,
    )
    .join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>\n`;

  response.setHeader("Content-Type", "application/xml; charset=utf-8");
  response.setHeader("Cache-Control", "public, max-age=0, s-maxage=300");
  return response.status(200).send(xml);
};

function escapeXml(value: string) {
  return value.replace(/[<>&'"]/g, (character) => {
    const entities: Record<string, string> = {
      "<": "&lt;",
      ">": "&gt;",
      "&": "&amp;",
      "'": "&apos;",
      '"': "&quot;",
    };
    return entities[character];
  });
}
