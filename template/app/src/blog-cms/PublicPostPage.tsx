import { getPost, useQuery } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";

import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Clock,
  Loader2,
  User,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { Input } from "../client/components/ui/input";
import { cn } from "../client/utils";
import { extractHeadings, formatDate, Markdown } from "./components";

export function PublicPostPage() {
  const { slug } = useParams<{ slug: string }>();
  const { data: post, isLoading, error } = useQuery(getPost, { slug });

  // Client-side SEO: reflect the post's metadata into the document head. (For
  // crawlers, the /blog route can additionally be prerendered — see main.wasp.)
  useEffect(() => {
    if (!post) return;
    const previousTitle = document.title;
    document.title = post.metaTitle || post.title;
    const meta = ensureMetaTag("description");
    const previousDesc = meta.getAttribute("content");
    if (post.metaDescription) meta.setAttribute("content", post.metaDescription);
    return () => {
      document.title = previousTitle;
      if (previousDesc !== null) meta.setAttribute("content", previousDesc);
    };
  }, [post]);

  if (isLoading) {
    return (
      <div className="text-muted-foreground flex items-center justify-center gap-2 py-40">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }

  if (error || !post) {
    return (
      <div className="py-40 text-center">
        <h1 className="text-foreground text-2xl font-bold">Post not found</h1>
        <p className="text-muted-foreground mt-2">
          This article may have been unpublished or moved.
        </p>
        <Link
          to={routes.BlogIndexRoute.to}
          className="text-primary mt-6 inline-flex items-center gap-2 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> 返回博客
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-6 py-12 lg:px-8 lg:py-16">
      <Link
        to={routes.BlogIndexRoute.to}
        className="text-muted-foreground hover:text-foreground mb-8 inline-flex items-center gap-2 text-sm"
      >
        <ArrowLeft className="h-4 w-4" /> 返回博客
      </Link>

      {/* Article + sticky table of contents */}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_15rem] lg:gap-12">
        <article className="min-w-0">
          <header className="border-border mb-10 border-b pb-8">
            <div className="text-muted-foreground mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
              <span className="bg-primary/10 text-primary rounded-full px-2.5 py-0.5 font-medium">
                {post.tags[0]?.name ?? "文章"}
              </span>
              <span className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" />
                {formatDate(post.publishedAt ?? post.updatedAt)}
              </span>
              <span aria-hidden>·</span>
              <span className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                {estimateReadingTime(post.body)} 分钟阅读
              </span>
            </div>

            <h1 className="text-foreground text-4xl font-bold tracking-tight sm:text-5xl">
              {post.title}
            </h1>

            {post.excerpt && (
              <p className="text-muted-foreground mt-4 text-lg leading-relaxed">
                {post.excerpt}
              </p>
            )}

            <div className="text-muted-foreground mt-6 flex items-center gap-2">
              <User className="h-4 w-4" />
              <span className="text-foreground text-sm font-medium">
                {post.author.name}
              </span>
            </div>

            {post.tags.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {post.tags.map((tag) => (
                  <span
                    key={tag.id}
                    className="bg-muted text-muted-foreground rounded-full px-3 py-1 text-xs font-medium"
                  >
                    {tag.name}
                  </span>
                ))}
              </div>
            )}
          </header>

          <CoverImage
            title={post.title}
            slug={post.slug}
            src={post.coverImage}
          />

          <Markdown source={post.body} />
        </article>

        <TableOfContents body={post.body} />
      </div>

      <NewsletterCta />
    </div>
  );
}

// Sticky table of contents with scroll-spy. Headings come from the same parse
// the renderer uses, so their anchor ids line up; an IntersectionObserver
// highlights whichever heading is currently near the top of the viewport.
function TableOfContents({ body }: { body: string }) {
  const headings = useMemo(() => extractHeadings(body), [body]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    if (headings.length === 0) return;
    const els = headings
      .map((h) => document.getElementById(h.id))
      .filter((el): el is HTMLElement => el !== null);
    if (els.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveId(visible[0].target.id);
      },
      // Activate a heading once it passes below the navbar, and keep it active
      // until the next one reaches the same band near the top.
      { rootMargin: "-80px 0px -70% 0px", threshold: 0 },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [headings]);

  if (headings.length === 0) return null;

  const handleClick = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      setActiveId(id);
    }
  };

  return (
    <aside className="hidden lg:block">
      <nav className="sticky top-24">
        <p className="text-muted-foreground mb-3 text-xs font-semibold tracking-wide uppercase">
          目录
        </p>
        <ul className="border-border space-y-1 border-l">
          {headings.map((h) => (
            <li key={h.id}>
              <a
                href={`#${h.id}`}
                onClick={(e) => handleClick(e, h.id)}
                className={cn(
                  "-ml-px block border-l py-1 pr-2 text-sm leading-snug transition-colors",
                  h.level === 2 ? "pl-4" : "pl-8",
                  activeId === h.id
                    ? "border-primary text-primary font-medium"
                    : "text-muted-foreground hover:text-foreground border-transparent",
                )}
              >
                {h.text}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}

// Article cover: the uploaded image when present, otherwise a deterministic
// gradient derived from the slug — mirrors the blog list cards so a post
// without an uploaded image still has a cover instead of a blank header.
function CoverImage({
  title,
  slug,
  src,
}: {
  title: string;
  slug: string;
  src?: string | null;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt={title}
        className="border-border mb-10 max-h-[28rem] w-full rounded-xl border object-cover"
      />
    );
  }
  const hue = hashHue(slug);
  return (
    <div
      className="border-border mb-10 flex aspect-[21/9] items-end rounded-xl border p-6"
      style={{
        backgroundImage: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 60) % 360} 70% 45%))`,
      }}
    >
      <span className="line-clamp-2 text-lg font-semibold text-white/95 drop-shadow">
        {title}
      </span>
    </div>
  );
}

function hashHue(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 360;
}

function NewsletterCta() {
  return (
    <section className="border-border from-primary/5 mt-20 rounded-2xl border bg-gradient-to-br to-transparent p-8 text-center sm:p-12">
      <h2 className="text-foreground text-2xl font-bold tracking-tight">
        获取工作流自动化技巧
      </h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-xl">
        订阅后，第一时间收到我们的新文章与产品更新。
      </p>
      <form
        className="mx-auto mt-6 flex max-w-md flex-col gap-3 sm:flex-row"
        onSubmit={(e) => e.preventDefault()}
      >
        <Input type="email" placeholder="you@example.com" className="flex-1" />
        <button
          type="submit"
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center justify-center gap-2 rounded-md px-5 py-2 text-sm font-medium transition-colors"
        >
          订阅 <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}

// Reading-time hint, floored at 1 minute. CJK-aware: Chinese text has no word
// spaces, so count CJK characters (~400/min) separately from whitespace-
// delimited words (~200/min) instead of undercounting a wall of Chinese as one
// "word".
function estimateReadingTime(body: string): number {
  const text = body.trim();
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const words = text
    .replace(/[\u4e00-\u9fff]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(cjk / 400 + words / 200));
}

function ensureMetaTag(name: string): HTMLMetaElement {
  let tag = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute("name", name);
    document.head.appendChild(tag);
  }
  return tag;
}
