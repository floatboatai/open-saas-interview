import { SeoTitle } from "../../blog/SeoTitle";
import { publicSiteUrl, SITE_DESCRIPTION, SITE_NAME } from "../../blog/site";

const siteUrl =
  import.meta.env.REACT_APP_BLOG_SITE_URL || "http://127.0.0.1:3000";

const schema = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "SoftwareApplication",
      "@id": `${siteUrl}/#software`,
      name: SITE_NAME,
      description: SITE_DESCRIPTION,
      url: publicSiteUrl("/", siteUrl),
      applicationCategory: "BusinessApplication",
      operatingSystem: "Cross-platform",
      image: publicSiteUrl("/public-banner.webp", siteUrl),
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
    },
    {
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      url: publicSiteUrl("/", siteUrl),
      name: SITE_NAME,
      description: SITE_DESCRIPTION,
    },
  ],
};

export function SchemaMarkup() {
  const canonical = publicSiteUrl("/", siteUrl);
  const image = publicSiteUrl("/public-banner.webp", siteUrl);
  return (
    <>
      <SeoTitle>{SITE_NAME}</SeoTitle>
      <meta name="description" content={SITE_DESCRIPTION} />
      <link rel="canonical" href={canonical} />
      <meta property="og:type" content="website" />
      <meta property="og:title" content={SITE_NAME} />
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:url" content={canonical} />
      <meta property="og:description" content={SITE_DESCRIPTION} />
      <meta property="og:image" content={image} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={SITE_NAME} />
      <meta name="twitter:description" content={SITE_DESCRIPTION} />
      <meta name="twitter:image" content={image} />
      <script type="application/ld+json">{JSON.stringify(schema)}</script>
    </>
  );
}
