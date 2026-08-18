/**
 * JSON-LD builders for the blog.
 *
 * Kept as pure functions (no Astro imports) so they are trivially testable and
 * so the shape of the structured data is reviewable in one place.
 *
 * @see https://developers.google.com/search/docs/appearance/structured-data/article
 */

export interface StructuredDataAuthor {
  name: string;
  url?: string;
}

export interface BlogPostingInput {
  title: string;
  description?: string;
  /** Absolute canonical URL of the post. */
  url: string;
  /** Absolute URL of the social/banner image. */
  imageUrl: string;
  publishedAt?: Date;
  updatedAt?: Date;
  authors: StructuredDataAuthor[];
  tags?: string[];
  site: SiteIdentity;
}

export interface SiteIdentity {
  name: string;
  /** Absolute site origin, with trailing slash. */
  url: string;
  description?: string;
  logoUrl?: string;
  /** Profile URLs (GitHub, X, Discord, ...) used for `sameAs`. */
  sameAs?: string[];
}

type JsonLd = Record<string, unknown>;

/** `@id` for the publisher node, so other nodes can reference it instead of duplicating it. */
const organizationId = (site: SiteIdentity) => `${site.url}#organization`;

export function buildOrganization(site: SiteIdentity): JsonLd {
  return {
    "@type": "Organization",
    "@id": organizationId(site),
    name: site.name,
    url: site.url,
    ...(site.logoUrl
      ? { logo: { "@type": "ImageObject", url: site.logoUrl } }
      : {}),
    ...(site.sameAs?.length ? { sameAs: site.sameAs } : {}),
  };
}

export function buildWebSite(site: SiteIdentity): JsonLd {
  return {
    "@type": "WebSite",
    "@id": `${site.url}#website`,
    name: site.name,
    url: site.url,
    ...(site.description ? { description: site.description } : {}),
    publisher: { "@id": organizationId(site) },
  };
}

export function buildBlogPosting({
  title,
  description,
  url,
  imageUrl,
  publishedAt,
  updatedAt,
  authors,
  tags,
  site,
}: BlogPostingInput): JsonLd {
  return {
    "@type": "BlogPosting",
    "@id": `${url}#article`,
    headline: title,
    ...(description ? { description } : {}),
    url,
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
    image: [imageUrl],
    ...(publishedAt ? { datePublished: publishedAt.toISOString() } : {}),
    // Google treats a missing dateModified as "never updated"; falling back to
    // the publish date is more accurate than omitting it.
    dateModified: (updatedAt ?? publishedAt)?.toISOString(),
    author: authors.map((author) => ({
      "@type": "Person",
      name: author.name,
      ...(author.url ? { url: author.url } : {}),
    })),
    publisher: { "@id": organizationId(site) },
    ...(tags?.length ? { keywords: tags.join(", ") } : {}),
  };
}

/**
 * Breadcrumbs derived from the URL path, e.g. `/blog/my-post/` becomes
 * Home > Blog > <post title>.
 */
export function buildBreadcrumbs({
  url,
  title,
  site,
}: {
  url: string;
  title: string;
  site: SiteIdentity;
}): JsonLd {
  const segments = new URL(url).pathname.split("/").filter(Boolean);
  const items = [{ name: "Home", item: site.url }];

  segments.forEach((segment, index) => {
    const isLast = index === segments.length - 1;
    items.push({
      name: isLast ? title : toTitleCase(segment),
      item: new URL(`${segments.slice(0, index + 1).join("/")}/`, site.url)
        .href,
    });
  });

  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((entry, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: entry.name,
      item: entry.item,
    })),
  };
}

function toTitleCase(segment: string) {
  return segment
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Wrap nodes in a single `@graph` document. One `<script type="application/ld+json">`
 * per page with cross-referenced `@id`s is the shape Google recommends over
 * several disconnected blocks.
 */
export function buildGraph(nodes: JsonLd[]): string {
  return JSON.stringify({ "@context": "https://schema.org", "@graph": nodes });
}
