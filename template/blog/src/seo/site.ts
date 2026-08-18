import type { StarlightConfig } from "@astrojs/starlight/types";
import type { SiteIdentity } from "./structuredData";

/**
 * Derive the site's SEO identity from the Starlight config so `title`,
 * `description` and social profiles are configured in exactly one place
 * (`astro.config.mjs`) and never drift apart.
 */
export function getSiteIdentity({
  siteTitle,
  siteUrl,
  config,
  logoUrl,
}: {
  siteTitle: string;
  /** Absolute site origin (`Astro.site`). */
  siteUrl: URL;
  config: StarlightConfig;
  logoUrl?: string;
}): SiteIdentity {
  const origin = siteUrl.href.endsWith("/") ? siteUrl.href : `${siteUrl.href}/`;
  return {
    name: siteTitle,
    url: origin,
    description: config.description,
    logoUrl,
    sameAs: Object.values(config.social ?? {})
      .map(({ url }) => url)
      // `starlight-blog` adds the RSS feed to `social`. `sameAs` is meant for
      // off-site profiles that identify the same entity, so drop anything that
      // points back at this site.
      .filter((url) => isExternalProfile(url, siteUrl)),
  };
}

function isExternalProfile(url: string, siteUrl: URL): boolean {
  try {
    return new URL(url, siteUrl).host !== siteUrl.host;
  } catch {
    return false;
  }
}

/**
 * `twitter:site` expects an `@handle`, but Starlight emits `new URL(...).pathname`,
 * which yields `/handle`. We normalise it here and override the upstream tag.
 *
 * @see https://developer.x.com/en/docs/x-for-websites/cards/guides/getting-started
 */
export function getTwitterHandle(config: StarlightConfig): string | undefined {
  const twitter = config.social?.twitter ?? config.social?.["x.com"];
  if (!twitter?.url) return undefined;
  const handle = new URL(twitter.url).pathname.replace(/^\/+|\/+$/g, "");
  return handle ? `@${handle}` : undefined;
}
