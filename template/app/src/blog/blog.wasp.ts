import { action, api, page, query, route, type Spec } from "@wasp.sh/spec";

import { BlogCmsEntryPage } from "./BlogDashboardPage" with { type: "ref" };
import {
  PublicBlogIndexPage,
  PublicBlogPostPage,
} from "./PublicBlogPages" with { type: "ref" };
import {
  createBlogPost,
  deleteBlogPost,
  getBlogPost,
  getBlogPosts,
  getPublishedBlogPost,
  getPublishedBlogPosts,
  publishBlogPost,
  saveBlogPost,
  submitBlogPostForReview,
  unpublishBlogPost,
  validateBlogPost,
} from "./operations" with { type: "ref" };
import { siteSitemap } from "./sitemap" with { type: "ref" };

const blogEntities = ["User", "BlogPost", "BlogSitemapEntry"];

export const blogSpec: Spec = [
  route("BlogIndexRoute", "/blog", page(PublicBlogIndexPage), { lazy: false }),
  route("BlogPostRoute", "/blog/:slug", page(PublicBlogPostPage), {
    lazy: false,
  }),
  route("AdminBlogRoute", "/admin/blog", page(BlogCmsEntryPage)),
  query(getBlogPosts, { entities: blogEntities }),
  query(getBlogPost, { entities: blogEntities }),
  query(getPublishedBlogPosts, {
    entities: ["BlogPost", "User"],
    auth: false,
  }),
  query(getPublishedBlogPost, {
    entities: ["BlogPost", "User"],
    auth: false,
  }),
  action(createBlogPost, { entities: blogEntities }),
  action(saveBlogPost, { entities: blogEntities }),
  action(validateBlogPost, { entities: blogEntities }),
  action(submitBlogPostForReview, { entities: blogEntities }),
  action(publishBlogPost, { entities: blogEntities }),
  action(unpublishBlogPost, { entities: blogEntities }),
  action(deleteBlogPost, { entities: blogEntities }),
  api("GET", "/sitemap.xml", siteSitemap, {
    entities: ["BlogSitemapEntry"],
    auth: false,
  }),
];
