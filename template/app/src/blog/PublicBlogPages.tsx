import { ArrowLeft, ArrowRight, Clock3 } from "lucide-react";
import { Link, useParams } from "react-router";
import {
  getPublishedBlogPost,
  getPublishedBlogPosts,
  useQuery,
} from "wasp/client/operations";
import { routes } from "wasp/client/router";
import "./public-blog.css";
import { canonicalForSlug } from "./seo";
import { SeoTitle } from "./SeoTitle";
import { publicSiteUrl, SITE_DESCRIPTION, SITE_NAME } from "./site";

const siteOrigin =
  import.meta.env.REACT_APP_BLOG_SITE_URL || "http://127.0.0.1:3000";

export function PublicBlogIndexPage() {
  const { data: posts, isLoading, error } = useQuery(getPublishedBlogPosts);
  const canonical = publicSiteUrl("/blog", siteOrigin);
  const schema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": `${canonical}#collection`,
    url: canonical,
    name: `${SITE_NAME} Journal`,
    description: SITE_DESCRIPTION,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: siteOrigin },
    hasPart: (posts || []).map((post) => ({
      "@type": "BlogPosting",
      headline: post.title,
      url: canonicalForSlug(post.slug, siteOrigin),
      datePublished: toIso(post.publishedAt || post.updatedAt),
    })),
  };

  return (
    <>
      <PageMetadata
        title={`Journal — ${SITE_NAME}`}
        description={SITE_DESCRIPTION}
        canonical={canonical}
      />
      <JsonLd data={schema} />
      <main className="public-blog-shell">
        <header className="public-blog-masthead">
          <p className="public-blog-eyebrow">
            THE PRODUCT JOURNAL · FIELD NOTES
          </p>
          <h1>
            Useful ideas,
            <br />
            properly shipped.
          </h1>
          <p className="public-blog-intro">
            Product decisions, engineering tradeoffs, and practical guides from
            the team building {SITE_NAME}.
          </p>
        </header>

        <section className="public-blog-feed" aria-labelledby="latest-stories">
          <div className="public-blog-feed-heading">
            <h2 id="latest-stories">Latest stories</h2>
            <span>{posts?.length || 0} published</span>
          </div>

          {isLoading && <BlogMessage>Loading the journal…</BlogMessage>}
          {error && <BlogMessage>We could not load the journal.</BlogMessage>}
          {!isLoading && !error && posts?.length === 0 && (
            <BlogMessage>The first story is still in review.</BlogMessage>
          )}

          <div className="public-blog-grid">
            {posts?.map((post, index) => (
              <article className="public-blog-card" key={post.id}>
                <Link
                  className="public-blog-card-link"
                  to={routes.BlogPostRoute.build({
                    params: { slug: post.slug },
                  })}
                >
                  <div className="public-blog-card-index">
                    {String(index + 1).padStart(2, "0")}
                  </div>
                  {post.coverImageUrl ? (
                    <img
                      src={post.coverImageUrl}
                      alt={post.coverImageAlt || ""}
                      className="public-blog-card-image"
                    />
                  ) : (
                    <div
                      className="public-blog-card-pattern"
                      aria-hidden="true"
                    />
                  )}
                  <div className="public-blog-card-copy">
                    <div className="public-blog-card-meta">
                      <time
                        dateTime={toIso(post.publishedAt || post.updatedAt)}
                      >
                        {formatDate(post.publishedAt || post.updatedAt)}
                      </time>
                      <span>{publicAuthorName(post.author.username)}</span>
                    </div>
                    <h2>{post.title}</h2>
                    <p>{post.excerpt}</p>
                    <span className="public-blog-read-link">
                      Read story <ArrowRight size={16} />
                    </span>
                  </div>
                </Link>
              </article>
            ))}
          </div>
        </section>
      </main>
    </>
  );
}

