import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { AuthorsPage } from "./admin/AuthorsPage" with { type: "ref" };
import { BlogPostEditorPage } from "./admin/BlogPostEditorPage" with { type: "ref" };
import { BlogPostsPage } from "./admin/BlogPostsPage" with { type: "ref" };
import { TagsPage } from "./admin/TagsPage" with { type: "ref" };
import {
  createAuthor,
  createPost,
  createTag,
  deleteAuthor,
  deletePost,
  deleteTag,
  getAdminPost,
  getAdminPosts,
  getAuthors,
  getPublicPost,
  getPublicPosts,
  getTags,
  setPostPublished,
  updateAuthor,
  updatePost,
  updateTag,
} from "./operations" with { type: "ref" };
import { BlogIndexPage } from "./public/BlogIndexPage" with { type: "ref" };
import { BlogPostPage } from "./public/BlogPostPage" with { type: "ref" };

const blogEntities = ["Post", "Author", "Tag"];

export const blogSpec: Spec = [
  route("BlogIndexRoute", "/blog", page(BlogIndexPage)),
  route("BlogPostRoute", "/blog/:slug", page(BlogPostPage)),
  route(
    "AdminBlogRoute",
    "/admin/blog",
    page(BlogPostsPage, { authRequired: true }),
  ),
  route(
    "AdminBlogNewRoute",
    "/admin/blog/new",
    page(BlogPostEditorPage, { authRequired: true }),
  ),
  route(
    "AdminBlogEditRoute",
    "/admin/blog/:id/edit",
    page(BlogPostEditorPage, { authRequired: true }),
  ),
  route(
    "AdminBlogAuthorsRoute",
    "/admin/blog/authors",
    page(AuthorsPage, { authRequired: true }),
  ),
  route(
    "AdminBlogTagsRoute",
    "/admin/blog/tags",
    page(TagsPage, { authRequired: true }),
  ),
  query(getAdminPosts, { entities: blogEntities }),
  query(getAdminPost, { entities: blogEntities }),
  query(getAuthors, { entities: ["Author"] }),
  query(getTags, { entities: ["Tag"] }),
  query(getPublicPosts, { entities: blogEntities }),
  query(getPublicPost, { entities: blogEntities }),
  action(createPost, { entities: blogEntities }),
  action(updatePost, { entities: blogEntities }),
  action(setPostPublished, { entities: ["Post"] }),
  action(deletePost, { entities: ["Post"] }),
  action(createAuthor, { entities: ["Author"] }),
  action(updateAuthor, { entities: ["Author"] }),
  action(deleteAuthor, { entities: ["Author", "Post"] }),
  action(createTag, { entities: ["Tag"] }),
  action(updateTag, { entities: ["Tag"] }),
  action(deleteTag, { entities: ["Tag"] }),
];
