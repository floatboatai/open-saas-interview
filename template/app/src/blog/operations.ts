import {
  BlogPostStatus,
  BlogRole,
  Prisma,
  type BlogPost,
  type User,
} from "@prisma/client";
import sanitizeHtml from "sanitize-html";
import { env, HttpError, prisma } from "wasp/server";
import type {
  CreateBlogPost,
  DeleteBlogPost,
  GetBlogPost,
  GetBlogPosts,
  GetPublishedBlogPost,
  GetPublishedBlogPosts,
  PublishBlogPost,
  SaveBlogPost,
  SubmitBlogPostForReview,
  UnpublishBlogPost,
  ValidateBlogPost,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  ensureCmsAccess,
  ensureDeleteAccess,
  ensureReviewAccess,
} from "./permissions";
import {
  appendBrokenInternalLinks,
  auditBlogPost,
  canonicalForSlug,
  type BlogSeoInput,
  type SeoReport,
} from "./seo";

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const postIdSchema = z.object({ id: z.string().uuid() });
const versionedPostSchema = postIdSchema.extend({
  version: z.number().int().positive(),
});
const postFieldsSchema = z.object({
  title: z.string().max(100),
  slug: z.string().min(1).max(100).regex(slugPattern),
  excerpt: z.string().max(320),
  contentHtml: z.string().max(500_000),
  canonicalUrl: z.string().max(2_048),
  coverImageUrl: z.string().url().max(2_048).nullable().optional(),
  coverImageAlt: z.string().max(240).nullable().optional(),
});
const savePostSchema = versionedPostSchema.extend(postFieldsSchema.shape);
const validatePostSchema = postIdSchema
  .partial()
  .extend(postFieldsSchema.shape);

export type CmsPost = BlogPost & {
  author: Pick<User, "id" | "email" | "username">;
};

export type CmsCapabilities = {
  canReview: boolean;
  canDelete: boolean;
  canEditAll: boolean;
};

export type CmsPostList = {
  posts: CmsPost[];
  capabilities: CmsCapabilities;
};

export type PublicBlogPostSummary = Pick<
  BlogPost,
  | "id"
  | "title"
  | "slug"
  | "excerpt"
  | "coverImageUrl"
  | "coverImageAlt"
  | "publishedAt"
  | "updatedAt"
> & {
  author: Pick<User, "username">;
};

export type PublicBlogPost = PublicBlogPostSummary &
  Pick<BlogPost, "contentHtml" | "canonicalUrl">;

const postWithAuthor = {
  author: {
    select: { id: true, email: true, username: true },
  },
} satisfies Prisma.BlogPostInclude;

const publicAuthor = {
  author: { select: { username: true } },
} satisfies Prisma.BlogPostInclude;

export const getPublishedBlogPosts: GetPublishedBlogPosts<
  void,
  PublicBlogPostSummary[]
> = async (_args, context) => {
  return context.entities.BlogPost.findMany({
    where: { status: BlogPostStatus.PUBLISHED },
    select: {
      id: true,
      title: true,
      slug: true,
      excerpt: true,
      coverImageUrl: true,
      coverImageAlt: true,
      publishedAt: true,
      updatedAt: true,
      ...publicAuthor,
    },
    orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
  });
};

export const getPublishedBlogPost: GetPublishedBlogPost<
  { slug: string },
  PublicBlogPost
> = async (rawArgs, context) => {
  const { slug } = ensureArgsSchemaOrThrowHttpError(
    z.object({ slug: z.string().min(1).max(100).regex(slugPattern) }),
    rawArgs,
  );
  const post = await context.entities.BlogPost.findFirst({
    where: { slug, status: BlogPostStatus.PUBLISHED },
    select: {
      id: true,
      title: true,
      slug: true,
      excerpt: true,
      contentHtml: true,
      canonicalUrl: true,
      coverImageUrl: true,
      coverImageAlt: true,
      publishedAt: true,
      updatedAt: true,
      ...publicAuthor,
    },
  });
  if (!post) throw new HttpError(404, "Published post not found.");
  return post;
};

