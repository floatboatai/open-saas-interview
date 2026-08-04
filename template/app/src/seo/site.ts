const fallbackSiteUrl = "https://your-saas-app.com";

function normalizeSiteUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.hostname !== "localhost") {
    throw new Error("REACT_APP_SITE_URL must use HTTPS outside localhost.");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export const siteMetadata = {
  name: "Open SaaS",
  description:
    "Launch a production-ready SaaS with authentication, payments, analytics, and AI features already integrated.",
  url: normalizeSiteUrl(
    import.meta.env.REACT_APP_SITE_URL || fallbackSiteUrl,
  ),
  socialImagePath: "/public-banner.webp",
} as const;

export function getCanonicalUrl(path: string): string {
  return new URL(path, `${siteMetadata.url}/`).toString();
}

export function getSocialImageUrl(): string {
  return getCanonicalUrl(siteMetadata.socialImagePath);
}
