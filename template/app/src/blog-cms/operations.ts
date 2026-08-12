import { Prisma, PostStatus, type PrismaClient } from "@prisma/client";
import type { Author, Post, Review, Tag } from "wasp/entities";
import { config, HttpError } from "wasp/server";
import type {
  CreatePost,
  DeletePost,
  GetAiUsage,
  GetPost,
  GetPosts,
  GetPublishedPosts,
  GetTags,
  PublishPost,
  SubmitForReview,
  UnpublishPost,
  UpdatePost,
} from "wasp/server/operations";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { runReviewAgent } from "./agents";
import {
  DEFAULT_MAX_USAGE,
  RATE_LIMIT_MAX_CALLS,
  currentWindowStart,
  withAiGuard,
} from "./aiGuard";
import { ensureUniqueSlug, isValidSlug, slugify, tagSlug } from "./slug";

type PostWithAuthorTags = Post & { author: Author; tags: Tag[] };
type PostDetail = PostWithAuthorTags & { reviews: Review[] };

const postInclude = { author: true, tags: true } as const;
const postDetailInclude = {
  author: true,
  tags: true,
  reviews: { orderBy: { createdAt: "desc" } },
} as const satisfies Prisma.PostInclude;

// --- Shared helpers --------------------------------------------------------
export function isSubscribed(user: { subscriptionStatus: string | null }): boolean {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

// A post may be edited/published by its author or any admin — enforced in the
// operation layer (defense in depth on top of the admin-route auth gate).
export function assertCanEdit(
  post: { author: { userId: string } },
  user: { id: string; isAdmin: boolean },
): void {
  const isOwner = post.author.userId === user.id;
  if (!isOwner && !user.isAdmin) {
    throw new HttpError(403, "You do not have permission to modify this post.");
  }
}

// Lazily create the one-to-one Author profile for a user on first authoring.
async function ensureAuthor(
  authorEntity: PrismaClient["author"],
  user: { id: string; username: string | null; email: string | null },
): Promise<Author> {
  const existing = await authorEntity.findUnique({ where: { userId: user.id } });
  if (existing) return existing;
  return authorEntity.create({
    data: {
      user: { connect: { id: user.id } },
      name: user.username ?? user.email ?? "Anonymous",
    },
  });
}

// Normalize a desired slug and make it unique. `taken` is fetched from the DB
// (prefix match) and resolution itself is a pure, tested function.
export async function resolveSlug(
  postEntity: PrismaClient["post"],
  desired: string,
  excludePostId?: string,
): Promise<string> {
  const base = slugify(desired);
  if (base && !isValidSlug(base)) {
    throw new HttpError(400, "The provided slug is not URL-safe.");
  }
  const collisions = await postEntity.findMany({
    where: {
      slug: { startsWith: base || "post" },
      ...(excludePostId ? { id: { not: excludePostId } } : {}),
    },
    select: { slug: true },
  });
  return ensureUniqueSlug(
    base,
    collisions.map((c) => c.slug),
  );
}

// Resolving a slug (a collision read) and then writing it are two steps with a
// race between them: two concurrent posts with the same title base can each read
// the collision set before the other commits, resolve to the same slug, and the
// second write then trips the unique constraint. Callers wrap the write in a
// retry keyed on this predicate — the retry's fresh collision read sees the
// now-committed sibling and moves on to the next suffix.
export function isSlugConflict(err: unknown): boolean {
  // Duck-typed on purpose: an `instanceof Prisma.PrismaClientKnownRequestError`
  // check is unreliable here because the error can originate from a different
  // `@prisma/client` module instance than the one this file imports (Wasp
  // re-exports Prisma through its generated SDK), so `instanceof` fails even for
  // a genuine P2002 and the retry never fires. Match on the shape instead.
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; meta?: { target?: unknown }; message?: unknown };
  if (e.code !== "P2002") return false;
  const target = e.meta?.target;
  const targetStr = Array.isArray(target) ? target.join(",") : String(target ?? "");
  // P2002's `meta.target` is usually the offending field list, but some drivers
  // omit it — fall back to the message, which names the constraint/field.
  const haystack = `${targetStr} ${typeof e.message === "string" ? e.message : ""}`;
  return haystack.toLowerCase().includes("slug");
}

export function tagConnectOrCreate(
  name: string,
): Prisma.TagCreateOrConnectWithoutPostsInput {
  const trimmed = name.trim();
  return {
    where: { name: trimmed },
    // `tagSlug` (not the post `slugify(...) || "tag"` fallback) so non-ASCII
    // names don't all collapse to one slug and trip Tag.slug's unique index.
    create: { name: trimmed, slug: tagSlug(trimmed) },
  };
}

