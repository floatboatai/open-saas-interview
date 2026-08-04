import type { PrismaClient } from "@prisma/client";
import { type CmsAuthorProfile, type CmsPost, type CmsTag, type User } from "wasp/entities";
import { config, HttpError, prisma } from "wasp/server";
import {
  type ArchiveCmsPost,
  type BatchCmsPostOperation,
  type CheckCmsPostSeo,
  type CreateCmsPost,
  type GetCmsDashboardStats,
  type GetCmsPostDetail,
  type GetCmsPostList,
  type GetCmsRecycleList,
  type MoveCmsPostToRecycle,
  type PermanentDeleteCmsPost,
  type RebuildCmsSitemap,
  type ReviewCmsPost,
  type RevertCmsPostFromRecycle,
  type SubmitCmsPostForReview,
  type UpdateCmsPost,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../../server/validation";
import { recordCmsOperationLog, type CmsDiffSnapshot } from "../service/auditLog";
import { requireCmsAdmin, requireCmsAuthor, assertOwnsPostOrIsAdmin } from "../service/authz";
import {
  assertEditable,
  assertTransition,
  statusAfterEdit,
  type CmsPostTransitionAction,
} from "../service/postStateMachine";
import { checkPostSeo } from "../service/seoCheck";
import { generateUniqueSlug } from "../service/slug";
import { autoSummary } from "../service/summary";
import { CMS_POST_PAGE_SIZE } from "./constants";

// A CmsAuthorProfile-scoped view of a Prisma CmsAuthorProfile record, used
// throughout this file. Imported as a type-only alias for readability.
type AuthorProfile = Awaited<ReturnType<typeof requireCmsAuthor>>;

// Matches the shape returned by every query below that does
// `include: { author: true, tags: true }` — declared once so the client
// (src/cms/pages/**) gets accurate field types instead of the bare CmsPost
// shape, with no `as` casts needed on either side.
export type CmsPostWithRelations = CmsPost & {
  author: CmsAuthorProfile;
  tags: CmsTag[];
};

// Shape shared by the internal workflow helpers below (submit/archive/
// recycle), which are called both from their single-post Action and from
// batchCmsPostOperation. Every real Wasp-generated action context is a
// structural superset of this (it always carries at least these two
// entities, per the `entities: [...]` list in cms.wasp.ts), so passing the
// real context in satisfies this type without an `any` escape hatch.
type CmsPostOpContext = {
  user?: User | null;
  entities: {
    CmsPost: PrismaClient["cmsPost"];
    CmsOperationLog: PrismaClient["cmsOperationLog"];
  };
};

async function isSlugTakenByOtherPost(slug: string, excludePostId?: string) {
  const existing = await prisma.cmsPost.findUnique({ where: { slug } });
  return !!existing && existing.id !== excludePostId;
}

const tagIdsSchema = z.array(z.string().nonempty()).default([]);

//#region Create
const createCmsPostInputSchema = z.object({
  title: z.string().nonempty("标题不能为空"),
  content: z.string().default(""),
  summary: z.string().optional(),
  coverImg: z.string().nullable().optional(),
  slug: z.string().optional(),
  tagIds: tagIdsSchema,
});

type CreateCmsPostInput = z.infer<typeof createCmsPostInputSchema>;

export const createCmsPost: CreateCmsPost<CreateCmsPostInput, CmsPost> = async (
  rawArgs,
  context,
) => {
  const profile = await requireCmsAuthor(context);
  const args = ensureArgsSchemaOrThrowHttpError(createCmsPostInputSchema, rawArgs);

  const { slug } = await generateUniqueSlug(args.slug || args.title, (candidate) =>
    isSlugTakenByOtherPost(candidate),
  );

  const post = await context.entities.CmsPost.create({
    data: {
      title: args.title,
      content: args.content,
      summary: autoSummary(args.content, args.summary),
      coverImg: args.coverImg ?? null,
      slug,
      status: "draft",
      author: { connect: { id: profile.id } },
      tags: { connect: args.tagIds.map((id) => ({ id })) },
    },
  });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "create_post",
    targetId: post.id,
    operateDesc: `创建文章草稿《${post.title}》`,
  });

  return post;
};
//#endregion

//#region Update (edit)
const updateCmsPostInputSchema = z.object({
  id: z.string().nonempty(),
  title: z.string().nonempty().optional(),
  content: z.string().optional(),
  summary: z.string().optional(),
  coverImg: z.string().nullable().optional(),
  slug: z.string().optional(),
  tagIds: tagIdsSchema.optional(),
  // Optimistic concurrency: the client's last-known `updatedAt` (ISO string).
  // Mismatch means someone else saved in between -> HttpError(409).
  expectedUpdatedAt: z.string().optional(),
});

