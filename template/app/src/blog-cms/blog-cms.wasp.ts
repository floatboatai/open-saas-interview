import { action, api, page, query, route, type Spec } from "@wasp.sh/spec";

import { AiUsagePage } from "./AiUsagePage" with { type: "ref" };
import { ApiKeysPage } from "./ApiKeysPage" with { type: "ref" };
import { KnowledgeBasePage } from "./KnowledgeBasePage" with { type: "ref" };
import { BlogIndexPage } from "./BlogIndexPage" with { type: "ref" };
import { PostEditorPage } from "./PostEditorPage" with { type: "ref" };
import { PostsAdminPage } from "./PostsAdminPage" with { type: "ref" };
import { PublicPostPage } from "./PublicPostPage" with { type: "ref" };
import { getSitemap } from "./sitemap" with { type: "ref" };
import { serveBlogMedia, uploadBlogMedia } from "./media" with { type: "ref" };
import { generateStream } from "./streamGenerate" with { type: "ref" };
import { chatCompletionsProxy } from "./proxy" with { type: "ref" };
import {
  createApiKey,
  getApiKeys,
  revokeApiKey,
} from "./apiKeys" with { type: "ref" };
import {
  addKnowledgeText,
  deleteKnowledgeDoc,
  getKnowledgeDocs,
} from "./knowledgeOps" with { type: "ref" };
import {
  createPost,
  deletePost,
  getAiUsage,
  getPost,
  getPosts,
  getPublishedPosts,
  getTags,
  publishPost,
  submitForReview,
  unpublishPost,
  updatePost,
} from "./operations" with { type: "ref" };

export const blogCmsSpec: Spec = [
  // CMS pages — top-level app features (peers of the demo app), reachable from
  // the main navbar rather than nested under the admin dashboard.
  route(
    "BlogCmsPostsRoute",
    "/posts",
    page(PostsAdminPage, { authRequired: true }),
  ),
  route(
    "BlogCmsPostEditorRoute",
    "/posts/:id",
    page(PostEditorPage, { authRequired: true }),
  ),
  route(
    "BlogCmsAiUsageRoute",
    "/ai-usage",
    page(AiUsagePage, { authRequired: true }),
  ),
  route(
    "BlogCmsApiKeysRoute",
    "/api-keys",
    page(ApiKeysPage, { authRequired: true }),
  ),
  route(
    "BlogCmsKnowledgeRoute",
    "/knowledge-base",
    page(KnowledgeBasePage, { authRequired: true }),
  ),
  // Public, no-login blog: article list + prerender-friendly article page.
  route("BlogIndexRoute", "/blog", page(BlogIndexPage)),
  route("BlogPublicPostRoute", "/blog/:slug", page(PublicPostPage)),

  // Queries.
  query(getPosts, { entities: ["Post"] }),
  query(getPost, { entities: ["Post"] }),
  // Public: only exposes PUBLISHED posts, so it needs no auth.
  query(getPublishedPosts, { entities: ["Post", "Tag"] }),
  query(getTags, { entities: ["Tag"] }),
  query(getAiUsage, { entities: ["AiCallLog", "RateLimit"] }),
  query(getApiKeys, { entities: ["ApiKey"] }),
  query(getKnowledgeDocs, { entities: ["KnowledgeDoc"] }),

  // CRUD + publishing state machine.
  action(createPost, { entities: ["Post", "Author"] }),
  action(updatePost, { entities: ["Post"] }),
  action(deletePost, { entities: ["Post"] }),
  action(publishPost, { entities: ["Post"] }),
  action(unpublishPost, { entities: ["Post"] }),

  // API-key management for the LLM gateway. createApiKey returns the plaintext
  // secret exactly once; the DB only ever holds its hash.
  action(createApiKey, { entities: ["ApiKey"] }),
  action(revokeApiKey, { entities: ["ApiKey"] }),

  // RAG knowledge base: ingest text (chunk -> embed -> Qdrant) + delete. Ingest
  // is rate-limited + logged through the same guard as the AI agents; the
  // vectors live in Qdrant, only metadata rows live in KnowledgeDoc.
  action(addKnowledgeText, {
    entities: ["KnowledgeDoc", "RateLimit", "AiCallLog"],
  }),
  action(deleteKnowledgeDoc, { entities: ["KnowledgeDoc"] }),

  // The only blocking AI action: review. Generation (write + SEO) is the SSE
  // route below. Guarded by aiGuard: rate limit + credits + log + idempotency.
  action(submitForReview, {
    entities: ["Post", "Review", "User", "RateLimit", "AiCallLog", "IdempotencyKey"],
  }),

  // Dynamic sitemap for published posts.
  api("GET", "/sitemap.xml", getSitemap, { entities: ["Post"] }),

  // SSE streaming write agent — powers the live "generate into the editor"
  // experience. Produces the article AND its SEO metadata + tags in one call.
  // Auth-gated; reuses the same unbundled cost/abuse guard primitives.
  //
  // Method is "ALL" (not "POST") on purpose: the browser sends a CORS preflight
  // OPTIONS from :3000 → :3001. Wasp mounts custom api routes WITHOUT the global
  // middleware and attaches it per-method, so a `POST`-only route never runs the
  // cors middleware for the OPTIONS preflight (Express answers it with no
  // Access-Control-Allow-Origin → the browser blocks the real request). "ALL"
  // generates `router.all(...)`, so cors handles the preflight; the handler
  // itself still only ever receives the POST.
  api("ALL", "/api/blog-cms/generate-stream", generateStream, {
    auth: true,
    entities: ["Post", "User", "RateLimit", "AiCallLog", "Tag"],
  }),

  // Blog image storage on local disk. Upload is auth-gated; the serve route is
  // public so published posts' images load for anyone. No entities: media lives
  // on the filesystem, not the DB. Upload is "ALL" for the same CORS-preflight
  // reason as generate-stream above; the serve route is a plain <img> GET that
  // triggers no preflight, so it stays "GET".
  api("ALL", "/api/blog-media", uploadBlogMedia, { auth: true }),
  api("GET", "/api/blog-media/:key", serveBlogMedia, {}),

  // OpenAI-compatible LLM gateway. NOT Wasp-session auth'd (`auth: false`): the
  // caller authenticates with an `Authorization: Bearer sk-...` API key, which
  // the handler resolves to a user before metering + billing. "ALL" for the
  // same CORS-preflight reason as generate-stream above.
  api("ALL", "/v1/chat/completions", chatCompletionsProxy, {
    auth: false,
    entities: ["ApiKey", "User", "RateLimit", "AiCallLog"],
  }),
];
