import type { APIRoute } from "astro";
import { isIndexable } from "../seo/constants.mjs";

/**
 * Generates `robots.txt` at build time.
 *
 * Generating it (instead of committing a static file in `public/`) keeps the
 * sitemap URL tied to the site origin Astro was actually built with, and lets
 * preview deployments opt out of indexing entirely — a static file would happily
 * invite crawlers into every branch deploy.
 */
export const GET: APIRoute = ({ site }) => {
  const sitemapUrl = site ? new URL("sitemap-index.xml", site).href : undefined;

  const body = isIndexable(process.env)
    ? [
        "User-agent: *",
        "Allow: /",
        "",
        // Crawlers do not need Pagefind's search index or Astro's build assets.
        "Disallow: /pagefind/",
        "Disallow: /_astro/",
        "",
        sitemapUrl ? `Sitemap: ${sitemapUrl}` : "",
      ]
    : [
        "# Non-production deployment: indexing disabled.",
        "User-agent: *",
        "Disallow: /",
      ];

  return new Response(`${body.filter(Boolean).join("\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
