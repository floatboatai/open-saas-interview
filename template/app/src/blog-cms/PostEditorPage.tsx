import { useState } from "react";
import { useParams, useNavigate } from "react-router";
import { type AuthUser } from "wasp/auth";
import { routes } from "wasp/client/router";
import {
  useQuery,
  getPost,
  getAllTags,
  createPost,
  updatePost,
  deletePost,
  createTag,
} from "wasp/client/operations";
import { DefaultLayout } from "../admin/layout/DefaultLayout";
import { Breadcrumb } from "../admin/layout/Breadcrumb";
import { PostForm } from "./components/PostForm";

export function PostEditorPage({ user }: { user: AuthUser }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEditing = !!id && id !== "new";

  const { data: existingPost, isLoading: isLoadingPost } = useQuery(
    getPost,
    { id: id ?? "" },
    { enabled: isEditing },
  );

  const { data: tags, isLoading: isLoadingTags } = useQuery(getAllTags);

  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleCreateTag = async (name: string) => {
    try {
      return await createTag({ name }) as { id: string; name: string; slug: string };
    } catch (err) {
      console.error("Failed to create tag:", err);
      return null;
    }
  };

  const handleSave = async (data: {
    title: string;
    slug: string;
    content: string;
    excerpt: string;
    coverImage: string;
    status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
    tagIds: string[];
  }) => {
    setIsSubmitting(true);
    try {
      if (isEditing) {
        await updatePost({
          id: id!,
          ...data,
          excerpt: data.excerpt || null,
          coverImage: data.coverImage || null,
        });
      } else {
        await createPost({
          ...data,
          excerpt: data.excerpt || undefined,
          coverImage: data.coverImage || undefined,
        });
      }
      navigate(routes.AdminBlogRoute.to);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!isEditing || !id) return;
    await deletePost({ id });
    navigate(routes.AdminBlogRoute.to);
  };

  const handleCancel = () => {
    navigate(routes.AdminBlogRoute.to);
  };

  const pageName = isEditing ? "Edit Post" : "New Post";

  if (isEditing && isLoadingPost) {
    return (
      <DefaultLayout user={user}>
        <Breadcrumb pageName={pageName} />
        <div className="text-muted-foreground py-8 text-center text-sm">Loading post...</div>
      </DefaultLayout>
    );
  }

  if (isEditing && !existingPost) {
    return (
      <DefaultLayout user={user}>
        <Breadcrumb pageName={pageName} />
        <div className="text-destructive py-8 text-center text-sm">Post not found</div>
      </DefaultLayout>
    );
  }

  const initialData = isEditing && existingPost
    ? {
        title: (existingPost as Record<string, unknown>).title as string,
        slug: (existingPost as Record<string, unknown>).slug as string,
        content: (existingPost as Record<string, unknown>).content as string,
        excerpt: ((existingPost as Record<string, unknown>).excerpt as string) ?? "",
        coverImage: ((existingPost as Record<string, unknown>).coverImage as string) ?? "",
        status: (existingPost as Record<string, unknown>).status as "DRAFT" | "PUBLISHED" | "ARCHIVED",
        tagIds: ((existingPost as Record<string, unknown>).tags as Array<{ id: string }>).map((t) => t.id),
      }
    : undefined;

  const allTags = (tags as Array<{ id: string; name: string; slug: string }>) ?? [];

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName={pageName} />
      <div className="max-w-3xl">
        <PostForm
          initialData={initialData}
          allTags={allTags}
          onSave={handleSave}
          onDelete={isEditing ? handleDelete : undefined}
          onCancel={handleCancel}
          onCreateTag={handleCreateTag}
          isSubmitting={isSubmitting}
          mode={isEditing ? "edit" : "create"}
        />
      </div>
    </DefaultLayout>
  );
}
