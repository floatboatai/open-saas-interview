import { useState, useEffect, useCallback } from "react";
import { TagSelector } from "./TagSelector";
import { generateSlug, getAllowedTransitions } from "../utils";

interface Tag {
  id: string;
  name: string;
  slug: string;
}

interface PostFormData {
  title: string;
  slug: string;
  content: string;
  excerpt: string;
  coverImage: string;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  tagIds: string[];
}

interface PostFormProps {
  initialData?: Partial<PostFormData>;
  allTags: Tag[];
  onSave: (data: PostFormData) => Promise<void>;
  onDelete?: () => Promise<void>;
  onCancel?: () => void;
  onCreateTag: (name: string) => Promise<Tag | null>;
  isSubmitting: boolean;
  mode: "create" | "edit";
}

export function PostForm({
  initialData,
  allTags,
  onSave,
  onDelete,
  onCancel,
  onCreateTag,
  isSubmitting,
  mode,
}: PostFormProps) {
  const [formData, setFormData] = useState<PostFormData>({
    title: initialData?.title ?? "",
    slug: initialData?.slug ?? "",
    content: initialData?.content ?? "",
    excerpt: initialData?.excerpt ?? "",
    coverImage: initialData?.coverImage ?? "",
    status: initialData?.status ?? "DRAFT",
    tagIds: initialData?.tagIds ?? [],
  });
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(!!initialData?.slug);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Auto-generate slug from title (only if not manually edited)
  useEffect(() => {
    if (!slugManuallyEdited && formData.title) {
      setFormData((prev) => ({ ...prev, slug: generateSlug(formData.title) }));
    }
  }, [formData.title, slugManuallyEdited]);

  const updateField = <K extends keyof PostFormData>(key: K, value: PostFormData[K]) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSlugChange = (value: string) => {
    setSlugManuallyEdited(true);
    updateField("slug", value);
  };

  const validate = useCallback((): boolean => {
    const newErrors: Record<string, string> = {};
    if (!formData.title.trim()) newErrors.title = "Title is required";
    if (!formData.slug.trim()) newErrors.slug = "Slug is required";
    if (!formData.content.trim()) newErrors.content = "Content is required";
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [formData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    await onSave(formData);
  };

  const availableStatuses = getAllowedTransitions(initialData?.status ?? "DRAFT");

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Title */}
      <div>
        <label htmlFor="title" className="block text-sm font-medium mb-1">
          Title
        </label>
        <input
          id="title"
          type="text"
          value={formData.title}
          onChange={(e) => updateField("title", e.target.value)}
          className="border-input bg-background w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          placeholder="Post title"
        />
        {errors.title && <p className="text-destructive mt-1 text-xs">{errors.title}</p>}
      </div>

      {/* Slug */}
      <div>
        <label htmlFor="slug" className="block text-sm font-medium mb-1">
          Slug
        </label>
        <input
          id="slug"
          type="text"
          value={formData.slug}
          onChange={(e) => handleSlugChange(e.target.value)}
          className="border-input bg-background w-full rounded-md border px-3 py-2 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-ring"
          placeholder="post-slug"
        />
        {errors.slug && <p className="text-destructive mt-1 text-xs">{errors.slug}</p>}
        <p className="text-muted-foreground mt-1 text-xs">
          URL-friendly identifier. Auto-generated from title.
        </p>
      </div>

      {/* Content */}
      <div>
        <label htmlFor="content" className="block text-sm font-medium mb-1">
          Content (Markdown)
        </label>
        <textarea
          id="content"
          value={formData.content}
          onChange={(e) => updateField("content", e.target.value)}
          rows={16}
          className="border-input bg-background w-full rounded-md border px-3 py-2 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-ring"
          placeholder="Write your post content in Markdown..."
        />
        {errors.content && <p className="text-destructive mt-1 text-xs">{errors.content}</p>}
      </div>

      {/* Excerpt */}
      <div>
        <label htmlFor="excerpt" className="block text-sm font-medium mb-1">
          Excerpt (optional)
        </label>
        <textarea
          id="excerpt"
          value={formData.excerpt}
          onChange={(e) => updateField("excerpt", e.target.value)}
          rows={3}
          className="border-input bg-background w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          placeholder="Brief description for SEO and previews..."
        />
      </div>

      {/* Cover Image */}
      <div>
        <label htmlFor="coverImage" className="block text-sm font-medium mb-1">
          Cover Image URL (optional)
        </label>
        <input
          id="coverImage"
          type="text"
          value={formData.coverImage}
          onChange={(e) => updateField("coverImage", e.target.value)}
          className="border-input bg-background w-full rounded-md border px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          placeholder="https://example.com/image.jpg"
        />
      </div>

      {/* Tags */}
      <div>
        <label className="block text-sm font-medium mb-1">Tags</label>
        <TagSelector
          availableTags={allTags}
          selectedTagIds={formData.tagIds}
          onChange={(tagIds) => updateField("tagIds", tagIds)}
          onCreateTag={onCreateTag}
        />
      </div>

      {/* Status */}
      <div>
        <label className="block text-sm font-medium mb-1">Status</label>
        <div className="flex gap-2">
          {availableStatuses.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => updateField("status", status as PostFormData["status"])}
              className={`inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                formData.status === status
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-accent"
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center justify-between pt-4 border-t">
        <div className="flex gap-3">
          {onDelete && (
            <button
              type="button"
              onClick={async () => {
                if (window.confirm("Are you sure you want to delete this post?")) {
                  await onDelete();
                }
              }}
              className="inline-flex items-center rounded-md px-4 py-2 text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors"
            >
              Delete
            </button>
          )}
        </div>
        <div className="flex gap-3">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="border-input bg-background hover:bg-accent inline-flex items-center rounded-md border px-4 py-2 text-sm font-medium transition-colors"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={isSubmitting}
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50"
          >
            {isSubmitting ? "Saving..." : mode === "create" ? "Create Post" : "Save Changes"}
          </button>
        </div>
      </div>
    </form>
  );
}
