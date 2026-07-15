import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { type AuthUser } from "wasp/auth";
import { routes } from "wasp/client/router";
import {
  createAuthor,
  createPost,
  createTag,
  getAdminPostById,
  getAllAuthors,
  getAllTags,
  updatePost,
  useQuery,
} from "wasp/client/operations";
import { Breadcrumb } from "../admin/layout/Breadcrumb";
import { DefaultLayout } from "../admin/layout/DefaultLayout";
import { Button } from "../client/components/ui/button";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { Textarea } from "../client/components/ui/textarea";
import { useToast } from "../client/hooks/use-toast";
import { analyzeSeo } from "./seoChecker";
import { SeoReportPanel } from "./SeoReportPanel";

interface FormState {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  coverImageUrl: string;
  authorId: string;
  tagIds: string[];
  metaTitle: string;
  metaDescription: string;
  canonicalUrl: string;
}

const EMPTY_FORM: FormState = {
  title: "",
  slug: "",
  excerpt: "",
  content: "",
  coverImageUrl: "",
  authorId: "",
  tagIds: [],
  metaTitle: "",
  metaDescription: "",
  canonicalUrl: "",
};

export function AdminPostEditorPage({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const isEditMode = Boolean(id);
  const navigate = useNavigate();
  const { toast } = useToast();

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [newAuthorName, setNewAuthorName] = useState("");
  const [newTagName, setNewTagName] = useState("");

  const { data: authors } = useQuery(getAllAuthors);
  const { data: tags } = useQuery(getAllTags);
  const { data: existingPost } = useQuery(
    getAdminPostById,
    { id: id! },
    { enabled: isEditMode },
  );

  // Populate the form once the existing post is loaded (edit mode).
  useEffect(() => {
    if (existingPost) {
      setForm({
        title: existingPost.title,
        slug: existingPost.slug,
        excerpt: existingPost.excerpt ?? "",
        content: existingPost.content,
        coverImageUrl: existingPost.coverImageUrl ?? "",
        authorId: existingPost.authorId,
        tagIds: existingPost.tags.map((t) => t.id),
        metaTitle: existingPost.metaTitle ?? "",
        metaDescription: existingPost.metaDescription ?? "",
        canonicalUrl: existingPost.canonicalUrl ?? "",
      });
    }
  }, [existingPost]);

  // Live SEO analysis of the current form, using the same rule engine the
  // server uses. Recomputed on every edit (cheap, pure function).
  const seoReport = useMemo(
    () =>
      analyzeSeo({
        title: form.title,
        slug: form.slug,
        excerpt: form.excerpt,
        content: form.content,
        metaTitle: form.metaTitle,
        metaDescription: form.metaDescription,
        canonicalUrl: form.canonicalUrl,
      }),
    [form],
  );

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function toggleTag(tagId: string) {
    setForm((prev) => ({
      ...prev,
      tagIds: prev.tagIds.includes(tagId)
        ? prev.tagIds.filter((t) => t !== tagId)
        : [...prev.tagIds, tagId],
    }));
  }

  async function handleCreateAuthor() {
    if (!newAuthorName.trim()) return;
    try {
      const author = await createAuthor({ name: newAuthorName.trim() });
      update("authorId", author.id);
      setNewAuthorName("");
      toast({ title: `Author "${author.name}" created.` });
    } catch (err) {
      toast({ variant: "destructive", title: "Could not create author", description: getErrorMessage(err) });
    }
  }

  async function handleCreateTag() {
    if (!newTagName.trim()) return;
    try {
      const tag = await createTag({ name: newTagName.trim() });
      toggleTag(tag.id);
      setNewTagName("");
      toast({ title: `Tag "${tag.name}" created.` });
    } catch (err) {
      toast({ variant: "destructive", title: "Could not create tag", description: getErrorMessage(err) });
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.authorId) {
      toast({ variant: "destructive", title: "Please select or create an author." });
      return;
    }
    setIsSaving(true);
    try {
      const payload = {
        title: form.title,
        slug: form.slug || undefined,
        excerpt: form.excerpt || undefined,
        content: form.content,
        coverImageUrl: form.coverImageUrl || undefined,
        authorId: form.authorId,
        tagIds: form.tagIds,
        metaTitle: form.metaTitle || undefined,
        metaDescription: form.metaDescription || undefined,
        canonicalUrl: form.canonicalUrl || undefined,
      };
      if (isEditMode) {
        await updatePost({ id: id!, ...payload });
        toast({ title: "Post updated." });
      } else {
        await createPost(payload);
        toast({ title: "Post created as draft." });
      }
      navigate(routes.AdminBlogPostsRoute.to);
    } catch (err) {
      toast({ variant: "destructive", title: "Could not save post", description: getErrorMessage(err) });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName={isEditMode ? "Edit Post" : "New Post"} />

      <form onSubmit={handleSubmit} className="flex max-w-3xl flex-col gap-5">
        <Field label="Title" required>
          <Input
            value={form.title}
            onChange={(e) => update("title", e.target.value)}
            required
            placeholder="My great post"
          />
        </Field>

        <Field
          label="Slug"
          hint="Leave empty to auto-generate from the title. Lowercase, hyphenated."
        >
          <Input
            value={form.slug}
            onChange={(e) => update("slug", e.target.value)}
            placeholder="my-great-post"
          />
        </Field>

        <Field label="Author" required>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={form.authorId}
              onChange={(e) => update("authorId", e.target.value)}
              className="border-input bg-background h-9 min-w-52 rounded-md border px-3 text-sm"
            >
              <option value="">— select author —</option>
              {authors?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <Input
              value={newAuthorName}
              onChange={(e) => setNewAuthorName(e.target.value)}
              placeholder="New author name"
              className="w-48"
            />
            <Button type="button" variant="outline" onClick={handleCreateAuthor}>
              + Add author
            </Button>
          </div>
        </Field>

        <Field label="Tags">
          <div className="flex flex-wrap gap-2">
            {tags?.map((t) => (
              <label
                key={t.id}
                className="border-input flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-sm"
              >
                <input
                  type="checkbox"
                  checked={form.tagIds.includes(t.id)}
                  onChange={() => toggleTag(t.id)}
                />
                {t.name}
              </label>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <Input
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="New tag"
              className="w-48"
            />
            <Button type="button" variant="outline" onClick={handleCreateTag}>
              + Add tag
            </Button>
          </div>
        </Field>

        <Field label="Excerpt" hint="Short summary used in listings and meta description fallback.">
          <Textarea
            value={form.excerpt}
            onChange={(e) => update("excerpt", e.target.value)}
            rows={2}
          />
        </Field>

        <Field label="Content" required>
          <Textarea
            value={form.content}
            onChange={(e) => update("content", e.target.value)}
            rows={12}
            required
            placeholder="Write your post (Markdown/HTML)…"
          />
        </Field>

        <Field label="Cover image URL">
          <Input
            value={form.coverImageUrl}
            onChange={(e) => update("coverImageUrl", e.target.value)}
            placeholder="https://…"
          />
        </Field>

        <fieldset className="border-input rounded-md border p-4">
          <legend className="px-1 text-sm font-medium">SEO (optional)</legend>
          <div className="flex flex-col gap-4">
            <Field label="Meta title">
              <Input
                value={form.metaTitle}
                onChange={(e) => update("metaTitle", e.target.value)}
              />
            </Field>
            <Field label="Meta description">
              <Textarea
                value={form.metaDescription}
                onChange={(e) => update("metaDescription", e.target.value)}
                rows={2}
              />
            </Field>
            <Field label="Canonical URL">
              <Input
                value={form.canonicalUrl}
                onChange={(e) => update("canonicalUrl", e.target.value)}
                placeholder="https://…"
              />
            </Field>
          </div>
        </fieldset>

        <SeoReportPanel report={seoReport} />

        <div className="flex gap-3">
          <Button type="submit" disabled={isSaving}>
            {isSaving ? "Saving…" : isEditMode ? "Save changes" : "Create draft"}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate(routes.AdminBlogPostsRoute.to)}
          >
            Cancel
          </Button>
        </div>
      </form>
    </DefaultLayout>
  );
}

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>
        {label}
        {required && <span className="text-destructive"> *</span>}
      </Label>
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return "Unexpected error";
}
