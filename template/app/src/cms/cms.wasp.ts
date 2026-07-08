import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { PostsListPage } from "./pages/PostsListPage" with { type: "ref" };
import { PostEditorPage } from "./pages/PostEditorPage" with { type: "ref" };
import { AuthorsListPage } from "./pages/AuthorsListPage" with { type: "ref" };
import { TagsListPage } from "./pages/TagsListPage" with { type: "ref" };

import {
  getAllPosts,
  getPostById,
  getPostBySlug,
  getAllAuthors,
  getAuthorById,
  getAllTags,
  getTagById,
  createPost,
  updatePost,
  deletePost,
  submitPost,
  approvePost,
  rejectPost,
  createAuthor,
  updateAuthor,
  deleteAuthor,
  createTag,
  updateTag,
  deleteTag,
} from "./operations" with { type: "ref" };

export const cmsSpec: Spec = [
  // ── Post Routes ──────────────────────────────────────────────
  route("AdminPostsRoute", "/admin/cms/posts", page(PostsListPage, { authRequired: true })),
  route("AdminNewPostRoute", "/admin/cms/posts/new", page(PostEditorPage, { authRequired: true })),
  route("AdminPostEditorRoute", "/admin/cms/posts/:id", page(PostEditorPage, { authRequired: true })),

  // ── Author Routes ────────────────────────────────────────────
  route("AdminAuthorsRoute", "/admin/cms/authors", page(AuthorsListPage, { authRequired: true })),
  route("AdminNewAuthorRoute", "/admin/cms/authors/new", page(AuthorsListPage, { authRequired: true })),
  route("AdminAuthorEditorRoute", "/admin/cms/authors/:id", page(AuthorsListPage, { authRequired: true })),

  // ── Tag Routes ───────────────────────────────────────────────
  route("AdminTagsRoute", "/admin/cms/tags", page(TagsListPage, { authRequired: true })),

  // ── Post Queries ─────────────────────────────────────────────
  query(getAllPosts, { entities: ["Post", "PostAuthor", "PostTag", "Author", "Tag"] }),
  query(getPostById, { entities: ["Post", "PostAuthor", "PostTag", "Author", "Tag"] }),
  query(getPostBySlug, { entities: ["Post"] }),

  // ── Author Queries ───────────────────────────────────────────
  query(getAllAuthors, { entities: ["Author", "PostAuthor"] }),
  query(getAuthorById, { entities: ["Author", "PostAuthor"] }),

  // ── Tag Queries ──────────────────────────────────────────────
  query(getAllTags, { entities: ["Tag", "PostTag"] }),
  query(getTagById, { entities: ["Tag", "PostTag"] }),

  // ── Post Actions ─────────────────────────────────────────────
  action(createPost, { entities: ["Post", "PostAuthor", "PostTag"] }),
  action(updatePost, { entities: ["Post", "PostAuthor", "PostTag"] }),
  action(deletePost, { entities: ["Post", "PostAuthor", "PostTag"] }),
  action(submitPost, { entities: ["Post"] }),
  action(approvePost, { entities: ["Post", "Author", "Tag"] }),
  action(rejectPost, { entities: ["Post"] }),

  // ── Author Actions ───────────────────────────────────────────
  action(createAuthor, { entities: ["Author"] }),
  action(updateAuthor, { entities: ["Author"] }),
  action(deleteAuthor, { entities: ["Author", "PostAuthor"] }),

  // ── Tag Actions ──────────────────────────────────────────────
  action(createTag, { entities: ["Tag"] }),
  action(updateTag, { entities: ["Tag"] }),
  action(deleteTag, { entities: ["Tag", "PostTag"] }),
];
