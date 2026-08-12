import { getPublishedPosts, useQuery } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";

import { ArrowRight, Loader2, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "../client/components/ui/avatar";
import { Input } from "../client/components/ui/input";
import { cn } from "../client/utils";
import { formatDate } from "./components";

// Public, no-login article list — the reader-facing front door of the blog. It
// only ever renders PUBLISHED posts (enforced server-side by getPublishedPosts,
// which is intentionally unauthenticated). Search + tag filter are pushed to
// the server so pagination stays correct; the tag chips come from the query so
// they reflect only tags that actually appear on published posts.
export function BlogIndexPage() {
  const [tag, setTag] = useState<string | null>(null);
  // Debounce the search box so we don't fire a query on every keystroke.
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading } = useQuery(getPublishedPosts, {
    tag: tag ?? undefined,
    search: search || undefined,
  });

  const posts = data?.posts ?? [];
  const tags = data?.tags ?? [];

  useEffect(() => {
    const previous = document.title;
    document.title = "博客 · Blog";
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className="mx-auto max-w-7xl px-6 py-14 lg:px-8 lg:py-20">
      {/* Header */}
      <header className="mb-10 text-center">
        <h1 className="text-foreground text-4xl font-bold tracking-tight sm:text-5xl">
          博客
        </h1>
        <p className="text-muted-foreground mx-auto mt-4 max-w-2xl text-lg">
          产品洞见、工程实践与自动化工作流的最新文章。
        </p>
      </header>

      {/* Controls: category chips + search */}
      <div className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Chip active={tag === null} onClick={() => setTag(null)}>
            全部
          </Chip>
          {tags.map((t) => (
            <Chip
              key={t.slug}
              active={tag === t.slug}
              onClick={() => setTag((cur) => (cur === t.slug ? null : t.slug))}
            >
              {t.name}
            </Chip>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <Input
            type="search"
            placeholder="搜索文章…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.currentTarget.value)}
            className="pl-9"
          />
        </div>
      </div>

      {/* Grid */}
      {isLoading ? (
        <div className="text-muted-foreground flex items-center justify-center gap-2 py-32">
          <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
        </div>
      ) : posts.length === 0 ? (
        <div className="text-muted-foreground py-32 text-center">
          {search || tag
            ? "没有找到匹配的文章。"
            : "还没有已发布的文章，敬请期待。"}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
          {posts.map((post) => (
            <PostCard key={post.id} post={post} onTagClick={setTag} />
          ))}
        </div>
      )}

      {/* Newsletter CTA — matches the reference layout's subscribe block. */}
      <NewsletterCta />
    </div>
  );
}

type PublicPost = Awaited<
  ReturnType<typeof getPublishedPosts>
>["posts"][number];

function PostCard({
  post,
  onTagClick,
}: {
  post: PublicPost;
  onTagClick: (slug: string) => void;
}) {
  const readingTime = estimateReadingTime(post.body);
  return (
    <article className="group border-border bg-card flex flex-col overflow-hidden rounded-xl border transition-shadow hover:shadow-lg">
      <Link
        to={routes.BlogPublicPostRoute.to}
        params={{ slug: post.slug }}
        className="block"
      >
        <CoverImage title={post.title} slug={post.slug} src={post.coverImage} />
      </Link>
      <div className="flex flex-1 flex-col p-5">
        <div className="text-muted-foreground mb-3 flex items-center gap-2 text-xs">
          <span>{formatDate(post.publishedAt ?? post.updatedAt)}</span>
          <span aria-hidden>·</span>
          <span>{readingTime} 分钟阅读</span>
        </div>

        <Link to={routes.BlogPublicPostRoute.to} params={{ slug: post.slug }}>
          <h2 className="text-foreground group-hover:text-primary line-clamp-2 text-lg font-semibold tracking-tight transition-colors">
            {post.title}
          </h2>
        </Link>

        {post.excerpt && (
          <p className="text-muted-foreground mt-2 line-clamp-3 text-sm leading-relaxed">
            {post.excerpt}
          </p>
        )}

        {post.tags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {post.tags.slice(0, 3).map((t) => (
              <button
                key={t.id}
                onClick={() => onTagClick(t.slug)}
                className="bg-muted text-muted-foreground hover:bg-primary/10 hover:text-primary rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors"
              >
                {t.name}
              </button>
            ))}
          </div>
        )}

        {/* Author, pinned to the bottom of the card */}
        <div className="mt-auto flex items-center gap-2.5 pt-5">
          <Avatar className="h-7 w-7">
            {post.author.avatarUrl && (
              <AvatarImage src={post.author.avatarUrl} alt={post.author.name} />
            )}
            <AvatarFallback className="text-xs">
              {post.author.name.slice(0, 1).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <span className="text-foreground text-sm font-medium">
            {post.author.name}
          </span>
        </div>
      </div>
    </article>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-full border px-4 py-1.5 text-sm font-medium transition-colors",
        active
          ? "bg-primary text-primary-foreground border-primary"
          : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// Uses the post's uploaded cover image when set; otherwise falls back to a
// deterministic gradient derived from the slug, so cards still look distinct
// and stable across renders.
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
        loading="lazy"
        className="aspect-[16/9] w-full object-cover"
      />
    );
  }
  const hue = hashHue(slug);
  return (
    <div
      className="flex aspect-[16/9] items-end p-4"
      style={{
        backgroundImage: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 60) % 360} 70% 45%))`,
      }}
    >
      <span className="line-clamp-2 text-sm font-semibold text-white/95 drop-shadow">
        {title}
      </span>
    </div>
  );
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

// ~200 words/min, floored at 1 minute. Strips Markdown punctuation loosely —
// good enough for a reading-time hint.
function estimateReadingTime(body: string): number {
  const words = body.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

function hashHue(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 360;
}