type UpdateCmsPostInput = z.infer<typeof updateCmsPostInputSchema>;

export const updateCmsPost: UpdateCmsPost<UpdateCmsPostInput, CmsPost> = async (
  rawArgs,
  context,
) => {
  const profile = await requireCmsAuthor(context);
  const args = ensureArgsSchemaOrThrowHttpError(updateCmsPostInputSchema, rawArgs);

  const existing = await context.entities.CmsPost.findUnique({
    where: { id: args.id },
  });
  if (!existing || existing.status === "deleted") {
    throw new HttpError(404, "Post not found.");
  }

  assertOwnsPostOrIsAdmin(profile, existing.authorId);
  assertEditable(existing.status);

  if (
    args.expectedUpdatedAt &&
    existing.updatedAt.toISOString() !== args.expectedUpdatedAt
  ) {
    throw new HttpError(
      409,
      "This post has been modified by someone else since you loaded it. Reload and try again.",
    );
  }

  let slug = existing.slug;
  if (args.slug && args.slug !== existing.slug) {
    const result = await generateUniqueSlug(args.slug, (candidate) =>
      isSlugTakenByOtherPost(candidate, existing.id),
    );
    slug = result.slug;
  }

  const nextContent = args.content ?? existing.content;
  const nextSummary = autoSummary(nextContent, args.summary ?? existing.summary);
  const nextStatus = statusAfterEdit();

  const oldSnapshot: CmsDiffSnapshot["old"] = {
    title: existing.title,
    summary: existing.summary,
    content: existing.content,
    coverImg: existing.coverImg,
    slug: existing.slug,
    status: existing.status,
  };

  const post = await context.entities.CmsPost.update({
    where: { id: existing.id },
    data: {
      title: args.title ?? existing.title,
      content: nextContent,
      summary: nextSummary,
      coverImg: args.coverImg === undefined ? existing.coverImg : args.coverImg,
      slug,
      status: nextStatus,
      rejectMsg: null,
      ...(args.tagIds ? { tags: { set: args.tagIds.map((id) => ({ id })) } } : {}),
    },
  });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "edit_post",
    targetId: post.id,
    operateDesc:
      existing.status === "published"
        ? `编辑已发布文章《${post.title}》，已强制退回草稿，需重新提交审核`
        : `编辑文章《${post.title}》`,
    diffSnapshot: {
      old: oldSnapshot,
      new: {
        title: post.title,
        summary: post.summary,
        content: post.content,
        coverImg: post.coverImg,
        slug: post.slug,
        status: post.status,
      },
    },
  });

  return post;
};
//#endregion

//#region List / Detail
const getCmsPostListInputSchema = z.object({
  pageNum: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(CMS_POST_PAGE_SIZE),
  status: z
    .enum(["draft", "pending_review", "published", "archived"])
    .optional(),
  authorId: z.string().optional(),
  titleKeyword: z.string().optional(),
  tagId: z.string().optional(),
});

type GetCmsPostListInput = z.infer<typeof getCmsPostListInputSchema>;

export const getCmsPostList: GetCmsPostList<
  GetCmsPostListInput,
  { pageNum: number; pageSize: number; total: number; list: CmsPostWithRelations[] }
> = async (rawArgs, context) => {
  await requireCmsAuthor(context);
  const args = ensureArgsSchemaOrThrowHttpError(getCmsPostListInputSchema, rawArgs);

  // The recycle bin (status "deleted") is only ever surfaced via
  // getCmsRecycleList, regardless of what status filter is requested here.
  const where = {
    status: args.status ?? { not: "deleted" as const },
    authorId: args.authorId,
    title: args.titleKeyword ? { contains: args.titleKeyword, mode: "insensitive" as const } : undefined,
    tags: args.tagId ? { some: { id: args.tagId } } : undefined,
  };

  const [list, total] = await prisma.$transaction([
    context.entities.CmsPost.findMany({
      where,
      include: { author: true, tags: true },
      orderBy: { createdAt: "desc" },
      skip: (args.pageNum - 1) * args.pageSize,
      take: args.pageSize,
    }),
    context.entities.CmsPost.count({ where }),
  ]);

  return { pageNum: args.pageNum, pageSize: args.pageSize, total, list };
};

const postIdSchema = z.object({ id: z.string().nonempty() });