export const getBlogPosts: GetBlogPosts<void, CmsPostList> = async (
  _args,
  context,
) => {
  const user = ensureCmsAccess(context.user);
  const canEditAll = user.isAdmin || user.blogRole === BlogRole.EDITOR;
  const posts = await context.entities.BlogPost.findMany({
    where: canEditAll ? undefined : { authorId: user.id },
    include: postWithAuthor,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
  });

  return {
    posts,
    capabilities: {
      canReview: canEditAll,
      canDelete: user.isAdmin,
      canEditAll,
    },
  };
};

export const getBlogPost: GetBlogPost<{ id: string }, CmsPost> = async (
  rawArgs,
  context,
) => {
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdSchema, rawArgs);
  const user = ensureCmsAccess(context.user);
  const post = await context.entities.BlogPost.findUnique({
    where: { id },
    include: postWithAuthor,
  });
  if (!post) throw new HttpError(404, "Post not found.");
  ensureCanEditPost(user, post);
  return post;
};

export const createBlogPost: CreateBlogPost<
  { title?: string },
  CmsPost
> = async (rawArgs, context) => {
  const user = ensureCmsAccess(context.user);
  const { title } = ensureArgsSchemaOrThrowHttpError(
    z.object({ title: z.string().max(100).optional() }),
    rawArgs,
  );
  const resolvedTitle = title?.trim() || "Untitled post";
  const slug = `${slugify(resolvedTitle) || "untitled"}-${Date.now().toString(36)}`;
  const canonicalUrl = canonicalForSlug(slug, env.BLOG_SITE_URL);
  const contentHtml =
    "<h2>Start with the reader's question</h2><p>Write the first useful answer here.</p>";
  const report = auditBlogPost({
    title: resolvedTitle,
    slug,
    excerpt: "",
    contentHtml,
    canonicalUrl,
    siteUrl: env.BLOG_SITE_URL,
  });

  return context.entities.BlogPost.create({
    data: {
      title: resolvedTitle,
      slug,
      excerpt: "",
      contentHtml,
      canonicalUrl,
      status: BlogPostStatus.DRAFT,
      seoScore: report.score,
      seoReport: toJson(report),
      authorId: user.id,
    },
    include: postWithAuthor,
  });
};

export const saveBlogPost: SaveBlogPost<
  z.infer<typeof savePostSchema>,
  CmsPost
> = async (rawArgs, context) => {
  const args = ensureArgsSchemaOrThrowHttpError(savePostSchema, rawArgs);
  const user = ensureCmsAccess(context.user);
  const existing = await context.entities.BlogPost.findUnique({
    where: { id: args.id },
  });
  if (!existing) throw new HttpError(404, "Post not found.");
  ensureCanEditPost(user, existing);
  if (
    existing.status === BlogPostStatus.PUBLISHED ||
    existing.status === BlogPostStatus.ARCHIVED
  ) {
    throw new HttpError(
      409,
      "Published or archived posts must be returned to draft before editing.",
    );
  }
  if (
    existing.status === BlogPostStatus.IN_REVIEW &&
    !user.isAdmin &&
    user.blogRole !== BlogRole.EDITOR
  ) {
    throw new HttpError(
      409,
      "Authors cannot edit a post after it has been submitted for review.",
    );
  }

  const contentHtml = sanitizePostHtml(args.contentHtml);
  const seoInput = toSeoInput({ ...args, contentHtml });
  const report = await auditWithInternalTargets(seoInput, args.id);

  try {
    return await prisma.$transaction(async (tx) => {
      const result = await tx.blogPost.updateMany({
        where: { id: args.id, version: args.version },
        data: {
          title: args.title.trim(),
          slug: args.slug,
          excerpt: args.excerpt.trim(),
          contentHtml,
          canonicalUrl: args.canonicalUrl.trim(),
          coverImageUrl: emptyToNull(args.coverImageUrl),
          coverImageAlt: emptyToNull(args.coverImageAlt),
          seoScore: report.score,
          seoReport: toJson(report),
          version: { increment: 1 },
        },
      });
      if (result.count !== 1) {
        throw new HttpError(
          409,
          "This post changed in another session. Reload before saving again.",
        );
      }
      return tx.blogPost.findUniqueOrThrow({
        where: { id: args.id },
        include: postWithAuthor,
      });
    });
  } catch (error) {
    throwFriendlySlugConflict(error);
  }
};

