import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { AuthorsDashboardPage } from "../admin/dashboards/authors/AuthorsDashboardPage" with { type: "ref" };
import { PostFormPage } from "../admin/dashboards/posts/PostFormPage" with { type: "ref" };
import { PostsDashboardPage } from "../admin/dashboards/posts/PostsDashboardPage" with { type: "ref" };
import { TagsDashboardPage } from "../admin/dashboards/tags/TagsDashboardPage" with { type: "ref" };
import {
  createAuthor,
  createPost,
  createTag,
  deleteAuthor,
  deletePost,
  deleteTag,
  getAuthor,
  getAuthors,
  getPost,
  getPosts,
  getTag,
  getTags,
  updateAuthor,
  updatePost,
  updateTag,
} from "./operations" with { type: "ref" };

export const blogSpec: Spec = [
  route("AdminPostsRoute", "/admin/posts", page(PostsDashboardPage, { authRequired: true })),
  route("AdminPostCreateRoute", "/admin/posts/new", page(PostFormPage, { authRequired: true })),
  route("AdminPostEditRoute", "/admin/posts/:id", page(PostFormPage, { authRequired: true })),
  route("AdminAuthorsRoute", "/admin/authors", page(AuthorsDashboardPage, { authRequired: true })),
  route("AdminTagsRoute", "/admin/tags", page(TagsDashboardPage, { authRequired: true })),

  query(getAuthors, { entities: ["Author"] }),
  query(getAuthor, { entities: ["Author"] }),
  action(createAuthor, { entities: ["Author"] }),
  action(updateAuthor, { entities: ["Author"] }),
  action(deleteAuthor, { entities: ["Author", "Post"] }),

  query(getTags, { entities: ["Tag"] }),
  query(getTag, { entities: ["Tag"] }),
  action(createTag, { entities: ["Tag"] }),
  action(updateTag, { entities: ["Tag"] }),
  action(deleteTag, { entities: ["Tag"] }),

  query(getPosts, { entities: ["Post", "Author", "Tag"] }),
  query(getPost, { entities: ["Post", "Author", "Tag"] }),
  action(createPost, { entities: ["Post", "Author", "Tag"] }),
  action(updatePost, { entities: ["Post", "Author", "Tag"] }),
  action(deletePost, { entities: ["Post"] }),
];