export const getCmsPostDetail: GetCmsPostDetail<
  { id: string },
  CmsPostWithRelations
> = async (
  rawArgs,
  context,
) => {
  await requireCmsAuthor(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdSchema, rawArgs);

  const post = await context.entities.CmsPost.findUnique({
    where: { id },
    include: { author: true, tags: true },
  });
  if (!post || post.status === "deleted") {
    throw new HttpError(404, "Post not found.");
  }
  return post;
};
//#endregion

//#region Workflow: submit / review / archive / recycle
async function submitForReviewInternal(
  id: string,
  context: CmsPostOpContext,
  profile: AuthorProfile,
): Promise<CmsPost> {
  const post = await context.entities.CmsPost.findUnique({ where: { id } });
  if (!post || post.status === "deleted") {
    throw new HttpError(404, "Post not found.");
  }
  assertOwnsPostOrIsAdmin(profile, post.authorId);
  assertTransition("submit_review", post.status);

  const updated = await context.entities.CmsPost.update({
    where: { id },
    data: { status: "pending_review" },
  });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "submit_review",
    targetId: id,
    operateDesc: `提交文章《${updated.title}》审核`,
  });

  return updated;
}

export const submitCmsPostForReview: SubmitCmsPostForReview<
  { id: string },
  CmsPost
> = async (rawArgs, context) => {
  const profile = await requireCmsAuthor(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdSchema, rawArgs);
  return submitForReviewInternal(id, context, profile);
};

const reviewCmsPostInputSchema = z
  .object({
    id: z.string().nonempty(),
    action: z.enum(["pass", "reject"]),
    rejectMsg: z.string().optional(),
  })
  .refine((v) => v.action !== "reject" || !!v.rejectMsg?.trim(), {
    message: "驳回文章时必须填写驳回意见",
    path: ["rejectMsg"],
  });

type ReviewCmsPostInput = z.infer<typeof reviewCmsPostInputSchema>;

export const reviewCmsPost: ReviewCmsPost<ReviewCmsPostInput, CmsPost> = async (
  rawArgs,
  context,
) => {
  const profile = await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(reviewCmsPostInputSchema, rawArgs);

  const post = await context.entities.CmsPost.findUnique({ where: { id: args.id } });
  if (!post || post.status === "deleted") {
    throw new HttpError(404, "Post not found.");
  }

  if (args.action === "pass") {
    assertTransition("review_pass", post.status);
    const updated = await context.entities.CmsPost.update({
      where: { id: post.id },
      data: { status: "published", publishTime: new Date(), rejectMsg: null },
    });
    await recordCmsOperationLog(context, {
      operatorId: profile.id,
      operateType: "review_pass",
      targetId: post.id,
      operateDesc: `审核通过《${updated.title}》，文章已发布`,
    });
    return updated;
  }

  assertTransition("review_reject", post.status);
  const updated = await context.entities.CmsPost.update({
    where: { id: post.id },
    data: { status: "draft", rejectMsg: args.rejectMsg },
  });
  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "review_reject",
    targetId: post.id,
    operateDesc: `驳回《${updated.title}》：${args.rejectMsg}`,
  });
  return updated;
};

async function archivePostInternal(
  id: string,
  context: CmsPostOpContext,
  profile: AuthorProfile,
): Promise<CmsPost> {
  const post = await context.entities.CmsPost.findUnique({ where: { id } });
  if (!post || post.status === "deleted") {
    throw new HttpError(404, "Post not found.");
  }
  assertTransition("archive", post.status);

  const updated = await context.entities.CmsPost.update({
    where: { id },
    data: { status: "archived" },
  });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "archive_post",
    targetId: id,
    operateDesc: `归档文章《${updated.title}》`,
  });

  return updated;
}

export const archiveCmsPost: ArchiveCmsPost<{ id: string }, CmsPost> = async (
  rawArgs,
  context,
) => {
  const profile = await requireCmsAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdSchema, rawArgs);
  return archivePostInternal(id, context, profile);
};

async function moveToRecycleInternal(
  id: string,
  context: CmsPostOpContext,
  profile: AuthorProfile,
): Promise<CmsPost> {
  const post = await context.entities.CmsPost.findUnique({ where: { id } });
  if (!post || post.status === "deleted") {
    throw new HttpError(404, "Post not found.");
  }
  assertTransition("move_recycle", post.status);

  const updated = await context.entities.CmsPost.update({
    where: { id },
    data: { status: "deleted", deleteTime: new Date() },
  });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "move_recycle",
    targetId: id,
    operateDesc: `将《${updated.title}》移入回收站`,
    diffSnapshot: {
      old: { status: "archived" },
      new: { status: "deleted", deleteTime: updated.deleteTime },
    },
  });

  return updated;
}

