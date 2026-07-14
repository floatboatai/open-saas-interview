import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { useNavigate, useParams } from "react-router";
import remarkGfm from "remark-gfm";
import { type AuthUser } from "wasp/auth";
import {
  createPost,
  getAdminPost,
  getAuthors,
  getTags,
  updatePost,
  useQuery,
} from "wasp/client/operations";
import { routes } from "wasp/client/router";
import { Breadcrumb } from "../../admin/layout/Breadcrumb";
import { DefaultLayout } from "../../admin/layout/DefaultLayout";
import { Button } from "../../client/components/ui/button";
import { Checkbox } from "../../client/components/ui/checkbox";
import { Input } from "../../client/components/ui/input";
import { Label } from "../../client/components/ui/label";
import { Textarea } from "../../client/components/ui/textarea";
import { toast } from "../../client/hooks/use-toast";
import { slugify, slugPattern } from "../validation";

type FormState = {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  coverImageUrl: string;
  authorId: string;
  tagIds: string[];
};
const emptyForm: FormState = {
  title: "",
  slug: "",
  excerpt: "",
  content: "",
  coverImageUrl: "",
  authorId: "",
  tagIds: [],
};

export function BlogPostEditorPage({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(emptyForm);
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data: authors } = useQuery(getAuthors);
  const { data: tags } = useQuery(getTags);
  const { data: post } = useQuery(
    getAdminPost,
    { id: id ?? "00000000-0000-0000-0000-000000000000" },
    { enabled: !!id },
  );

  useEffect(() => {
    if (!post) return;
    setForm({
      title: post.title,
      slug: post.slug,
      excerpt: post.excerpt,
      content: post.content,
      coverImageUrl: post.coverImageUrl ?? "",
      authorId: post.authorId,
      tagIds: post.tags.map((tag) => tag.id),
    });
    setSlugTouched(true);
  }, [post]);

  function change<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }
  function titleChanged(title: string) {
    setForm((current) => ({
      ...current,
      title,
      slug: slugTouched ? current.slug : slugify(title),
    }));
  }
  const slugValid =
    form.slug.length >= 3 &&
    form.slug.length <= 120 &&
    slugPattern.test(form.slug);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      if (id) await updatePost({ id, ...form });
      else await createPost(form);
      toast({ title: id ? "Post updated" : "Post created" });
      navigate(routes.AdminBlogRoute.to);
    } catch (error) {
      toast({
        title: "Could not save post",
        description: String(error),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName={id ? "Edit Post" : "New Post"} />
      <form onSubmit={save} className="grid gap-6 xl:grid-cols-2">
        <div className="border-border bg-card space-y-5 rounded-sm border p-6 shadow-sm">
          <Field label="Title">
            <Input
              aria-label="Title"
              value={form.title}
              onChange={(e) => titleChanged(e.target.value)}
              required
            />
          </Field>
          <Field label="Slug">
            <Input
              aria-label="Slug"
              value={form.slug}
              onChange={(e) => {
                setSlugTouched(true);
                change("slug", e.target.value.toLowerCase());
              }}
              required
            />
            <p
              className={
                slugValid
                  ? "text-muted-foreground text-xs"
                  : "text-destructive text-xs"
              }
            >
              {slugValid
                ? `Public URL: /blog/${form.slug}`
                : "Use 3–120 lowercase letters, numbers, and single hyphens."}
            </p>
          </Field>
          <Field label="Excerpt">
            <Textarea
              aria-label="Excerpt"
              rows={3}
              value={form.excerpt}
              onChange={(e) => change("excerpt", e.target.value)}
              required
            />
          </Field>
          <Field label="Cover image URL">
            <Input
              aria-label="Cover image URL"
              type="url"
              value={form.coverImageUrl}
              onChange={(e) => change("coverImageUrl", e.target.value)}
              placeholder="https://…"
            />
          </Field>
          <Field label="Author">
            <select
              aria-label="Author"
              className="border-input bg-background h-9 w-full rounded-md border px-3"
              value={form.authorId}
              onChange={(e) => change("authorId", e.target.value)}
              required
            >
              <option value="">Select an author</option>
              {authors?.map((author) => (
                <option key={author.id} value={author.id}>
                  {author.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Tags">
            <div className="grid grid-cols-2 gap-3">
              {tags?.map((tag) => (
                <label key={tag.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={form.tagIds.includes(tag.id)}
                    onCheckedChange={(checked) =>
                      change(
                        "tagIds",
                        checked
                          ? [...form.tagIds, tag.id]
                          : form.tagIds.filter((value) => value !== tag.id),
                      )
                    }
                  />
                  {tag.name}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Markdown content">
            <Textarea
              aria-label="Markdown content"
              rows={18}
              value={form.content}
              onChange={(e) => change("content", e.target.value)}
              required
            />
          </Field>
          <div className="flex gap-3">
            <Button type="submit" disabled={saving || !slugValid}>
              {saving ? "Saving…" : "Save post"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate(routes.AdminBlogRoute.to)}
            >
              Cancel
            </Button>
          </div>
        </div>
        <div className="border-border bg-card rounded-sm border p-6 shadow-sm">
          <h2 className="mb-5 text-lg font-semibold">Markdown preview</h2>
          <article className="prose dark:prose-invert max-w-none">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {form.content || "Nothing to preview yet."}
            </ReactMarkdown>
          </article>
        </div>
      </form>
    </DefaultLayout>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
