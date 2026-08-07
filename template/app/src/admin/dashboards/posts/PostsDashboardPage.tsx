import { type AuthUser } from "wasp/auth";
import { deletePost, getPosts, useQuery } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Button } from "../../../client/components/ui/button";
import { toast } from "../../../client/hooks/use-toast";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { LoadingSpinner } from "../../layout/LoadingSpinner";

export function PostsDashboardPage({ user }: { user: AuthUser }) {
  const { data: posts, isLoading, error } = useQuery(getPosts);

  async function handleDelete(id: string) {
    if (!confirm("Delete this post?")) return;
    try {
      await deletePost({ id });
      toast({ title: "Post deleted" });
    } catch (err: unknown) {
      toast({
        title: "Failed to delete post",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    }
  }

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Posts" />
      <div className="mb-4 flex justify-end">
        <Button asChild>
          <Link to={routes.AdminPostCreateRoute.to}>New Post</Link>
        </Button>
      </div>
      {isLoading && <LoadingSpinner />}
      {error && <p className="text-destructive">{error.message}</p>}
      {posts && (
        <div className="border-border overflow-hidden rounded-lg border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 font-medium">Slug</th>
                <th className="px-4 py-3 font-medium">Author</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {posts.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-muted-foreground px-4 py-6 text-center">
                    No posts yet
                  </td>
                </tr>
              )}
              {posts.map((post) => (
                <tr key={post.id} className="border-border border-t">
                  <td className="px-4 py-3">{post.title}</td>
                  <td className="text-muted-foreground px-4 py-3">{post.slug}</td>
                  <td className="px-4 py-3">{post.author.name}</td>
                  <td className="px-4 py-3 capitalize">{post.status}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <Link to={routes.AdminPostEditRoute.to} params={{ id: post.id }}>
                          Edit
                        </Link>
                      </Button>
                      <Button variant="destructive" size="sm" onClick={() => handleDelete(post.id)}>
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
    </DefaultLayout>
  );
}