export const validateBlogPost: ValidateBlogPost<
  z.infer<typeof validatePostSchema>,
  SeoReport
> = async (rawArgs, context) => {
  const args = ensureArgsSchemaOrThrowHttpError(validatePostSchema, rawArgs);
  ensureCmsAccess(context.user);
  return auditWithInternalTargets(
    toSeoInput({ ...args, contentHtml: sanitizePostHtml(args.contentHtml) }),
    args.id,
  );
};

export const submitBlogPostForReview: SubmitBlogPostForReview<
  z.infer<typeof versionedPostSchema>,
  CmsPost
> = async (rawArgs, context) => {
  const args = ensureArgsSchemaOrThrowHttpError(versionedPostSchema, rawArgs);
  const user = ensureCmsAccess(context.user);
  const post = await context.entities.BlogPost.findUnique({
    where: { id: args.id },
  });
  if (!post) throw new HttpError(404, "Post not found.");
  ensureCanEditPost(user, post);
  if (post.status !== BlogPostStatus.DRAFT) {
    throw new HttpError(409, "Only draft posts can be submitted for review.");
  }
  return updateStatusWithVersion(
    args,
    BlogPostStatus.IN_REVIEW,
    postWithAuthor,
  );
};

export const publishBlogPost: PublishBlogPost<
  z.infer<typeof versionedPostSchema>,
  CmsPost
> = async (rawArgs, context) => {
  const args = ensureArgsSchemaOrThrowHttpError(versionedPostSchema, rawArgs);
  ensureReviewAccess(context.user);
  const post = await context.entities.BlogPost.findUnique({
    where: { id: args.id },
  });
  if (!post) throw new HttpError(404, "Post not found.");
  if (post.status !== BlogPostStatus.IN_REVIEW) {
    throw new HttpError(
      409,
      "A post must be submitted for review before publishing.",
    );
  }

  const report = await auditWithInternalTargets(toSeoInput(post), post.id);
  if (!report.publishable) {
    throw new HttpError(422, "SEO validation failed. Fix all errors first.", {
      report,
    });
  }

  const publishedAt = post.publishedAt || new Date();
  const sitemapLoc = canonicalForSlug(post.slug, env.BLOG_SITE_URL);
  return prisma.$transaction(async (tx) => {
    const result = await tx.blogPost.updateMany({
      where: { id: post.id, version: args.version },
      data: {
        status: BlogPostStatus.PUBLISHED,
        publishedAt,
        seoScore: report.score,
        seoReport: toJson(report),
        version: { increment: 1 },
      },
    });
    if (result.count !== 1) throwVersionConflict();

    await tx.blogSitemapEntry.upsert({
      where: { postId: post.id },
      create: {
        postId: post.id,
        loc: sitemapLoc,
        lastModified: new Date(),
        publishedAt,
      },
      update: {
        loc: sitemapLoc,
        lastModified: new Date(),
        publishedAt,
      },
    });

    return tx.blogPost.findUniqueOrThrow({
      where: { id: post.id },
      include: postWithAuthor,
    });
  });
};

export const unpublishBlogPost: UnpublishBlogPost<
  z.infer<typeof versionedPostSchema>,
  CmsPost
> = async (rawArgs, context) => {
  const args = ensureArgsSchemaOrThrowHttpError(versionedPostSchema, rawArgs);
  ensureReviewAccess(context.user);
  return prisma.$transaction(async (tx) => {
    const result = await tx.blogPost.updateMany({
      where: {
        id: args.id,
        version: args.version,
        status: BlogPostStatus.PUBLISHED,
      },
      data: {
        status: BlogPostStatus.DRAFT,
        version: { increment: 1 },
      },
    });
    if (result.count !== 1) throwVersionConflict();
    await tx.blogSitemapEntry.deleteMany({ where: { postId: args.id } });
    return tx.blogPost.findUniqueOrThrow({
      where: { id: args.id },
      include: postWithAuthor,
    });
  });
};