export const moveCmsPostToRecycle: MoveCmsPostToRecycle<
  { id: string },
  CmsPost
> = async (rawArgs, context) => {
  const profile = await requireCmsAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdSchema, rawArgs);
  return moveToRecycleInternal(id, context, profile);
};
//#endregion

//#region Recycle bin: list / revert / permanent delete
const getCmsRecycleListInputSchema = z.object({
  pageNum: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(CMS_POST_PAGE_SIZE),
  titleKeyword: z.string().optional(),
  deletedFrom: z.string().datetime().optional(),
  deletedTo: z.string().datetime().optional(),
});

type GetCmsRecycleListInput = z.infer<typeof getCmsRecycleListInputSchema>;

export const getCmsRecycleList: GetCmsRecycleList<
  GetCmsRecycleListInput,
  { pageNum: number; pageSize: number; total: number; list: CmsPostWithRelations[] }
> = async (rawArgs, context) => {
  await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(getCmsRecycleListInputSchema, rawArgs);

  const where = {
    status: "deleted" as const,
    title: args.titleKeyword ? { contains: args.titleKeyword, mode: "insensitive" as const } : undefined,
    deleteTime:
      args.deletedFrom || args.deletedTo
        ? {
            gte: args.deletedFrom ? new Date(args.deletedFrom) : undefined,
            lte: args.deletedTo ? new Date(args.deletedTo) : undefined,
          }
        : undefined,
  };

  const [list, total] = await prisma.$transaction([
    context.entities.CmsPost.findMany({
      where,
      include: { author: true, tags: true },
      orderBy: { deleteTime: "desc" },
      skip: (args.pageNum - 1) * args.pageSize,
      take: args.pageSize,
    }),
    context.entities.CmsPost.count({ where }),
  ]);

  return { pageNum: args.pageNum, pageSize: args.pageSize, total, list };
};

const revertCmsPostInputSchema = z.object({
  id: z.string().nonempty(),
  targetStatus: z.enum(["draft", "archived"]),
});

type RevertCmsPostInput = z.infer<typeof revertCmsPostInputSchema>;

export const revertCmsPostFromRecycle: RevertCmsPostFromRecycle<
  RevertCmsPostInput,
  CmsPost
> = async (rawArgs, context) => {
  const profile = await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(revertCmsPostInputSchema, rawArgs);

  const post = await context.entities.CmsPost.findUnique({ where: { id: args.id } });
  if (!post) {
    throw new HttpError(404, "Post not found.");
  }

  const action: CmsPostTransitionAction =
    args.targetStatus === "draft" ? "revert_to_draft" : "revert_to_archived";
  assertTransition(action, post.status);

  const updated = await context.entities.CmsPost.update({
    where: { id: post.id },
    data: { status: args.targetStatus, deleteTime: null },
  });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "recycle_revert",
    targetId: post.id,
    operateDesc: `从回收站恢复《${updated.title}》为「${args.targetStatus}」状态`,
    diffSnapshot: {
      old: { status: "deleted" },
      new: { status: updated.status },
    },
  });

  return updated;
};

export const permanentDeleteCmsPost: PermanentDeleteCmsPost<
  { id: string },
  { id: string }
> = async (rawArgs, context) => {
  const profile = await requireCmsAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdSchema, rawArgs);

  const post = await context.entities.CmsPost.findUnique({ where: { id } });
  if (!post) {
    throw new HttpError(404, "Post not found.");
  }
  assertTransition("permanent_delete", post.status);

  // Deleting the post also drops its rows in the implicit CmsPost<->CmsTag
  // join table (Postgres FK cascade) — no manual tag-unbind code needed.
  await context.entities.CmsPost.delete({ where: { id } });

  // The log intentionally keeps targetId as a loose string reference (no FK
  // to CmsPost) so it survives the post's deletion, per the doc's
  // "文章永久删除不会同步删除操作日志" requirement.
  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "permanent_delete",
    targetId: id,
    operateDesc: `永久删除文章《${post.title}》`,
  });

  return { id };
};
//#endregion

//#region Batch operations
const batchCmsPostOperationInputSchema = z.object({
  ids: z.array(z.string().nonempty()).min(1),
  action: z.enum(["archive", "submit_review", "move_recycle"]),
});

type BatchCmsPostOperationInput = z.infer<typeof batchCmsPostOperationInputSchema>;
type BatchCmsPostOperationOutput = {
  succeeded: string[];
  failed: { id: string; reason: string }[];
};

