import type { Post } from "wasp/entities";
import {
  useAction,
  useQuery,
  getAuthors,
  getPosts,
  getTags,
  createPost,
  deletePost,
  updatePost,
} from "wasp/client/operations";
import { useState } from "react";

// getPosts returns posts with `tags`/`author` included, so widen the type a bit
// for the UI. (The base `Post` entity type leaves relations optional.)
type CmsPost = Post & {
  tags?: { id: string; name: string; slug: string }[];
  author?: { id: string; name: string } | null;
};
type CmsTag = { id: string; name: string; slug: string };
type CmsAuthor = { id: string; name: string };

type Draft = {
  id?: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  status: "DRAFT" | "PUBLISHED";
  authorId: string;
  tagIds: string[];
};

const emptyDraft: Draft = {
  title: "",
  slug: "",
  excerpt: "",
  content: "",
  status: "DRAFT",
  authorId: "",
  tagIds: [],
};

export function CmsPage() {
  const { data: posts, isLoading, refetch } = useQuery(getPosts, undefined);
  const { data: tags } = useQuery(getTags, undefined);
  const { data: authors } = useQuery(getAuthors, undefined);

  const createPostFn = useAction(createPost);
  const updatePostFn = useAction(updatePost);
  const deletePostFn = useAction(deletePost);

  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startEdit(p: CmsPost) {
    setEditing(true);
    setError(null);
    setDraft({
      id: p.id,
      title: p.title,
      slug: p.slug,
      excerpt: p.excerpt ?? "",
      content: p.content ?? "",
      status: p.status,
      authorId: p.author?.id ?? "",
      tagIds: (p.tags ?? []).map((t) => t.id),
    });
  }

  function reset() {
    setEditing(false);
    setDraft(emptyDraft);
    setError(null);
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (editing && draft.id) {
        await updatePostFn({
          id: draft.id,
          title: draft.title,
          slug: draft.slug || undefined,
          excerpt: draft.excerpt,
          content: draft.content,
          status: draft.status,
          authorId: draft.authorId || undefined,
          tagIds: draft.tagIds,
        });
      } else {
        await createPostFn({
          title: draft.title,
          slug: draft.slug || undefined,
          excerpt: draft.excerpt,
          content: draft.content,
          status: draft.status,
          authorId: draft.authorId || undefined,
          tagIds: draft.tagIds,
        });
      }
      reset();
      refetch();
    } catch (e: any) {
      setError(e?.message ?? "Failed to save post");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this post?")) return;
    setBusy(true);
    try {
      await deletePostFn({ id });
      refetch();
    } catch (e: any) {
      setError(e?.message ?? "Failed to delete post");
    } finally {
      setBusy(false);
    }
  }

  function toggleTag(id: string) {
    setDraft((d) => ({
      ...d,
      tagIds: d.tagIds.includes(id)
        ? d.tagIds.filter((t) => t !== id)
        : [...d.tagIds, id],
    }));
  }

  return (
    <div className="mx-auto max-w-5xl p-6">
      <h1 className="mb-1 text-2xl font-bold">Blog CMS</h1>
      <p className="mb-6 text-sm text-gray-500">
        Manage posts, authors and tags. Only admins can write.
      </p>

      {error && (
        <div className="mb-4 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* ── 文章列表 ── */}
      <section className="mb-8">
        <h2 className="mb-2 text-lg font-semibold">Posts</h2>
        {isLoading ? (
          <p className="text-sm text-gray-500">Loading…</p>
        ) : (
          <table className="w-full border text-sm">
            <thead>
              <tr className="bg-gray-100 text-left">
                <th className="border p-2">Title</th>
                <th className="border p-2">Slug</th>
                <th className="border p-2">Status</th>
                <th className="border p-2">Updated</th>
                <th className="border p-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(posts as CmsPost[] | undefined)?.map((p) => (
                <tr key={p.id}>
                  <td className="border p-2">{p.title}</td>
                  <td className="border p-2 font-mono text-xs">{p.slug}</td>
                  <td className="border p-2">
                    <span
                      className={
                        p.status === "PUBLISHED"
                          ? "rounded bg-green-100 px-2 py-0.5 text-green-700"
                          : "rounded bg-gray-100 px-2 py-0.5 text-gray-600"
                      }
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="border p-2 text-xs text-gray-500">
                    {new Date(p.updatedAt).toLocaleString()}
                  </td>
                  <td className="border p-2">
                    <button
                      className="mr-2 text-blue-600 hover:underline"
                      onClick={() => startEdit(p)}
                    >
                      Edit
                    </button>
                    <button
                      className="text-red-600 hover:underline"
                      disabled={busy}
                      onClick={() => remove(p.id)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {(posts as CmsPost[] | undefined)?.length === 0 && (
                <tr>
                  <td className="border p-2 text-gray-500" colSpan={5}>
                    No posts yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </section>

      {/* ── 新建 / 编辑表单 ── */}
      <section className="rounded border p-4">
        <h2 className="mb-3 text-lg font-semibold">
          {editing ? "Edit post" : "New post"}
        </h2>

        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="text-sm font-medium">Title</span>
            <input
              className="mt-1 w-full rounded border p-2"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>

          <label className="block">
            <span className="text-sm font-medium">
              Slug (optional, auto from title)
            </span>
            <input
              className="mt-1 w-full rounded border p-2 font-mono text-xs"
              placeholder="my-first-post"
              value={draft.slug}
              onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
            />
          </label>
        </div>

        <label className="mt-3 block">
          <span className="text-sm font-medium">Excerpt</span>
          <input
            className="mt-1 w-full rounded border p-2"
            value={draft.excerpt}
            onChange={(e) => setDraft({ ...draft, excerpt: e.target.value })}
          />
        </label>

        <label className="mt-3 block">
          <span className="text-sm font-medium">Content (markdown)</span>
          <textarea
            className="mt-1 h-40 w-full rounded border p-2 font-mono text-xs"
            value={draft.content}
            onChange={(e) => setDraft({ ...draft, content: e.target.value })}
          />
        </label>

        <div className="mt-3 grid grid-cols-2 gap-4">
          <label className="block">
            <span className="text-sm font-medium">Status</span>
            <select
              className="mt-1 w-full rounded border p-2"
              value={draft.status}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  status: e.target.value as "DRAFT" | "PUBLISHED",
                })
              }
            >
              <option value="DRAFT">DRAFT</option>
              <option value="PUBLISHED">PUBLISHED</option>
            </select>
          </label>

          <label className="block">
            <span className="text-sm font-medium">Author</span>
            <select
              className="mt-1 w-full rounded border p-2"
              value={draft.authorId}
              onChange={(e) =>
                setDraft({ ...draft, authorId: e.target.value })
              }
            >
              <option value="">— none —</option>
              {(authors as CmsAuthor[] | undefined)?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3">
          <span className="text-sm font-medium">Tags</span>
          <div className="mt-1 flex flex-wrap gap-3">
            {(tags as CmsTag[] | undefined)?.map((t) => (
              <label key={t.id} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={draft.tagIds.includes(t.id)}
                  onChange={() => toggleTag(t.id)}
                />
                {t.name}
              </label>
            ))}
            {(tags as CmsTag[] | undefined)?.length === 0 && (
              <span className="text-xs text-gray-500">No tags.</span>
            )}
          </div>
        </div>

        <div className="mt-4 flex gap-2">
          <button
            className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50"
            disabled={busy}
            onClick={save}
          >
            {editing ? "Update" : "Create"}
          </button>
          {editing && (
            <button
              className="rounded border px-4 py-2"
              disabled={busy}
              onClick={reset}
            >
              Cancel
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