export const deleteBlogPost: DeleteBlogPost<
  { id: string },
  { id: string }
> = async (rawArgs, context) => {
  const { id } = ensureArgsSchemaOrThrowHttpError(postIdSchema, rawArgs);
  ensureDeleteAccess(context.user);
  await context.entities.BlogPost.delete({ where: { id } });
  return { id };
};

async function auditWithInternalTargets(input: BlogSeoInput, postId?: string) {
  const report = auditBlogPost({ ...input, siteUrl: env.BLOG_SITE_URL });
  const linkedSlugs = report.facts.internalLinks
    .map((href) => blogSlugFromHref(href, env.BLOG_SITE_URL))
    .filter((slug): slug is string => Boolean(slug));
  if (linkedSlugs.length === 0) return report;

  const targets = await prisma.blogPost.findMany({
    where: {
      slug: { in: linkedSlugs },
      OR: [
        { status: BlogPostStatus.PUBLISHED },
        ...(postId ? [{ id: postId }] : []),
      ],
    },
    select: { slug: true },
  });
  const validSlugs = new Set(targets.map((target) => target.slug));
  const brokenLinks = report.facts.internalLinks.filter((href) => {
    const slug = blogSlugFromHref(href, env.BLOG_SITE_URL);
    return slug ? !validSlugs.has(slug) : false;
  });
  return appendBrokenInternalLinks(report, [...new Set(brokenLinks)]);
}

function ensureCanEditPost(
  user: Pick<User, "id" | "isAdmin" | "blogRole">,
  post: Pick<BlogPost, "authorId">,
) {
  if (
    !user.isAdmin &&
    user.blogRole !== BlogRole.EDITOR &&
    post.authorId !== user.id
  ) {
    throw new HttpError(403, "Authors can only edit their own posts.");
  }
}

async function updateStatusWithVersion<Include extends Prisma.BlogPostInclude>(
  args: z.infer<typeof versionedPostSchema>,
  status: BlogPostStatus,
  include: Include,
) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.blogPost.updateMany({
      where: { id: args.id, version: args.version },
      data: { status, version: { increment: 1 } },
    });
    if (result.count !== 1) throwVersionConflict();
    return tx.blogPost.findUniqueOrThrow({ where: { id: args.id }, include });
  });
}

function sanitizePostHtml(value: string) {
  return sanitizeHtml(value, {
    allowedTags: [
      "p",
      "br",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "strong",
      "em",
      "u",
      "s",
      "blockquote",
      "ul",
      "ol",
      "li",
      "a",
      "figure",
      "figcaption",
      "img",
      "code",
      "pre",
      "hr",
    ],
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "width", "height"],
      figure: ["class"],
      code: ["class"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer" }),
    },
  });
}

function toSeoInput(
  value: Pick<
    BlogSeoInput,
    | "title"
    | "slug"
    | "excerpt"
    | "canonicalUrl"
    | "contentHtml"
    | "coverImageUrl"
    | "coverImageAlt"
  >,
): BlogSeoInput {
  return {
    title: value.title,
    slug: value.slug,
    excerpt: value.excerpt,
    canonicalUrl: value.canonicalUrl,
    contentHtml: value.contentHtml,
    coverImageUrl: value.coverImageUrl,
    coverImageAlt: value.coverImageAlt,
  };
}

function blogSlugFromHref(href: string, siteUrl: string) {
  try {
    const url = new URL(href, siteUrl);
    const match = url.pathname.match(/^\/blog\/([^/]+)\/?$/);
    return match ? decodeURIComponent(match[1]) : undefined;
  } catch {
    return undefined;
  }
}

function emptyToNull(value: string | null | undefined) {
  return value?.trim() || null;
}

function toJson(value: SeoReport): Prisma.InputJsonValue {
  return value as unknown as Prisma.InputJsonValue;
}

function slugify(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

function throwVersionConflict(): never {
  throw new HttpError(
    409,
    "This post changed in another session. Reload before trying again.",
  );
}

function throwFriendlySlugConflict(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    throw new HttpError(409, "This slug is already used by another post.");
  }
  throw error;
}