// Build a de-duplicated `connectOrCreate` list from raw tag names. The model can
// emit duplicate names, or two distinct names whose slugs collide; either would
// try to create two Tags with the same unique `name`/`slug` in a single write
// and abort the whole transaction. Drop repeats (by trimmed name AND by slug),
// keeping the first occurrence, so the nested write is always internally
// conflict-free.
export function tagsConnectOrCreate(
  names: string[],
): Prisma.TagCreateOrConnectWithoutPostsInput[] {
  const seenName = new Set<string>();
  const seenSlug = new Set<string>();
  const out: Prisma.TagCreateOrConnectWithoutPostsInput[] = [];
  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const slug = tagSlug(trimmed);
    if (seenName.has(trimmed) || seenSlug.has(slug)) continue;
    seenName.add(trimmed);
    seenSlug.add(slug);
    out.push({ where: { name: trimmed }, create: { name: trimmed, slug } });
  }
  return out;
}

//#region Queries
const getPostsInputSchema = z.object({
  status: z.string().optional(),
  skip: z.number().int().min(0).default(0),
  take: z.number().int().min(1).max(100).default(20),
});
// Use `z.input` (not `z.infer`) so `skip`/`take` stay optional for callers —
// their zod `.default()`s are applied server-side by the parse below.
type GetPostsInput = z.input<typeof getPostsInputSchema>;
type GetPostsResult = { posts: PostWithAuthorTags[]; total: number };

export const getPosts: GetPosts<GetPostsInput, GetPostsResult> = async (
  rawArgs,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const args = ensureArgsSchemaOrThrowHttpError(getPostsInputSchema, rawArgs ?? {});

  const filters: Prisma.PostWhereInput[] = [];
  if (args.status) filters.push({ status: args.status as PostStatus });
  // Non-admins only see their own posts plus everyone's published posts.
  if (!context.user.isAdmin) {
    filters.push({
      OR: [
        { author: { userId: context.user.id } },
        { status: PostStatus.PUBLISHED },
      ],
    });
  }
  const where: Prisma.PostWhereInput = filters.length ? { AND: filters } : {};

  const [posts, total] = await Promise.all([
    context.entities.Post.findMany({
      where,
      include: postInclude,
      orderBy: { updatedAt: "desc" },
      skip: args.skip,
      take: args.take,
    }),
    context.entities.Post.count({ where }),
  ]);
  return { posts, total };
};

// Public blog index. Unlike `getPosts` (auth-gated, author/admin scoped), this
// query is intentionally unauthenticated and only ever exposes PUBLISHED posts,
// so it can back the no-login-required article list. Supports a text search, a
// tag filter, and pagination, and returns the set of tags that actually appear
// on published posts so the client can render category chips without a second
// round-trip (or leaking draft-only tags).
const getPublishedPostsInputSchema = z.object({
  search: z.string().trim().optional(),
  tag: z.string().trim().optional(),
  skip: z.number().int().min(0).default(0),
  take: z.number().int().min(1).max(50).default(24),
});
type GetPublishedPostsInput = z.input<typeof getPublishedPostsInputSchema>;
type PublicTag = { name: string; slug: string };
type GetPublishedPostsResult = {
  posts: PostWithAuthorTags[];
  total: number;
  tags: PublicTag[];
};

export const getPublishedPosts: GetPublishedPosts<
  GetPublishedPostsInput,
  GetPublishedPostsResult
