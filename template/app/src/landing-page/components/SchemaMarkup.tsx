// JSON-LD structured data for SEO. Helps search engines and LLMs understand
// your app so it can appear in rich results and AI answers. Customize the site
// metadata and content to match your product. See https://schema.org for types.
import {
  getCanonicalUrl,
  getSocialImageUrl,
  siteMetadata,
} from "../../seo/site";
import { faqs } from "../contentSections";

const schema = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "SoftwareApplication",
      "@id": `${siteMetadata.url}/#software`,
      name: siteMetadata.name,
      description: siteMetadata.description,
      url: siteMetadata.url,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Cross-platform",
      image: getSocialImageUrl(),
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
    },
    {
      "@type": "WebSite",
      "@id": `${siteMetadata.url}/#website`,
      url: siteMetadata.url,
      name: siteMetadata.name,
      description: siteMetadata.description,
    },
    {
      "@type": "FAQPage",
      "@id": `${getCanonicalUrl("/")}#faq`,
      mainEntity: faqs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: {
          "@type": "Answer",
          text: faq.answer,
        },
      })),
    },
  ],
};

export function SchemaMarkup() {
  return <script type="application/ld+json">{JSON.stringify(schema)}</script>;
}
