import { action, api, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { LoginPage } from "./pages/LoginPage" with { type: "ref" };
import { DashboardPage } from "./pages/DashboardPage" with { type: "ref" };
import { PostListPage } from "./pages/post/PostListPage" with { type: "ref" };
import { PostEditPage } from "./pages/post/PostEditPage" with { type: "ref" };
import { RecyclePage } from "./pages/post/RecyclePage" with { type: "ref" };
import { TagPage } from "./pages/TagPage" with { type: "ref" };
import { AuthorPage } from "./pages/AuthorPage" with { type: "ref" };
import { LogPage } from "./pages/LogPage" with { type: "ref" };
import { BlogListPage } from "./pages/public/BlogListPage" with { type: "ref" };
import { BlogPostPage } from "./pages/public/BlogPostPage" with { type: "ref" };

import {
  createCmsAuthor,
  getCmsAuthorList,
  getCurrentCmsAuthor,
  recordCmsLoginLog,
  resetCmsAuthorPassword,
  selfUpdateCmsPassword,
  updateCmsAuthor,
} from "./author/operations" with { type: "ref" };
import { getCmsOperationLogList } from "./log/operations" with { type: "ref" };
import {
  archiveCmsPost,
  batchCmsPostOperation,
  checkCmsPostSeo,
  createCmsPost,
  getCmsDashboardStats,
  getCmsPostDetail,
  getCmsPostList,
  getCmsRecycleList,
  moveCmsPostToRecycle,
  permanentDeleteCmsPost,
  rebuildCmsSitemap,
  reviewCmsPost,
  revertCmsPostFromRecycle,
  submitCmsPostForReview,
  updateCmsPost,
} from "./post/operations" with { type: "ref" };
import { batchImportCmsPostsFromMarkdown } from "./post/batchImportOperations" with { type: "ref" };
import {
  getPublicCmsPostDetail,
  getPublicCmsPostList,
} from "./post/publicOperations" with { type: "ref" };
import { cmsRecycleCleanupJob } from "./recycleCleanupJob" with { type: "ref" };
import { cmsSitemapApi } from "./sitemapApi" with { type: "ref" };
import {
  createCmsTag,
  deleteCmsTag,
  getAllCmsTags,
  updateCmsTag,
} from "./tag/operations" with { type: "ref" };

// CMS routes intentionally do NOT use `{ authRequired: true }`: that flag
// redirects to the app-wide `authConfig.onAuthFailedRedirectTo` ("/login"),
// which would send CMS visitors to the main SaaS login page instead of
// /admin/cms/login. Auth + role gating instead happens client-side in
// CmsLayout (src/cms/components/layout/CmsLayout.tsx, via useAuth() +
// getCurrentCmsAuthor) and independently, per-operation, server-side via
// requireCmsAuthor/requireCmsAdmin (src/cms/service/authz.ts) — mirroring
// the existing DefaultLayout + isAdmin 403 pattern used by src/admin/.
export const cmsSpec: Spec = [
  // --- Admin-facing routes ---
  route("CmsLoginRoute", "/admin/cms/login", page(LoginPage)),
  route("CmsDashboardRoute", "/admin/cms/dashboard", page(DashboardPage)),
  route("CmsPostListRoute", "/admin/cms/post/list", page(PostListPage)),
  route("CmsPostEditRoute", "/admin/cms/post/edit/:postId", page(PostEditPage)),
  route("CmsRecycleRoute", "/admin/cms/post/recycle", page(RecyclePage)),
  route("CmsTagRoute", "/admin/cms/tag", page(TagPage)),
  route("CmsAuthorRoute", "/admin/cms/author", page(AuthorPage)),
  route("CmsLogRoute", "/admin/cms/log", page(LogPage)),

  // --- Public blog routes (new, see plan Context section) ---
  route("BlogListRoute", "/blog", page(BlogListPage)),
  route("BlogPostRoute", "/blog/:slug", page(BlogPostPage)),

  // --- Auth / account ---
  query(getCurrentCmsAuthor, { entities: ["User", "CmsAuthorProfile"] }),
  action(recordCmsLoginLog, {
    entities: ["User", "CmsAuthorProfile", "CmsOperationLog"],
  }),
  action(selfUpdateCmsPassword, {
    entities: ["User", "CmsAuthorProfile", "CmsOperationLog"],
  }),
  action(createCmsAuthor, {
    entities: ["User", "CmsAuthorProfile", "CmsOperationLog"],
  }),
  query(getCmsAuthorList, { entities: ["User", "CmsAuthorProfile"] }),
  action(updateCmsAuthor, {
    entities: ["User", "CmsAuthorProfile", "CmsOperationLog"],
  }),
  action(resetCmsAuthorPassword, {
    entities: ["User", "CmsAuthorProfile", "CmsOperationLog"],
  }),

  // --- Tags ---
  action(createCmsTag, {
    entities: ["User", "CmsAuthorProfile", "CmsTag", "CmsOperationLog"],
  }),
  query(getAllCmsTags, { entities: ["User", "CmsAuthorProfile", "CmsTag"] }),
  action(updateCmsTag, {
    entities: ["User", "CmsAuthorProfile", "CmsTag", "CmsOperationLog"],
  }),
  action(deleteCmsTag, {
    entities: ["User", "CmsAuthorProfile", "CmsTag", "CmsOperationLog"],
  }),

  // --- Posts: CRUD + workflow ---
  action(createCmsPost, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsTag", "CmsOperationLog"],
  }),
  action(updateCmsPost, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsTag", "CmsOperationLog"],
  }),
  query(getCmsPostList, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsTag"],
  }),
  query(getCmsPostDetail, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsTag"],
  }),
  action(submitCmsPostForReview, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),
  action(reviewCmsPost, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),
  action(archiveCmsPost, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),
  action(moveCmsPostToRecycle, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),
  query(getCmsRecycleList, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsTag"],
  }),
  action(revertCmsPostFromRecycle, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),
  action(permanentDeleteCmsPost, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),
  action(batchCmsPostOperation, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),

  // --- Dashboard ---
  query(getCmsDashboardStats, { entities: ["User", "CmsAuthorProfile", "CmsPost"] }),

  // --- Bonus features ---
  query(checkCmsPostSeo, { entities: ["User", "CmsAuthorProfile"] }),
  action(rebuildCmsSitemap, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),
  action(batchImportCmsPostsFromMarkdown, {
    entities: ["User", "CmsAuthorProfile", "CmsPost", "CmsOperationLog"],
  }),

  // --- Public blog data (no auth) ---
  query(getPublicCmsPostList, { entities: ["CmsPost", "CmsTag"] }),
  query(getPublicCmsPostDetail, { entities: ["CmsPost", "CmsTag"] }),

  // --- Operation log ---
  query(getCmsOperationLogList, {
    entities: ["User", "CmsAuthorProfile", "CmsOperationLog"],
  }),

  // --- Dynamic sitemap + recycle bin auto-cleanup ---
  api("GET", "/sitemap.xml", cmsSitemapApi, { entities: ["CmsPost"] }),
  job(cmsRecycleCleanupJob, {
    executor: "PgBoss",
    schedule: {
      cron: "0 3 * * *", // once a day, off-peak
    },
    entities: ["CmsPost", "CmsOperationLog"],
  }),
];
