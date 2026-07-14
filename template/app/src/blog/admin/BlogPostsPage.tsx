import { FilePenLine, Plus, Tags, Users } from "lucide-react";
import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  deletePost,
  getAdminPosts,
  setPostPublished,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Breadcrumb } from "../../admin/layout/Breadcrumb";
import { DefaultLayout } from "../../admin/layout/DefaultLayout";
import { LoadingSpinner } from "../../admin/layout/LoadingSpinner";
import { Button } from "../../client/components/ui/button";
import { Input } from "../../client/components/ui/input";
import { toast } from "../../client/hooks/use-toast";

export function BlogPostsPage({ user }: { user: AuthUser }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"DRAFT" | "PUBLISHED" | undefined>();
  const { data, isLoading, refetch } = useQuery(getAdminPosts, {
    page,
    search: search || undefined,
    status,
  });

  async function toggle(id: string, published: boolean) {
    try {
      await setPostPublished({ id, published });
      await refetch();
      toast({ title: published ? "Post published" : "Post moved to draft" });
    } catch (error) {
      toast({
        title: "Could not update post",
        description: String(error),
        variant: "destructive",
      });
    }
  }

  async function remove(id: string, title: string) {
    if (!window.confirm(`Delete “${title}”? This cannot be undone.`)) return;
    try {
      await deletePost({ id });
      await refetch();
      toast({ title: "Post deleted" });
    } catch (error) {
      toast({
        title: "Could not delete post",
        description: String(error),
        variant: "destructive",
      });
    }
  }

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Blog CMS" />
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            <Button asChild>
              <Link to={routes.AdminBlogNewRoute.to}>
                <Plus /> New post
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to={routes.AdminBlogAuthorsRoute.to}>
                <Users /> Authors
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to={routes.AdminBlogTagsRoute.to}>
                <Tags /> Tags
              </Link>
            </Button>
          </div>
        </div>
        <div className="border-border bg-card rounded-sm border p-5 shadow-sm">
          <div className="mb-5 flex flex-wrap gap-3">
            <Input
              aria-label="Search posts"
              className="max-w-sm"
              placeholder="Search title or slug"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <select
              aria-label="Filter status"
              className="border-input bg-background rounded-md border px-3 text-sm"
              value={status ?? "ALL"}
              onChange={(e) => {
                setStatus(
                  e.target.value === "ALL"
                    ? undefined
                    : (e.target.value as "DRAFT" | "PUBLISHED"),
                );
                setPage(1);
              }}
            >
              <option value="ALL">All statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="PUBLISHED">Published</option>
            </select>
          </div>
          {isLoading && <LoadingSpinner />}
          <div className="divide-border divide-y">
            {data?.posts.map((post) => (
              <div
                key={post.id}
                className="grid gap-3 py-4 md:grid-cols-[1fr_160px_140px_220px] md:items-center"
              >
                <div>
                  <p className="font-medium">{post.title}</p>
                  <p className="text-muted-foreground text-sm">
                    /{post.slug} · {post.author.name}
                  </p>
                </div>
                <span
                  className={
                    post.status === "PUBLISHED"
                      ? "text-green-600"
                      : "text-amber-600"
                  }
                >
                  {post.status === "PUBLISHED" ? "Published" : "Draft"}
                </span>
                <span className="text-muted-foreground text-sm">
                  {new Date(post.updatedAt).toLocaleDateString()}
                </span>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" asChild>
                    <Link
                      to={routes.AdminBlogEditRoute.to}
                      params={{ id: post.id }}
                    >
                      <FilePenLine /> Edit
                    </Link>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => toggle(post.id, post.status !== "PUBLISHED")}
                  >
                    {post.status === "PUBLISHED" ? "Unpublish" : "Publish"}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => remove(post.id, post.title)}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            ))}
            {!isLoading && !data?.posts.length && (
              <p className="text-muted-foreground py-10 text-center">
                No posts found.
              </p>
            )}
          </div>
          <div className="mt-5 flex items-center justify-end gap-3">
            <Button
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((value) => value - 1)}
            >
              Previous
            </Button>
            <span className="text-sm">
              Page {page} of {Math.max(data?.totalPages ?? 1, 1)}
            </span>
            <Button
              variant="outline"
              disabled={page >= (data?.totalPages ?? 1)}
              onClick={() => setPage((value) => value + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      </div>
    </DefaultLayout>
  );
}
