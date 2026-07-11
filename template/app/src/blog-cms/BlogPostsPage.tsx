import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import { Link, routes } from "wasp/client/router";
import { useQuery, getAllPosts, getAllTags } from "wasp/client/operations";
import { DefaultLayout } from "../admin/layout/DefaultLayout";
import { Breadcrumb } from "../admin/layout/Breadcrumb";
import { PostStatusBadge } from "./components/PostStatusBadge";
import { useDebounce } from "../client/hooks/useDebounce";
import { Plus, Search, Pencil } from "lucide-react";

export function BlogPostsPage({ user }: { user: AuthUser }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [tagFilter, setTagFilter] = useState<string>("");

  const debouncedSearch = useDebounce(search, 300);

  const { data: postsData, isLoading, error } = useQuery(getAllPosts, {
    page,
    pageSize: 10,
    ...(statusFilter && { status: statusFilter }),
    ...(tagFilter && { tagId: tagFilter }),
    ...(debouncedSearch && { search: debouncedSearch }),
  });

  const { data: tags } = useQuery(getAllTags);

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Blog Posts" />
      <div className="space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Blog Posts</h1>
          <Link
            to={`${routes.AdminBlogRoute.to}/new`}
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors"
          >
            <Plus size={16} />
            New Post
          </Link>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search size={16} className="text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search posts..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="border-input bg-background w-full rounded-md border py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            className="border-input bg-background rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="PUBLISHED">Published</option>
            <option value="ARCHIVED">Archived</option>
          </select>
          <select
            value={tagFilter}
            onChange={(e) => { setTagFilter(e.target.value); setPage(1); }}
            className="border-input bg-background rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="">All Tags</option>
            {tags?.map((tag: { id: string; name: string }) => (
              <option key={tag.id} value={tag.id}>{tag.name}</option>
            ))}
          </select>
        </div>

        {/* Table */}
        {isLoading ? (
          <div className="text-muted-foreground py-8 text-center text-sm">Loading...</div>
        ) : error ? (
          <div className="text-destructive py-8 text-center text-sm">Error loading posts</div>
        ) : !postsData || postsData.posts.length === 0 ? (
          <div className="text-muted-foreground py-8 text-center text-sm">
            {debouncedSearch || statusFilter || tagFilter
              ? "No posts match your filters."
              : "No posts yet. "}
            {!debouncedSearch && !statusFilter && !tagFilter && (
              <Link to={`${routes.AdminBlogRoute.to}/new`} className="text-primary underline">Create your first post</Link>
            )}
          </div>
        ) : (
          <>
            <div className="border rounded-lg overflow-hidden">
              <table className="w-full">
                <thead>
                  <tr className="bg-muted/50 border-b">
                    <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Title</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Author</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Status</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Tags</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Updated</th>
                    <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground uppercase">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {postsData.posts.map((post: Record<string, unknown>) => (
                    <tr key={post.id as string} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="text-sm font-medium">{post.title as string}</div>
                        <div className="text-muted-foreground text-xs">/{post.slug as string}</div>
                      </td>
                      <td className="px-4 py-3 text-sm text-muted-foreground">
                        {(post.author as { username?: string })?.username ?? "Unknown"}
                      </td>
                      <td className="px-4 py-3">
                        <PostStatusBadge status={post.status as "DRAFT" | "PUBLISHED" | "ARCHIVED"} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(post.tags as Array<{ name: string; slug: string }>).map((tag) => (
                            <span
                              key={tag.slug}
                              className="bg-muted text-muted-foreground inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium"
                            >
                              {tag.name}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-muted-foreground">
                        {new Date(post.updatedAt as string).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`${routes.AdminBlogRoute.to}/${post.id as string}/edit`}
                          className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-sm transition-colors"
                        >
                          <Pencil size={14} />
                          Edit
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {postsData.totalPages > 1 && (
              <div className="flex items-center justify-between">
                <p className="text-muted-foreground text-sm">
                  Showing {(page - 1) * 10 + 1}-{Math.min(page * 10, postsData.total)} of {postsData.total}
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1}
                    className="border-input bg-background hover:bg-accent rounded-md border px-3 py-1.5 text-sm disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <button
                    onClick={() => setPage((p) => Math.min(postsData.totalPages, p + 1))}
                    disabled={page >= postsData.totalPages}
                    className="border-input bg-background hover:bg-accent rounded-md border px-3 py-1.5 text-sm disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </DefaultLayout>
  );
}
