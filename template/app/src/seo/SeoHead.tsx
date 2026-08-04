import {
  getCanonicalUrl,
  getSocialImageUrl,
  siteMetadata,
} from "./site";

type StructuredData = Record<string, unknown> | Record<string, unknown>[];

interface SeoHeadProps {
  title: string;
  description: string;
  path: string;
  structuredData?: StructuredData;
}

export function SeoHead({
  title,
  description,
  path,
  structuredData,
}: SeoHeadProps) {
  const canonicalUrl = getCanonicalUrl(path);
  const socialImageUrl = getSocialImageUrl();
  const serializedStructuredData = structuredData
    ? JSON.stringify(structuredData).replace(/</g, "\\u003c")
    : null;

  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={canonicalUrl} />

      <meta property="og:type" content="website" />
      <meta property="og:title" content={title} />
      <meta property="og:site_name" content={siteMetadata.name} />
      <meta property="og:url" content={canonicalUrl} />
      <meta property="og:description" content={description} />
      <meta property="og:image" content={socialImageUrl} />
      <meta property="og:image:alt" content={`${siteMetadata.name} preview`} />

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={socialImageUrl} />
      <meta
        name="twitter:image:alt"
        content={`${siteMetadata.name} preview`}
      />

      {serializedStructuredData && (
        <script type="application/ld+json">
          {serializedStructuredData}
        </script>
      )}
    </>
  );
}

export function NoIndexHead() {
  return <meta name="robots" content="noindex, nofollow" />;
}
