import { useState } from "react";
import { getPublicPosts, useQuery } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Button } from "../../client/components/ui/button";

export function BlogIndexPage() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery(getPublicPosts, { page });
  return (
    <main className="px-4 py-16 md:px-8">
      <header className="mx-auto mb-12 max-w-3xl text-center">
        <p className="text-primary mb-3 text-sm font-semibold uppercase tracking-widest">
          Our blog
        </p>
        <h1 className="text-4xl font-bold tracking-tight md:text-5xl">
          Ideas, updates, and practical guides
        </h1>
        <p className="text-muted-foreground mt-4 text-lg">
          The latest stories from our team.
        </p>
      </header>
      {isLoading && (
        <p className="text-muted-foreground text-center">Loading posts…</p>
      )}
      <div className="mx-auto grid max-w-6xl gap-7 md:grid-cols-2 xl:grid-cols-3">
        {data?.posts.map((post) => (
          <article
            key={post.id}
            className="border-border bg-card overflow-hidden rounded-xl border shadow-sm transition hover:-translate-y-1 hover:shadow-md"
          >
            {post.coverImageUrl && (
              <img
                src={post.coverImageUrl}
                alt=""
                className="aspect-video w-full object-cover"
              />
            )}
            <div className="p-6">
              <div className="mb-3 flex flex-wrap gap-2">
                {post.tags.map((tag) => (
                  <span
                    key={tag.id}
                    className="bg-muted rounded-full px-2.5 py-1 text-xs"
                  >
                    {tag.name}
                  </span>
                ))}
              </div>
              <h2 className="text-xl font-semibold">
                <Link
                  to={routes.BlogPostRoute.to}
                  params={{ slug: post.slug }}
                  className="hover:text-primary"
                >
                  {post.title}
                </Link>
              </h2>
              <p className="text-muted-foreground mt-3 line-clamp-3">
                {post.excerpt}
              </p>
              <div className="text-muted-foreground mt-5 flex items-center justify-between text-sm">
                <span>{post.author.name}</span>
                <time>
                  {post.publishedAt &&
                    new Date(post.publishedAt).toLocaleDateString()}
                </time>
              </div>
            </div>
          </article>
        ))}
      </div>
      {!isLoading && !data?.posts.length && (
        <p className="text-muted-foreground text-center">
          No published posts yet.
        </p>
      )}
      <div className="mx-auto mt-10 flex max-w-6xl items-center justify-center gap-3">
        <Button
          variant="outline"
          disabled={page <= 1}
          onClick={() => setPage((v) => v - 1)}
        >
          Previous
        </Button>
        <span className="text-sm">
          Page {page} of {Math.max(data?.totalPages ?? 1, 1)}
        </span>
        <Button
          variant="outline"
          disabled={page >= (data?.totalPages ?? 1)}
          onClick={() => setPage((v) => v + 1)}
        >
          Next
        </Button>
      </div>
    </main>
  );
}
