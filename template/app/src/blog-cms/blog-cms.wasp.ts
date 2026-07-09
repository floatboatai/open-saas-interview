import { action, api, query, type Spec } from "@wasp.sh/spec";

import {
  getAllPosts,
  getPost,
  getPostBySlug,
  getPublishedPosts,
  createPost,
  updatePost,
  deletePost,
  getAllTags,
  createTag,
  deleteTag,
  getPublishedPostBySlugApi,
} from "./operations" with { type: "ref" };

export const blogCmsSpec: Spec = [
  // Admin queries
  query(getAllPosts, { entities: ["Post", "Tag", "User"] }),
  query(getPost, { entities: ["Post", "Tag", "User"] }),
  // Public queries
  query(getPostBySlug, { entities: ["Post", "Tag", "User"] }),
  query(getPublishedPosts, { entities: ["Post", "Tag", "User"] }),
  // Admin actions
  action(createPost, { entities: ["Post", "Tag", "User"] }),
  action(updatePost, { entities: ["Post", "Tag", "User"] }),
  action(deletePost, { entities: ["Post"] }),
  // Tag management
  query(getAllTags, { entities: ["Tag"] }),
  action(createTag, { entities: ["Tag"] }),
  action(deleteTag, { entities: ["Tag"] }),
  // Public REST API
  api("GetPublishedPostBySlugApi", "GET", "/api/blog/:slug", getPublishedPostBySlugApi),
];
