import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import { Link, routes } from "wasp/client/router";
import {
  changePostStatus,
  deletePost,
  getAdminPosts,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../client/components/ui/button";
import { useToast } from "../client/hooks/use-toast";
import { Breadcrumb } from "../admin/layout/Breadcrumb";
import { DefaultLayout } from "../admin/layout/DefaultLayout";
import {
  ALL_POST_STATUSES,
  POST_STATUS,
  POST_STATUS_BADGE_CLASSES,
  POST_STATUS_LABELS,
  type PostStatusValue,
} from "./constants";

export function AdminPostsPage({ user }: { user: AuthUser }) {
  const { toast } = useToast();
  const [skipPages, setSkipPages] = useState(0);
  const [status, setStatus] = useState<PostStatusValue | "">("");
  const [searchTerm, setSearchTerm] = useState("");

  const { data, isLoading, error } = useQuery(getAdminPosts, {
    skipPages,
    status: status || undefined,
    searchTerm: searchTerm || undefined,
  });

  async function handleChangeStatus(id: string, next: PostStatusValue) {
    try {
      await changePostStatus({ id, status: next });
      toast({ title: `Post moved to ${POST_STATUS_LABELS[next]}.` });
    } catch (err: unknown) {
      toast({
        variant: "destructive",
        title: "Could not change status",
        description: getErrorMessage(err),
      });
    }
  }

  async function handleDelete(id: string, title: string) {
    if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) {
      return;
    }
    try {
      await deletePost({ id });
      toast({ title: "Post deleted." });
    } catch (err: unknown) {
      toast({
        variant: "destructive",
        title: "Could not delete post",
        description: getErrorMessage(err),
      });
    }
  }

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Blog Posts" />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            setSkipPages(0);
          }}
          placeholder="Search title or slug…"
          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
        />
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as PostStatusValue | "");
            setSkipPages(0);
          }}
          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
        >
          <option value="">All statuses</option>
          {ALL_POST_STATUSES.map((s) => (
            <option key={s} value={s}>
              {POST_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <div className="ml-auto">
          <Button asChild>
            <Link to={routes.AdminBlogPostNewRoute.to}>+ New Post</Link>
          </Button>
        </div>
      </div>

      {isLoading && <p className="text-muted-foreground">Loading…</p>}
      {error && <p className="text-destructive">Error: {error.message}</p>}

      {data && (
        <div className="border-input overflow-x-auto rounded-md border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Author</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.posts.length === 0 && (
                <tr>
                  <td className="text-muted-foreground px-4 py-6" colSpan={5}>
                    No posts yet.
                  </td>
                </tr>
              )}
              {data.posts.map((post) => (
                <tr key={post.id} className="border-input border-t">
                  <td className="px-4 py-3">
                    <div className="font-medium">{post.title}</div>
                    <div className="text-muted-foreground text-xs">
                      /{post.slug}
                    </div>
                  </td>
                  <td className="px-4 py-3">{post.author.name}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                        POST_STATUS_BADGE_CLASSES[
                          post.status as PostStatusValue
                        ]
                      }`}
                    >
                      {POST_STATUS_LABELS[post.status as PostStatusValue]}
                    </span>
                  </td>
                  <td className="text-muted-foreground px-4 py-3">
                    {new Date(post.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" asChild>
                        <Link
                          to={routes.AdminBlogPostEditRoute.to}
                          params={{ id: post.id }}
                        >
                          Edit
                        </Link>
                      </Button>
                      {renderStatusActions(post.status as PostStatusValue, (next) =>
                        handleChangeStatus(post.id, next),
                      )}
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => handleDelete(post.id, post.title)}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.totalPages > 1 && (
        <div className="mt-4 flex items-center gap-3">
          <Button
            size="sm"
            variant="outline"
            disabled={skipPages === 0}
            onClick={() => setSkipPages((p) => Math.max(0, p - 1))}
          >
            Previous
          </Button>
          <span className="text-muted-foreground text-sm">
            Page {skipPages + 1} of {data.totalPages}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={skipPages + 1 >= data.totalPages}
            onClick={() => setSkipPages((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </DefaultLayout>
  );
}

/** Shows only the status transitions that are valid from the current status. */
function renderStatusActions(
  current: PostStatusValue,
  onChange: (next: PostStatusValue) => void,
) {
  const buttons: { label: string; next: PostStatusValue }[] = [];
  if (current === POST_STATUS.DRAFT) {
    buttons.push({ label: "Publish", next: POST_STATUS.PUBLISHED });
    buttons.push({ label: "Archive", next: POST_STATUS.ARCHIVED });
  } else if (current === POST_STATUS.PUBLISHED) {
    buttons.push({ label: "Unpublish", next: POST_STATUS.DRAFT });
    buttons.push({ label: "Archive", next: POST_STATUS.ARCHIVED });
  } else if (current === POST_STATUS.ARCHIVED) {
    buttons.push({ label: "Restore", next: POST_STATUS.DRAFT });
  }
  return buttons.map((b) => (
    <Button
      key={b.next}
      size="sm"
      variant="secondary"
      onClick={() => onChange(b.next)}
    >
      {b.label}
    </Button>
  ));
}

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return "Unexpected error";
}
