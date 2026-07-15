import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { AdminPostEditorPage } from "./AdminPostEditorPage" with { type: "ref" };
import { AdminPostsPage } from "./AdminPostsPage" with { type: "ref" };
import {
  analyzePostSeo,
  changePostStatus,
  createAuthor,
  createPost,
  createTag,
  deletePost,
  getAdminPostById,
  getAdminPosts,
  getAllAuthors,
  getAllTags,
  getPublishedPostBySlug,
  getPublishedPosts,
  updatePost,
} from "./operations" with { type: "ref" };

export const blogCmsSpec: Spec = [
  // ─── Admin routes ──────────────────────────────────────────────────────────
  route(
    "AdminBlogPostsRoute",
    "/admin/posts",
    page(AdminPostsPage, { authRequired: true }),
  ),
  route(
    "AdminBlogPostNewRoute",
    "/admin/posts/new",
    page(AdminPostEditorPage, { authRequired: true }),
  ),
  route(
    "AdminBlogPostEditRoute",
    "/admin/posts/:id",
    page(AdminPostEditorPage, { authRequired: true }),
  ),

  // ─── Admin queries ─────────────────────────────────────────────────────────
  query(getAdminPosts, { entities: ["Post"] }),
  query(getAdminPostById, { entities: ["Post"] }),
  query(analyzePostSeo, { entities: ["Post"] }),
  query(getAllAuthors, { entities: ["Author"] }),
  query(getAllTags, { entities: ["Tag"] }),

  // ─── Public queries ────────────────────────────────────────────────────────
  query(getPublishedPosts, { entities: ["Post"] }),
  query(getPublishedPostBySlug, { entities: ["Post"] }),

  // ─── Admin mutations ───────────────────────────────────────────────────────
  action(createPost, { entities: ["Post", "Author", "Tag"] }),
  action(updatePost, { entities: ["Post", "Author", "Tag"] }),
  action(changePostStatus, { entities: ["Post"] }),
  action(deletePost, { entities: ["Post"] }),
  action(createAuthor, { entities: ["Author", "User"] }),
  action(createTag, { entities: ["Tag"] }),
];
