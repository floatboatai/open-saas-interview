import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { type AuthUser } from "wasp/auth";
import {
  createPost,
  getAuthors,
  getPost,
  getTags,
  updatePost,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { type PostStatus, PostStatus as PostStatusValues, slugify } from "../../../blog/slug";
import { Button } from "../../../client/components/ui/button";
import { Checkbox } from "../../../client/components/ui/checkbox";
import { Input } from "../../../client/components/ui/input";
import { Label } from "../../../client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../client/components/ui/select";
import { Textarea } from "../../../client/components/ui/textarea";
import { toast } from "../../../client/hooks/use-toast";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { LoadingSpinner } from "../../layout/LoadingSpinner";

export function PostFormPage({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const isEditing = Boolean(id);
  const navigate = useNavigate();

  const { data: existingPost, isLoading: isLoadingPost } = useQuery(
    getPost,
    { id: id ?? "" },
    { enabled: isEditing },
  );
  const { data: authors } = useQuery(getAuthors);
  const { data: tags } = useQuery(getTags);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [authorId, setAuthorId] = useState("");
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const slugPreview = isEditing && existingPost ? existingPost.slug : slugify(title);

  useEffect(() => {
    if (!existingPost) return;
    setTitle(existingPost.title);
    setContent(existingPost.content);
    setAuthorId(existingPost.authorId);
    setTagIds(existingPost.tags.map((tag) => tag.id));
  }, [existingPost]);

  useEffect(() => {
    if (!authorId && authors && authors.length > 0) {
      setAuthorId(authors[0].id);
    }
  }, [authors, authorId]);

  function toggleTag(tagId: string) {
    setTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((currentId) => currentId !== tagId) : [...prev, tagId],
    );
  }

  async function saveWithStatus(status: PostStatus) {
    setIsSaving(true);
    try {
      const payload = { title, content, status, authorId, tagIds };
      if (isEditing && id) {
        await updatePost({ id, ...payload });
        toast({ title: status === PostStatusValues.Published ? "Post published" : "Draft saved" });
      } else {
        await createPost(payload);
        toast({ title: status === PostStatusValues.Published ? "Post published" : "Draft saved" });
      }
      navigate(routes.AdminPostsRoute.to);
    } catch (err: unknown) {
      toast({
        title: "Failed to save post",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  }

  if (isEditing && isLoadingPost) {
    return (
      <DefaultLayout user={user}>
        <LoadingSpinner />
      </DefaultLayout>
    );
  }

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName={isEditing ? "Edit Post" : "New Post"} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
        }}
        className="flex max-w-3xl flex-col gap-4"
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="title">Title</Label>
          <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="slug">Slug</Label>
          <Input id="slug" value={slugPreview} readOnly disabled />
          <p className="text-muted-foreground text-xs">
            {isEditing
              ? "Slug is generated on create and cannot be changed"
              : "Auto-generated from title"}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="content">Content</Label>
          <Textarea id="content" value={content} onChange={(e) => setContent(e.target.value)} rows={12} required />
        </div>
        <div className="flex flex-col gap-2">
          <Label>Author</Label>
          <Select value={authorId} onValueChange={setAuthorId}>
            <SelectTrigger>
              <SelectValue placeholder="Select author" />
            </SelectTrigger>
            <SelectContent>
              {(authors ?? []).map((author) => (
                <SelectItem key={author.id} value={author.id}>
                  {author.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(!authors || authors.length === 0) && (
            <p className="text-muted-foreground text-xs">Create an author first under Authors.</p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label>Tags</Label>
          <div className="flex flex-wrap gap-3">
            {(tags ?? []).map((tag) => (
              <label key={tag.id} className="flex items-center gap-2 text-sm">
                <Checkbox checked={tagIds.includes(tag.id)} onCheckedChange={() => toggleTag(tag.id)} />
                {tag.name}
              </label>
            ))}
            {(!tags || tags.length === 0) && (
              <p className="text-muted-foreground text-xs">No tags yet</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isSaving || !authorId || !title.trim() || !content.trim()}
            onClick={() => saveWithStatus(PostStatusValues.Draft)}
          >
            {isSaving ? "Saving..." : "Save Draft"}
          </Button>
          <Button
            type="button"
            disabled={isSaving || !authorId || !title.trim() || !content.trim()}
            onClick={() => saveWithStatus(PostStatusValues.Published)}
          >
            {isSaving ? "Saving..." : "Publish"}
          </Button>
          <Button type="button" variant="ghost" asChild>
            <Link to={routes.AdminPostsRoute.to}>Cancel</Link>
          </Button>
        </div>
      </form>
    </DefaultLayout>
  );
}
