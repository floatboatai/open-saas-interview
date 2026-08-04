import { HttpError } from "wasp/server";
import {
  type GetPublicCmsPostDetail,
  type GetPublicCmsPostList,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../../server/validation";
import { CMS_POST_PAGE_SIZE } from "./constants";
import { type CmsPostWithRelations } from "./operations";

/**
 * Unauthenticated queries backing the public /blog and /blog/:slug pages
 * (src/cms/pages/public/*). Only ever return "published" posts — draft,
 * pending_review, archived, and deleted posts must never leak here.
 */

const getPublicCmsPostListInputSchema = z.object({
  pageNum: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(CMS_POST_PAGE_SIZE),
  tagId: z.string().optional(),
});

type GetPublicCmsPostListInput = z.infer<typeof getPublicCmsPostListInputSchema>;

export const getPublicCmsPostList: GetPublicCmsPostList<
  GetPublicCmsPostListInput,
  { pageNum: number; pageSize: number; total: number; list: CmsPostWithRelations[] }
> = async (rawArgs, context) => {
  const args = ensureArgsSchemaOrThrowHttpError(
    getPublicCmsPostListInputSchema,
    rawArgs,
  );

  const where = {
    status: "published" as const,
    tags: args.tagId ? { some: { id: args.tagId } } : undefined,
  };

  const [list, total] = await Promise.all([
    context.entities.CmsPost.findMany({
      where,
      include: { author: true, tags: true },
      orderBy: { publishTime: "desc" },
      skip: (args.pageNum - 1) * args.pageSize,
      take: args.pageSize,
    }),
    context.entities.CmsPost.count({ where }),
  ]);

  return { pageNum: args.pageNum, pageSize: args.pageSize, total, list };
};

const getPublicCmsPostDetailInputSchema = z.object({
  slug: z.string().nonempty(),
});

type GetPublicCmsPostDetailInput = z.infer<
  typeof getPublicCmsPostDetailInputSchema
>;

export const getPublicCmsPostDetail: GetPublicCmsPostDetail<
  GetPublicCmsPostDetailInput,
  CmsPostWithRelations
> = async (rawArgs, context) => {
  const { slug } = ensureArgsSchemaOrThrowHttpError(
    getPublicCmsPostDetailInputSchema,
    rawArgs,
  );

  const post = await context.entities.CmsPost.findUnique({
    where: { slug },
    include: { author: true, tags: true },
  });
  if (!post || post.status !== "published") {
    throw new HttpError(404, "Post not found.");
  }
  return post;
};