export function PublicBlogPostPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const {
    data: post,
    isLoading,
    error,
  } = useQuery(getPublishedBlogPost, {
    slug,
  });

  if (isLoading) {
    return <BlogMessage>Opening the story…</BlogMessage>;
  }
  if (error || !post) {
    return (
      <BlogMessage>
        This story is not published.{" "}
        <Link to={routes.BlogIndexRoute.to}>Return to the journal.</Link>
      </BlogMessage>
    );
  }

  const canonical = post.canonicalUrl;
  const publishedAt = post.publishedAt || post.updatedAt;
  const authorName = publicAuthorName(post.author.username);
  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        "@id": `${canonical}#article`,
        headline: post.title,
        description: post.excerpt,
        url: canonical,
        mainEntityOfPage: { "@id": canonical },
        isPartOf: { "@id": `${publicSiteUrl("/", siteOrigin)}#website` },
        inLanguage: "en",
        datePublished: toIso(publishedAt),
        dateModified: toIso(post.updatedAt),
        author: { "@type": "Person", name: authorName },
        publisher: {
          "@type": "Organization",
          "@id": `${publicSiteUrl("/", siteOrigin)}#organization`,
          name: SITE_NAME,
          url: publicSiteUrl("/", siteOrigin),
        },
        image: post.coverImageUrl ? [post.coverImageUrl] : undefined,
        wordCount: textFromHtml(post.contentHtml).split(/\s+/).filter(Boolean)
          .length,
      },
      {
        "@type": "WebPage",
        "@id": canonical,
        url: canonical,
        name: post.title,
        description: post.excerpt,
        inLanguage: "en",
        isPartOf: { "@id": `${publicSiteUrl("/", siteOrigin)}#website` },
        breadcrumb: { "@id": `${canonical}#breadcrumb` },
        mainEntity: { "@id": `${canonical}#article` },
      },
      {
        "@type": "WebSite",
        "@id": `${publicSiteUrl("/", siteOrigin)}#website`,
        url: publicSiteUrl("/", siteOrigin),
        name: SITE_NAME,
        publisher: {
          "@id": `${publicSiteUrl("/", siteOrigin)}#organization`,
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${canonical}#breadcrumb`,
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Home",
            item: publicSiteUrl("/", siteOrigin),
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "Blog",
            item: publicSiteUrl("/blog", siteOrigin),
          },
          {
            "@type": "ListItem",
            position: 3,
            name: post.title,
            item: canonical,
          },
        ],
      },
    ],
  };

  return (
    <>
      <PageMetadata
        title={`${post.title} — ${SITE_NAME}`}
        description={post.excerpt}
        canonical={canonical}
        image={post.coverImageUrl}
        type="article"
        author={authorName}
        publishedAt={publishedAt}
        modifiedAt={post.updatedAt}
      />
      <JsonLd data={schema} />
      <main className="public-article-shell">
        <article className="public-article">
          <header className="public-article-header">
            <Link className="public-article-back" to={routes.BlogIndexRoute.to}>
              <ArrowLeft size={15} /> Journal
            </Link>
            <p className="public-blog-eyebrow">
              FIELD NOTE · {formatDate(publishedAt)}
            </p>
            <h1>{post.title}</h1>
            <p className="public-article-deck">{post.excerpt}</p>
            <div className="public-article-byline">
              <span>By {authorName}</span>
              <span>
                <Clock3 size={14} /> {readingMinutes(post.contentHtml)} min read
              </span>
            </div>
          </header>

          {post.coverImageUrl && (
            <figure className="public-article-cover">
              <img src={post.coverImageUrl} alt={post.coverImageAlt || ""} />
            </figure>
          )}

          <div
            className="public-article-content"
            dangerouslySetInnerHTML={{ __html: post.contentHtml }}
          />

          <footer className="public-article-footer">
            <p>Published with the {SITE_NAME} editorial quality gate.</p>
            <Link to={routes.BlogIndexRoute.to}>
              More stories <ArrowRight size={16} />
            </Link>
          </footer>
        </article>
      </main>
    </>
  );
}

function PageMetadata({
  title,
  description,
  canonical,
  image,
  type = "website",
  author,
  publishedAt,
  modifiedAt,
}: {
  title: string;
  description: string;
  canonical: string;
  image?: string | null;
  type?: "website" | "article";
  author?: string;
  publishedAt?: Date | string;
  modifiedAt?: Date | string;
}) {
  return (
    <>
      <SeoTitle>{title}</SeoTitle>
      <meta name="description" content={description} />
      <meta
        name="robots"
        content="index, follow, max-image-preview:large, max-snippet:-1"
      />
      <link rel="canonical" href={canonical} />
      <meta property="og:type" content={type} />
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={canonical} />
      {image && <meta property="og:image" content={image} />}
      {type === "article" && publishedAt && (
        <meta property="article:published_time" content={toIso(publishedAt)} />
      )}
      {type === "article" && modifiedAt && (
        <meta property="article:modified_time" content={toIso(modifiedAt)} />
      )}
      {type === "article" && author && (
        <meta property="article:author" content={author} />
      )}
      <meta
        name="twitter:card"
        content={image ? "summary_large_image" : "summary"}
      />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      {image && <meta name="twitter:image" content={image} />}
    </>
  );
}

function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\\u003c"),
      }}
    />
  );
}

function BlogMessage({ children }: { children: React.ReactNode }) {
  return <div className="public-blog-message">{children}</div>;
}

function toIso(value: Date | string) {
  return new Date(value).toISOString();
}

function formatDate(value: Date | string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

function textFromHtml(html: string) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readingMinutes(html: string) {
  return Math.max(1, Math.ceil(textFromHtml(html).split(/\s+/).length / 220));
}

function publicAuthorName(username: string | null) {
  return username && !username.includes("@") ? username : "Editorial team";
}
