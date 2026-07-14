import ReactMarkdown from "react-markdown";
import { useParams } from "react-router";
import remarkGfm from "remark-gfm";
import { getPublicPost, useQuery } from "wasp/client/operations";
import { NotFoundPage } from "../../client/components/NotFoundPage";

export function BlogPostPage() {
  const { slug = "" } = useParams();
  const {
    data: post,
    isLoading,
    error,
  } = useQuery(getPublicPost, { slug }, { retry: false });
  if (isLoading)
    return (
      <p className="text-muted-foreground py-20 text-center">Loading post…</p>
    );
  if (error || !post) return <NotFoundPage />;
  return (
    <main className="px-4 py-14 md:px-8">
      <article className="mx-auto max-w-3xl">
        <header className="mb-10 text-center">
          <div className="mb-4 flex flex-wrap justify-center gap-2">
            {post.tags.map((tag) => (
              <span
                key={tag.id}
                className="bg-muted rounded-full px-3 py-1 text-sm"
              >
                {tag.name}
              </span>
            ))}
          </div>
          <h1 className="text-4xl font-bold tracking-tight md:text-5xl">
            {post.title}
          </h1>
          <p className="text-muted-foreground mt-5 text-lg">{post.excerpt}</p>
          <div className="text-muted-foreground mt-5 text-sm">
            By {post.author.name} ·{" "}
            {post.publishedAt &&
              new Date(post.publishedAt).toLocaleDateString()}
          </div>
        </header>
        {post.coverImageUrl && (
          <img
            src={post.coverImageUrl}
            alt=""
            className="mb-10 aspect-video w-full rounded-xl object-cover"
          />
        )}
        <div className="prose dark:prose-invert max-w-none">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {post.content}
          </ReactMarkdown>
        </div>
        {post.author.bio && (
          <aside className="border-border bg-muted/40 mt-12 flex gap-4 rounded-xl border p-5">
            {post.author.avatarUrl && (
              <img
                src={post.author.avatarUrl}
                alt={post.author.name}
                className="h-14 w-14 rounded-full object-cover"
              />
            )}
            <div>
              <p className="font-semibold">{post.author.name}</p>
              <p className="text-muted-foreground mt-1 text-sm">
                {post.author.bio}
              </p>
            </div>
          </aside>
        )}
      </article>
    </main>
  );
}
