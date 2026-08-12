import {
  createPost,
  deletePost,
  getPosts,
  useQuery,
} from "wasp/client/operations";
import { routes } from "wasp/client/router";

import { Image as ImageIcon, Loader2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { toast } from "../client/hooks/use-toast";
import { formatDate, PageShell, StatusBadge } from "./components";

export function PostsAdminPage() {
  const navigate = useNavigate();
  const { data, isLoading } = useQuery(getPosts, {});
  const [isCreating, setIsCreating] = useState(false);

  const posts = data?.posts ?? [];

  const handleAiError = (err: unknown) => {
    const statusCode =
      err && typeof err === "object" && "statusCode" in err
        ? (err as { statusCode?: number }).statusCode
        : undefined;
    if (statusCode === 402) {
      toast({
        title: "⚠️ Out of AI credits",
        description: "Top up on the pricing page to keep generating.",
        variant: "destructive",
      });
    } else if (statusCode === 429) {
      toast({
        title: "⏳ Rate limit reached",
        description: "You've hit the hourly AI limit. Try again shortly.",
        variant: "destructive",
      });
    } else {
      toast({
        title: "Error",
        description: err instanceof Error ? err.message : "Something went wrong",
        variant: "destructive",
      });
    }
  };

  // Create an empty draft and drop into the editor. Both blank authoring and AI
  // generation now live on the editor page, so the list page only ever needs to
  // mint a draft and navigate there.
  const handleCreatePost = async () => {
    setIsCreating(true);
    try {
      const post = await createPost({ title: "Untitled post", body: "" });
      navigate(routes.BlogCmsPostEditorRoute.build({ params: { id: post.id } }));
    } catch (err) {
      handleAiError(err);
    } finally {
      setIsCreating(false);
    }
  };

  const handleDelete = async (id: string, title: string) => {
    if (!window.confirm(`Delete “${title}”? This cannot be undone.`)) return;
    try {
      await deletePost({ id });
      toast({ title: "Post deleted" });
    } catch (err) {
      handleAiError(err);
    }
  };

  return (
    <PageShell
      title="Blog CMS"
      subtitle="Draft with AI, extract SEO metadata, run an automated review, then publish."
    >
      <div className="flex flex-col gap-6">
        {/* Posts table */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">All posts</CardTitle>
            <Button onClick={handleCreatePost} disabled={isCreating}>
              {isCreating ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Plus className="mr-2 h-4 w-4" />
              )}
              New post
            </Button>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="text-muted-foreground flex items-center gap-2 py-10 text-sm">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading posts…
              </div>
            ) : posts.length === 0 ? (
              <div className="text-muted-foreground py-10 text-center text-sm">
                No posts yet. Create one to get started.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-border border-b text-left">
                      <th className="w-20 pb-3 pr-4 font-medium"></th>
                      <th className="pb-3 pr-4 font-medium">Title</th>
                      <th className="pb-3 pr-4 font-medium">Status</th>
                      <th className="pb-3 pr-4 font-medium">Author</th>
                      <th className="pb-3 pr-4 font-medium">Updated</th>
                      <th className="pb-3 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {posts.map((post) => (
                      <tr
                        key={post.id}
                        className="border-border/60 hover:bg-muted/40 border-b transition-colors"
                      >
                        <td className="py-3 pr-4">
                          {post.coverImage ? (
                            <img
                              src={post.coverImage}
                              alt=""
                              className="border-border h-10 w-16 rounded border object-cover"
                            />
                          ) : (
                            <div className="bg-muted text-muted-foreground border-border flex h-10 w-16 items-center justify-center rounded border">
                              <ImageIcon className="h-4 w-4" />
                            </div>
                          )}
                        </td>
                        <td className="max-w-xs py-3 pr-4">
                          <button
                            className="text-foreground hover:text-primary truncate text-left font-medium"
                            onClick={() =>
                              navigate(
                                routes.BlogCmsPostEditorRoute.build({
                                  params: { id: post.id },
                                }),
                              )
                            }
                          >
                            {post.title}
                          </button>
                          <p className="text-muted-foreground truncate text-xs">
                            /{post.slug}
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          <StatusBadge status={post.status} />
                        </td>
                        <td className="text-muted-foreground py-3 pr-4">
                          {post.author?.name ?? "—"}
                        </td>
                        <td className="text-muted-foreground py-3 pr-4">
                          {formatDate(post.updatedAt)}
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:text-destructive/80"
                            onClick={() => handleDelete(post.id, post.title)}
                            title="Delete post"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