> = async (rawArgs, context) => {
  const args = ensureArgsSchemaOrThrowHttpError(
    getPublishedPostsInputSchema,
    rawArgs ?? {},
  );

  const where: Prisma.PostWhereInput = {
    status: PostStatus.PUBLISHED,
    ...(args.tag ? { tags: { some: { slug: args.tag } } } : {}),
    ...(args.search
      ? {
          OR: [
            { title: { contains: args.search, mode: "insensitive" } },
            { excerpt: { contains: args.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [posts, total, tags] = await Promise.all([
    context.entities.Post.findMany({
      where,
      include: postInclude,
      orderBy: { publishedAt: "desc" },
      skip: args.skip,
      take: args.take,
    }),
    context.entities.Post.count({ where }),
    context.entities.Tag.findMany({
      where: { posts: { some: { status: PostStatus.PUBLISHED } } },
      orderBy: { name: "asc" },
      select: { name: true, slug: true },
    }),
  ]);
  return { posts, total, tags };
};

const getPostInputSchema = z.object({
  id: z.string().optional(),
  slug: z.string().optional(),
});
type GetPostInput = z.infer<typeof getPostInputSchema>;

// Fetch by id (editor) or slug (public page). Non-published posts are only
// visible to their author or an admin; everyone else gets a 404.
export const getPost: GetPost<GetPostInput, PostDetail> = async (
  rawArgs,
  context,
) => {
  const { id, slug } = ensureArgsSchemaOrThrowHttpError(getPostInputSchema, rawArgs);
  if (!id && !slug) throw new HttpError(400, "Provide a post id or slug.");

  const post = await context.entities.Post.findFirst({
    where: id ? { id } : { slug },
    include: postDetailInclude,
  });
  if (!post) throw new HttpError(404, "Post not found.");

  if (post.status !== PostStatus.PUBLISHED) {
    const isOwner = context.user && post.author.userId === context.user.id;
    if (!isOwner && !context.user?.isAdmin) {
      throw new HttpError(404, "Post not found.");
    }
  }
  return post;
};

export const getTags: GetTags<void, Tag[]> = async (_args, context) => {
  return context.entities.Tag.findMany({ orderBy: { name: "asc" } });
};

// One point on the usage-over-time chart: an hourly bucket over the last 24h.
type AiUsagePoint = {
  label: string; // "14:00"
  calls: number;
  cost: number; // ¥
  tokens: number; // prompt + completion
};

type AiUsageSummary = {
  totalCalls: number;
  okCount: number;
  errorCount: number;
  totalCostYuan: number; // ¥ spent in the window
  promptTokens: number;
  cachedInputTokens: number;
  completionTokens: number;
  byAgent: Record<string, number>;
  balanceYuan: number; // remaining wallet balance, ¥
  windowUsage: number;
  windowLimit: number;
  series: AiUsagePoint[]; // hourly, oldest -> newest
};

const USAGE_WINDOW_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;

// Aggregates the last 24h of AiCallLog. Admins see global usage; others see
// only their own. Reports spend/tokens, an hourly time series for the charts,
// the remaining wallet balance, and current rate-limit window consumption.
export const getAiUsage: GetAiUsage<void, AiUsageSummary> = async (
  _args,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const scope = context.user.isAdmin ? {} : { userId: context.user.id };
  const now = Date.now();
  const since = new Date(now - USAGE_WINDOW_HOURS * HOUR_MS);
  const logs = await context.entities.AiCallLog.findMany({
    where: { ...scope, createdAt: { gte: since } },
  });

  // Pre-seed one bucket per hour (oldest -> newest) so the chart has a stable
  // x-axis even for hours with no activity.
  const series: AiUsagePoint[] = [];
  for (let i = USAGE_WINDOW_HOURS - 1; i >= 0; i--) {
    const d = new Date(now - i * HOUR_MS);
    series.push({
      label: `${String(d.getHours()).padStart(2, "0")}:00`,
      calls: 0,
      cost: 0,
      tokens: 0,
    });
  }

  const byAgent: Record<string, number> = {};
  let totalCostYuan = 0;
  let promptTokens = 0;
  let cachedInputTokens = 0;
  let completionTokens = 0;
  let okCount = 0;
  let errorCount = 0;
  for (const log of logs) {
    byAgent[log.agent] = (byAgent[log.agent] ?? 0) + 1;
    const cost = Number(log.cost);
    const tokens = log.promptTokens + log.completionTokens;
    totalCostYuan += cost;
    promptTokens += log.promptTokens;
    cachedInputTokens += log.cachedInputTokens;
    completionTokens += log.completionTokens;
    if (log.status === "ok") okCount++;
    else errorCount++;

    const hoursAgo = Math.floor((now - log.createdAt.getTime()) / HOUR_MS);
    const idx = USAGE_WINDOW_HOURS - 1 - hoursAgo;
    if (idx >= 0 && idx < series.length) {
      series[idx].calls += 1;
      series[idx].cost += cost;
      series[idx].tokens += tokens;
    }
  }

  const windowRecord = await context.entities.RateLimit.findUnique({
    where: {
      userId_windowStart: {
        userId: context.user.id,
        windowStart: currentWindowStart(),
      },
    },
  });

  return {
    totalCalls: logs.length,
    okCount,
    errorCount,
    totalCostYuan,
    promptTokens,
    cachedInputTokens,
    completionTokens,
    byAgent,
    balanceYuan: Number(context.user.aiBalance),
    windowUsage: windowRecord?.count ?? 0,
    windowLimit: RATE_LIMIT_MAX_CALLS,
    series,
  };
};
//#endregion

//#region CRUD actions
const createPostInputSchema = z.object({
  title: z.string().min(1),
  body: z.string().default(""),
  excerpt: z.string().optional(),
  slug: z.string().optional(),
  tagNames: z.array(z.string()).optional(),
});
type CreatePostInput = z.infer<typeof createPostInputSchema>;

export const createPost: CreatePost<CreatePostInput, PostWithAuthorTags> = async (
  rawArgs,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const args = ensureArgsSchemaOrThrowHttpError(createPostInputSchema, rawArgs);
  const author = await ensureAuthor(context.entities.Author, context.user);
  const slug = await resolveSlug(context.entities.Post, args.slug || args.title);

  return context.entities.Post.create({
    data: {
      title: args.title,
      body: args.body,
      excerpt: args.excerpt,
      slug,
      author: { connect: { id: author.id } },
      tags: args.tagNames
        ? { connectOrCreate: tagsConnectOrCreate(args.tagNames) }
        : undefined,
    },
    include: postInclude,
  });
};

const updatePostInputSchema = z.object({
  id: z.string(),
  title: z.string().min(1).optional(),
  body: z.string().optional(),
  excerpt: z.string().optional(),
  coverImage: z.string().nullable().optional(),
  slug: z.string().optional(),
  metaTitle: z.string().optional(),
  metaDescription: z.string().optional(),
  keywords: z.string().optional(),
  tagNames: z.array(z.string()).optional(),
});
type UpdatePostInput = z.infer<typeof updatePostInputSchema>;

export const updatePost: UpdatePost<UpdatePostInput, PostWithAuthorTags> = async (
  rawArgs,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const args = ensureArgsSchemaOrThrowHttpError(updatePostInputSchema, rawArgs);
  const post = await context.entities.Post.findUnique({
    where: { id: args.id },
    include: { author: true },
  });
  if (!post) throw new HttpError(404, "Post not found.");
  assertCanEdit(post, context.user);

  // Only re-resolve the slug when the user explicitly changes it, so editing a
  // title never silently breaks an already-published URL.
  let slug = post.slug;
  if (args.slug && args.slug !== post.slug) {
    slug = await resolveSlug(context.entities.Post, args.slug, post.id);
  }

  return context.entities.Post.update({
    where: { id: args.id },
    data: {
      title: args.title,
      body: args.body,
      excerpt: args.excerpt,
      coverImage: args.coverImage,
      metaTitle: args.metaTitle,
      metaDescription: args.metaDescription,
      keywords: args.keywords,
      slug,
      tags: args.tagNames
        ? { set: [], connectOrCreate: tagsConnectOrCreate(args.tagNames) }
        : undefined,
    },
    include: postInclude,
  });
};

const postIdInputSchema = z.object({ id: z.string() });
type PostIdInput = z.infer<typeof postIdInputSchema>;

export const deletePost: DeletePost<PostIdInput, { id: string }> = async (
  rawArgs,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdInputSchema, rawArgs);
  const post = await context.entities.Post.findUnique({
    where: { id },
    include: { author: true },
  });
  if (!post) throw new HttpError(404, "Post not found.");
  assertCanEdit(post, context.user);
  await context.entities.Post.delete({ where: { id } });
  return { id };
};
//#endregion

//#region Publishing state machine
// Publishing is a deterministic, permission-checked transition — intentionally
// NOT an AI action. Requires an APPROVED post with complete SEO metadata, then
// stamps publishedAt + canonicalUrl (the SEO publish pipeline).
export const publishPost: PublishPost<PostIdInput, PostWithAuthorTags> = async (
  rawArgs,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdInputSchema, rawArgs);
  const post = await context.entities.Post.findUnique({
    where: { id },
    include: { author: true },
  });
  if (!post) throw new HttpError(404, "Post not found.");
  assertCanEdit(post, context.user);

  if (post.status !== PostStatus.APPROVED) {
    throw new HttpError(400, "Only approved posts can be published.");
  }
  if (!post.metaTitle || !post.metaDescription) {
    throw new HttpError(
      400,
      "SEO metadata (meta title and description) is required before publishing.",
    );
  }

  return context.entities.Post.update({
    where: { id },
    data: {
      status: PostStatus.PUBLISHED,
      publishedAt: new Date(),
      canonicalUrl: `${config.frontendUrl}/blog/${post.slug}`,
    },
    include: postInclude,
  });
};

export const unpublishPost: UnpublishPost<PostIdInput, PostWithAuthorTags> = async (
  rawArgs,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdInputSchema, rawArgs);
  const post = await context.entities.Post.findUnique({
    where: { id },
    include: { author: true },
  });
  if (!post) throw new HttpError(404, "Post not found.");
  assertCanEdit(post, context.user);
  if (post.status !== PostStatus.PUBLISHED) {
    throw new HttpError(400, "Only published posts can be unpublished.");
  }
  return context.entities.Post.update({
    where: { id },
    data: { status: PostStatus.DRAFT, publishedAt: null },
    include: postInclude,
  });
};
//#endregion

//#region AI actions (wrapped by aiGuard)
// Content generation lives in the streaming route (streamGenerate.ts): the
// write agent produces the article AND its SEO metadata in a single call. The
// only blocking AI action left is review, below. The DB side effects live
// INSIDE the guard's `run` and the final entity is the guarded result, so an
// idempotent replay returns the same entity without re-running the model.
const postAiInputSchema = z.object({
  id: z.string(),
  idempotencyKey: z.string().optional(),
});
type PostAiInput = z.infer<typeof postAiInputSchema>;

// Submitting moves DRAFT/REJECTED -> PENDING_REVIEW immediately and returns; the
// AI review then runs OUT OF BAND and lands the post in APPROVED/REJECTED with a
// Review row for audit. Review is a reasoning-model call over a whole article,
// which can take many seconds — too long to hold a request open (a blocking call
// surfaced to the client as a timeout / "hang"). Persisting PENDING_REVIEW lets
// the editor show an "in review" state and poll for the verdict.
//
// The background task is fire-and-forget on this single server (at-most-once): a
// multi-instance / crash-tolerant deployment would move it to a durable job
// queue (Wasp Jobs / pg-boss) so an in-flight review survives a restart instead
// of leaving the post stuck in PENDING_REVIEW. The DRAFT/REJECTED precondition
// above doubles as a re-entry lock, so a double-click can't launch two reviews.
export const submitForReview: SubmitForReview<PostAiInput, PostDetail> = async (
  rawArgs,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const { id, idempotencyKey } = ensureArgsSchemaOrThrowHttpError(
    postAiInputSchema,
    rawArgs,
  );
  const post = await context.entities.Post.findUnique({
    where: { id },
    include: { author: true },
  });
  if (!post) throw new HttpError(404, "Post not found.");
  assertCanEdit(post, context.user);
  if (post.status !== PostStatus.DRAFT && post.status !== PostStatus.REJECTED) {
    throw new HttpError(400, "Only draft or rejected posts can be submitted.");
  }

  // Flip to PENDING_REVIEW and return right away.
  const pending = await context.entities.Post.update({
    where: { id },
    data: { status: PostStatus.PENDING_REVIEW },
    include: postDetailInclude,
  });

  // Run the guarded review off the request path. On success the post lands in
  // APPROVED/REJECTED with a Review row; on ANY failure (guard rejection or a
  // model error) we roll it back to DRAFT so it stays editable and re-submittable
  // — withAiGuard's own refund path returns the held credit.
  void (async () => {
    try {
      await withAiGuard<PostDetail>({
        user: context.user!,
        entities: context.entities,
        agent: "review",
        isSubscribed: isSubscribed(context.user!),
        idempotencyKey,
        maxUsage: DEFAULT_MAX_USAGE,
        // Review is an automated publish-workflow gate, not a user-initiated
        // generation: it must not consume the user's hourly call budget or AI
        // balance. Leaving it metered also caused the visible bug — once the
        // budget was spent on writes, the background review was rejected with a
        // 429 and the catch below rolled the post straight back out of
        // PENDING_REVIEW, so the "in review" state never showed.
        metered: false,
        run: async () => {
          const { data: verdict, usage } = await runReviewAgent({
            title: post.title,
            body: post.body,
            metaTitle: post.metaTitle,
            metaDescription: post.metaDescription,
            keywords: post.keywords,
          });
          await context.entities.Review.create({
            data: {
              post: { connect: { id } },
              passed: verdict.passed,
              score: verdict.score,
              issues: JSON.stringify(verdict.issues),
              summary: verdict.summary,
            },
          });
          const updated = await context.entities.Post.update({
            where: { id },
            data: {
              status: verdict.passed ? PostStatus.APPROVED : PostStatus.REJECTED,
            },
            include: postDetailInclude,
          });
          return { data: updated, usage };
        },
      });
    } catch (err) {
      console.error(`[submitForReview] background review failed for post ${id}:`, err);
      await context.entities.Post.update({
        where: { id },
        data: { status: PostStatus.DRAFT },
      }).catch(() => {});
    }
  })();

  return pending;
};
//#endregion
