export const SITE_NAME = "Your SaaS";
export const SITE_DESCRIPTION =
  "Practical product guidance, engineering notes, and search-ready SaaS stories.";

export const PUBLIC_SITEMAP_ROUTES = [
  { path: "/", changefreq: "weekly", priority: "1.0" },
  { path: "/pricing", changefreq: "monthly", priority: "0.8" },
  { path: "/blog", changefreq: "weekly", priority: "0.8" },
] as const;

export function publicSiteUrl(path: string, origin: string) {
  return new URL(path, origin.endsWith("/") ? origin : `${origin}/`).toString();
}
