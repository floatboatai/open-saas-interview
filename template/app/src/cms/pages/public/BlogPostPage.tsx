import { useParams } from "react-router";
import { getPublicCmsPostDetail, useQuery } from "wasp/client/operations";
import { renderMarkdownToSafeHtml } from "../../components/markdown";
import { useHeadMeta } from "./useHeadMeta";

export function BlogPostPage() {
  const { slug } = useParams<{ slug: string }>();
  const { data: post, isLoading, error } = useQuery(
    getPublicCmsPostDetail,
    { slug: slug ?? "" },
    { enabled: !!slug },
  );

  useHeadMeta({
    title: post?.title ?? "Blog",
    description: post?.summary ?? "",
    image: post?.coverImg,
    url: typeof window !== "undefined" ? window.location.href : "",
  });

  if (isLoading) {
    return <div className="mx-auto max-w-3xl px-6 py-12 text-muted-foreground">加载中...</div>;
  }

  if (error || !post) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="text-2xl font-bold">未找到该文章</h1>
        <p className="text-muted-foreground mt-2">该文章可能已下线或不存在。</p>
      </div>
    );
  }

  return (
    <article className="mx-auto max-w-3xl px-6 py-12">
      {post.coverImg && (
        <img src={post.coverImg} alt={post.title} className="mb-6 w-full rounded-lg object-cover" />
      )}
      <h1 className="text-3xl font-bold">{post.title}</h1>
      <p className="text-muted-foreground mt-2 text-sm">
        {post.author.nickName} ·{" "}
        {post.publishTime ? new Date(post.publishTime).toLocaleDateString() : ""}
      </p>
      <div className="mt-2 flex flex-wrap gap-1">
        {post.tags.map((tag) => (
          <span
            key={tag.id}
            className="rounded-full px-2 py-0.5 text-xs text-white"
            style={{ backgroundColor: tag.color }}
          >
            {tag.tagName}
          </span>
        ))}
      </div>
      <div
        className="prose dark:prose-invert mt-8 max-w-none"
        dangerouslySetInnerHTML={{ __html: renderMarkdownToSafeHtml(post.content) }}
      />
    </article>
  );
}
