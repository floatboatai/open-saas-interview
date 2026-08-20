import { action, api, page, query, route, type Spec } from "@wasp.sh/spec";

import { CmsPage } from "./CmsPage" with { type: "ref" };
import { getBlogPosts } from "./externalApi" with { type: "ref" };
import {
  createPost,
  deletePost,
  getAuthors,
  getPostBySlug,
  getPosts,
  getTags,
  updatePost,
} from "./operations" with { type: "ref" };

export const cmsSpec: Spec = [
  // Admin backend UI. authRequired keeps anonymous users out; the write
  // operations additionally require User.isAdmin (see operations.ts).
  route("CmsRoute", "/cms", page(CmsPage, { authRequired: true })),

  // Read APIs. getPosts/getPostBySlug hide DRAFT posts from non-admins.
  query(getPosts, { entities: ["Post", "Tag", "Author"] }),
  query(getPostBySlug, { entities: ["Post", "Tag", "Author"] }),
  query(getTags, { entities: ["Tag"] }),
  query(getAuthors, { entities: ["Author"] }),

  // Write APIs — admin only.
  action(createPost, { entities: ["Post", "Tag", "Author"] }),
  action(updatePost, { entities: ["Post", "Tag", "Author"] }),
  action(deletePost, { entities: ["Post", "Tag", "Author"] }),

  // Public, unauthenticated JSON feed of PUBLISHED posts. The static blog
  // build (GitHub Actions) calls this to regenerate the site on publish.
  api("GET", "/api/external/blog/posts", getBlogPosts, {
    entities: ["Post", "Tag", "Author"],
  }),
];