export const batchCmsPostOperation: BatchCmsPostOperation<
  BatchCmsPostOperationInput,
  BatchCmsPostOperationOutput
> = async (rawArgs, context) => {
  const profile = await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(batchCmsPostOperationInputSchema, rawArgs);

  const succeeded: string[] = [];
  const failed: { id: string; reason: string }[] = [];

  for (const id of args.ids) {
    try {
      if (args.action === "archive") {
        await archivePostInternal(id, context, profile);
      } else if (args.action === "submit_review") {
        await submitForReviewInternal(id, context, profile);
      } else {
        await moveToRecycleInternal(id, context, profile);
      }
      succeeded.push(id);
    } catch (err) {
      failed.push({
        id,
        reason: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "batch_operation",
    operateDesc: `批量「${args.action}」：成功 ${succeeded.length} 条，失败 ${failed.length} 条`,
  });

  return { succeeded, failed };
};
//#endregion

//#region SEO check + manual sitemap rebuild (bonus features)
const checkCmsPostSeoInputSchema = z.object({
  title: z.string(),
  summary: z.string(),
  content: z.string(),
  slug: z.string(),
});

type CheckCmsPostSeoInput = z.infer<typeof checkCmsPostSeoInputSchema>;

export const checkCmsPostSeo: CheckCmsPostSeo<
  CheckCmsPostSeoInput,
  ReturnType<typeof checkPostSeo>
> = async (rawArgs, context) => {
  await requireCmsAuthor(context);
  const args = ensureArgsSchemaOrThrowHttpError(checkCmsPostSeoInputSchema, rawArgs);
  return checkPostSeo(args);
};

/**
 * The sitemap itself is always generated fresh on request (see
 * src/cms/sitemapApi.ts) rather than written to a static file, so there is
 * no cache to invalidate. This action exists to give admins a concrete,
 * auditable "I confirmed the sitemap is correct" affordance, matching the
 * doc's "手动刷新Sitemap" requirement without introducing a stale-cache class
 * of bug.
 */
export const rebuildCmsSitemap: RebuildCmsSitemap<
  void,
  { url: string; postCount: number }
> = async (_args, context) => {
  const profile = await requireCmsAdmin(context);

  const postCount = await context.entities.CmsPost.count({
    where: { status: "published" },
  });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "rebuild_sitemap",
    operateDesc: `手动确认 sitemap，当前包含 ${postCount} 篇已发布文章`,
  });

  return { url: `${config.frontendUrl}/sitemap.xml`, postCount };
};
//#endregion

//#region Dashboard stats
export interface CmsDashboardStats {
  totalPosts: number;
  draftCount: number;
  pendingReviewCount: number;
  publishedCount: number;
  archivedCount: number;
  recycleCount: number;
  last7DaysPublishTrend: { date: string; count: number }[];
}

export const getCmsDashboardStats: GetCmsDashboardStats<
  void,
  CmsDashboardStats
> = async (_args, context) => {
  await requireCmsAuthor(context);

  const [draftCount, pendingReviewCount, publishedCount, archivedCount, recycleCount, publishedLast7Days] =
    await Promise.all([
      context.entities.CmsPost.count({ where: { status: "draft" } }),
      context.entities.CmsPost.count({ where: { status: "pending_review" } }),
      context.entities.CmsPost.count({ where: { status: "published" } }),
      context.entities.CmsPost.count({ where: { status: "archived" } }),
      context.entities.CmsPost.count({ where: { status: "deleted" } }),
      context.entities.CmsPost.findMany({
        where: {
          status: "published",
          publishTime: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
        },
        select: { publishTime: true },
      }),
    ]);

  const trendByDate = new Map<string, number>();
  for (let i = 6; i >= 0; i -= 1) {
    const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
    trendByDate.set(date.toISOString().slice(0, 10), 0);
  }
  for (const post of publishedLast7Days) {
    if (!post.publishTime) continue;
    const key = post.publishTime.toISOString().slice(0, 10);
    if (trendByDate.has(key)) {
      trendByDate.set(key, (trendByDate.get(key) ?? 0) + 1);
    }
  }

  return {
    totalPosts: draftCount + pendingReviewCount + publishedCount + archivedCount,
    draftCount,
    pendingReviewCount,
    publishedCount,
    archivedCount,
    recycleCount,
    last7DaysPublishTrend: Array.from(trendByDate.entries()).map(([date, count]) => ({
      date,
      count,
    })),
  };
};
//#endregion
