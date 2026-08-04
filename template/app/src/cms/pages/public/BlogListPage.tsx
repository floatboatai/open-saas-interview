import { useState } from "react";
import { getPublicCmsPostList, useQuery } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Pagination } from "../../components/Pagination";

export function BlogListPage() {
  const [pageNum, setPageNum] = useState(1);
  const { data, isLoading } = useQuery(getPublicCmsPostList, { pageNum, pageSize: 12 });

  return (
    <div className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="mb-8 text-3xl font-bold">Blog</h1>

      {isLoading && <p className="text-muted-foreground">加载中...</p>}
      {!isLoading && (data?.list.length ?? 0) === 0 && (
        <p className="text-muted-foreground">暂无已发布文章。</p>
      )}

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {data?.list.map((post) => (
          <Link
            key={post.id}
            to={routes.BlogPostRoute.build({ params: { slug: post.slug } })}
            className="block overflow-hidden rounded-lg border transition-shadow hover:shadow-md"
          >
            {post.coverImg && (
              <img src={post.coverImg} alt={post.title} className="h-40 w-full object-cover" />
            )}
            <div className="space-y-2 p-4">
              <h2 className="line-clamp-2 font-semibold">{post.title}</h2>
              <p className="text-muted-foreground line-clamp-3 text-sm">{post.summary}</p>
              <div className="flex flex-wrap gap-1 pt-1">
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
              <p className="text-muted-foreground text-xs">
                {post.author.nickName} ·{" "}
                {post.publishTime ? new Date(post.publishTime).toLocaleDateString() : ""}
              </p>
            </div>
          </Link>
        ))}
      </div>

      {data && data.total > data.pageSize && (
        <div className="mt-8">
          <Pagination
            pageNum={data.pageNum}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={setPageNum}
          />
        </div>
      )}
    </div>
  );
}
