import { Prisma, type PrismaClient } from "@prisma/client";
import type { Author, Post, Tag } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  AnalyzePostSeo,
  ChangePostStatus,
  CreateAuthor,
  CreatePost,
  CreateTag,
  DeletePost,
  GetAdminPostById,
  GetAdminPosts,
  GetAllAuthors,
  GetAllTags,
  GetPublishedPostBySlug,
  GetPublishedPosts,
  UpdatePost,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { isValidStatusTransition, PostStatus } from "./postStatus";
import { analyzeSeo, type SeoReport } from "./seoChecker";
import { generateUniquePostSlug, isValidSlug, slugify } from "./slug";

const PAGE_SIZE = 10;

// Shared shape returned to the admin UI (author name + tags are needed for listing/editing).
const postWithRelations = {
  include: { author: true, tags: true },
} satisfies Prisma.PostDefaultArgs;

export type PostWithRelations = Prisma.PostGetPayload<typeof postWithRelations>;

// ─── helpers ─────────────────────────────────────────────────────────────────

/** Throws 401/403 unless the caller is an authenticated admin. */
function ensureAdmin(user: { isAdmin: boolean } | undefined): void {
  if (!user) {
    throw new HttpError(401, "You must be logged in.");
  }
  if (!user.isAdmin) {
    throw new HttpError(403, "Only admins can manage blog content.");
  }
}

/** Maps Prisma's unique-constraint error to a friendly 409 (defense in depth for slugs). */
function rethrowAsConflictIfUniqueViolation(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    const target = (error.meta?.target as string[] | undefined)?.join(", ");
    throw new HttpError(409, `A record with this ${target ?? "value"} already exists.`);
  }
  throw error;
}

// ─── input schemas ───────────────────────────────────────────────────────────

const optionalSlug = z
  .string()
  .trim()
  .refine((s) => s === "" || isValidSlug(s), {
    message: "Slug must be lowercase alphanumeric words separated by hyphens.",
  })
  .optional();

const createPostInputSchema = z.object({
  title: z.string().trim().min(1, "Title is required.").max(200),
  content: z.string().min(1, "Content is required."),
  excerpt: z.string().max(500).optional(),
  coverImageUrl: z.string().url().optional().or(z.literal("")),
  slug: optionalSlug,
  authorId: z.string().min(1, "An author is required."),
  tagIds: z.array(z.string()).optional(),
  metaTitle: z.string().max(200).optional(),
  metaDescription: z.string().max(320).optional(),
  canonicalUrl: z.string().url().optional().or(z.literal("")),
});

const updatePostInputSchema = createPostInputSchema.partial().extend({
  id: z.string().min(1),
});

const changePostStatusInputSchema = z.object({
  id: z.string().min(1),
  status: z.nativeEnum(PostStatus),
});

const getAdminPostsInputSchema = z.object({
  skipPages: z.number().int().min(0).default(0),
  status: z.nativeEnum(PostStatus).optional(),
  searchTerm: z.string().optional(),
});

const getPublishedPostsInputSchema = z.object({
  skipPages: z.number().int().min(0).default(0),
  tagSlug: z.string().optional(),
});

// ─── admin queries ───────────────────────────────────────────────────────────

type AdminPostsOutput = { posts: PostWithRelations[]; totalPages: number };

export const getAdminPosts: GetAdminPosts<
  z.input<typeof getAdminPostsInputSchema>,
  AdminPostsOutput
> = async (rawArgs, context) => {
  ensureAdmin(context.user);
  const { skipPages, status, searchTerm } = ensureArgsSchemaOrThrowHttpError(
    getAdminPostsInputSchema,
    rawArgs,
  );

  const where: Prisma.PostWhereInput = {
    status,
    ...(searchTerm
      ? {
          OR: [
            { title: { contains: searchTerm, mode: "insensitive" } },
            { slug: { contains: searchTerm, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [posts, total] = await prisma.$transaction([
    context.entities.Post.findMany({
      where,
      ...postWithRelations,
      orderBy: { createdAt: "desc" },
      skip: skipPages * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    context.entities.Post.count({ where }),
  ]);

  return { posts, totalPages: Math.ceil(total / PAGE_SIZE) };
};

export const getAdminPostById: GetAdminPostById<
  { id: string },
  PostWithRelations
> = async (rawArgs, context) => {
  ensureAdmin(context.user);
  const { id } = ensureArgsSchemaOrThrowHttpError(
    z.object({ id: z.string().min(1) }),
    rawArgs,
  );
  const post = await context.entities.Post.findUnique({
    where: { id },
    ...postWithRelations,
  });
  if (!post) {
    throw new HttpError(404, "Post not found.");
  }
  return post;
};

export const analyzePostSeo: AnalyzePostSeo<{ postId: string }, SeoReport> =
  async (rawArgs, context) => {
    ensureAdmin(context.user);
    const { postId } = ensureArgsSchemaOrThrowHttpError(
      z.object({ postId: z.string().min(1) }),
      rawArgs,
    );
    const post = await context.entities.Post.findUnique({
      where: { id: postId },
      select: {
        title: true,
        slug: true,
        excerpt: true,
        content: true,
        metaTitle: true,
        metaDescription: true,
        canonicalUrl: true,
      },
    });
    if (!post) {
      throw new HttpError(404, "Post not found.");
    }
    return analyzeSeo(post);
  };

// ─── public queries ──────────────────────────────────────────────────────────

export const getPublishedPosts: GetPublishedPosts<
  z.input<typeof getPublishedPostsInputSchema>,
  { posts: PostWithRelations[]; totalPages: number }
> = async (rawArgs, context) => {
  const { skipPages, tagSlug } = ensureArgsSchemaOrThrowHttpError(
    getPublishedPostsInputSchema,
    rawArgs,
  );

  const where: Prisma.PostWhereInput = {
    status: PostStatus.PUBLISHED,
    ...(tagSlug ? { tags: { some: { slug: tagSlug } } } : {}),
  };

  const [posts, total] = await prisma.$transaction([
    context.entities.Post.findMany({
      where,
      ...postWithRelations,
      orderBy: { publishedAt: "desc" },
      skip: skipPages * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    context.entities.Post.count({ where }),
  ]);

  return { posts, totalPages: Math.ceil(total / PAGE_SIZE) };
};

export const getPublishedPostBySlug: GetPublishedPostBySlug<
  { slug: string },
  PostWithRelations
> = async (rawArgs, context) => {
  const { slug } = ensureArgsSchemaOrThrowHttpError(
    z.object({ slug: z.string().min(1) }),
    rawArgs,
  );
  const post = await context.entities.Post.findFirst({
    where: { slug, status: PostStatus.PUBLISHED },
    ...postWithRelations,
  });
  if (!post) {
    throw new HttpError(404, "Post not found.");
  }
  return post;
};

export const getAllTags: GetAllTags<void, Tag[]> = async (_args, context) => {
  return context.entities.Tag.findMany({ orderBy: { name: "asc" } });
};

export const getAllAuthors: GetAllAuthors<void, Author[]> = async (
  _args,
  context,
) => {
  ensureAdmin(context.user);
  return context.entities.Author.findMany({ orderBy: { name: "asc" } });
};

// ─── admin mutations ─────────────────────────────────────────────────────────

export const createPost: CreatePost<
  z.input<typeof createPostInputSchema>,
  PostWithRelations
> = async (rawArgs, context) => {
  ensureAdmin(context.user);
  const args = ensureArgsSchemaOrThrowHttpError(createPostInputSchema, rawArgs);

  // Author must exist (nicer than letting the FK blow up).
  const author = await context.entities.Author.findUnique({
    where: { id: args.authorId },
    select: { id: true },
  });
  if (!author) {
    throw new HttpError(400, "The selected author does not exist.");
  }

  const desiredSlug = args.slug ? args.slug : slugify(args.title);
  const slug = await generateUniquePostSlug(desiredSlug, context.entities.Post);

  try {
    return await context.entities.Post.create({
      data: {
        title: args.title,
        slug,
        content: args.content,
        excerpt: args.excerpt || null,
        coverImageUrl: args.coverImageUrl || null,
        metaTitle: args.metaTitle || null,
        metaDescription: args.metaDescription || null,
        canonicalUrl: args.canonicalUrl || null,
        author: { connect: { id: args.authorId } },
        ...(args.tagIds?.length
          ? { tags: { connect: args.tagIds.map((id) => ({ id })) } }
          : {}),
      },
      ...postWithRelations,
    });
  } catch (error) {
    rethrowAsConflictIfUniqueViolation(error);
  }
};

export const updatePost: UpdatePost<
  z.input<typeof updatePostInputSchema>,
  PostWithRelations
> = async (rawArgs, context) => {
  ensureAdmin(context.user);
  const args = ensureArgsSchemaOrThrowHttpError(updatePostInputSchema, rawArgs);

  const existing = await context.entities.Post.findUnique({
    where: { id: args.id },
    select: { id: true, title: true, slug: true },
  });
  if (!existing) {
    throw new HttpError(404, "Post not found.");
  }

  // Only recompute the slug when the caller explicitly changes slug or title,
  // so an existing published URL doesn't silently move.
  let slug = existing.slug;
  const wantsNewSlug = args.slug !== undefined && args.slug !== "";
  const titleChanged = args.title !== undefined && args.title !== existing.title;
  if (wantsNewSlug || titleChanged) {
    const desiredSlug = wantsNewSlug ? args.slug! : slugify(args.title!);
    slug = await generateUniquePostSlug(
      desiredSlug,
      context.entities.Post,
      existing.id,
    );
  }

  const data: Prisma.PostUpdateInput = {
    slug,
    ...(args.title !== undefined ? { title: args.title } : {}),
    ...(args.content !== undefined ? { content: args.content } : {}),
    ...(args.excerpt !== undefined ? { excerpt: args.excerpt || null } : {}),
    ...(args.coverImageUrl !== undefined
      ? { coverImageUrl: args.coverImageUrl || null }
      : {}),
    ...(args.metaTitle !== undefined ? { metaTitle: args.metaTitle || null } : {}),
    ...(args.metaDescription !== undefined
      ? { metaDescription: args.metaDescription || null }
      : {}),
    ...(args.canonicalUrl !== undefined
      ? { canonicalUrl: args.canonicalUrl || null }
      : {}),
    ...(args.authorId !== undefined
      ? { author: { connect: { id: args.authorId } } }
      : {}),
    // `set` replaces the whole tag list, which matches the editor's UX.
    ...(args.tagIds !== undefined
      ? { tags: { set: args.tagIds.map((id) => ({ id })) } }
      : {}),
  };

  try {
    return await context.entities.Post.update({
      where: { id: args.id },
      data,
      ...postWithRelations,
    });
  } catch (error) {
    rethrowAsConflictIfUniqueViolation(error);
  }
};

export const changePostStatus: ChangePostStatus<
  z.input<typeof changePostStatusInputSchema>,
  PostWithRelations
> = async (rawArgs, context) => {
  ensureAdmin(context.user);
  const { id, status } = ensureArgsSchemaOrThrowHttpError(
    changePostStatusInputSchema,
    rawArgs,
  );

  const existing = await context.entities.Post.findUnique({
    where: { id },
    select: { id: true, status: true, publishedAt: true },
  });
  if (!existing) {
    throw new HttpError(404, "Post not found.");
  }

  if (!isValidStatusTransition(existing.status, status)) {
    throw new HttpError(
      400,
      `Cannot change status from ${existing.status} to ${status}.`,
    );
  }

  // Stamp publishedAt the first time a post goes live; keep it stable afterwards.
  const publishedAt =
    status === PostStatus.PUBLISHED && existing.publishedAt === null
      ? new Date()
      : existing.publishedAt;

  return context.entities.Post.update({
    where: { id },
    data: { status, publishedAt },
    ...postWithRelations,
  });
};

export const deletePost: DeletePost<{ id: string }, Post> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context.user);
  const { id } = ensureArgsSchemaOrThrowHttpError(
    z.object({ id: z.string().min(1) }),
    rawArgs,
  );
  try {
    return await context.entities.Post.delete({ where: { id } });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      throw new HttpError(404, "Post not found.");
    }
    throw error;
  }
};

const createAuthorInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  bio: z.string().max(1000).optional(),
  avatarUrl: z.string().url().optional().or(z.literal("")),
  linkToCurrentUser: z.boolean().optional(),
});

export const createAuthor: CreateAuthor<
  z.input<typeof createAuthorInputSchema>,
  Author
> = async (rawArgs, context) => {
  ensureAdmin(context.user);
  const args = ensureArgsSchemaOrThrowHttpError(createAuthorInputSchema, rawArgs);

  const slug = await generateUniqueAuthorSlug(
    slugify(args.name),
    context.entities.Author,
  );

  try {
    return await context.entities.Author.create({
      data: {
        name: args.name,
        slug,
        bio: args.bio || null,
        avatarUrl: args.avatarUrl || null,
        ...(args.linkToCurrentUser
          ? { user: { connect: { id: context.user!.id } } }
          : {}),
      },
    });
  } catch (error) {
    rethrowAsConflictIfUniqueViolation(error);
  }
};

const createTagInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
});

export const createTag: CreateTag<
  z.input<typeof createTagInputSchema>,
  Tag
> = async (rawArgs, context) => {
  ensureAdmin(context.user);
  const { name } = ensureArgsSchemaOrThrowHttpError(createTagInputSchema, rawArgs);
  const slug = slugify(name);
  try {
    return await context.entities.Tag.create({ data: { name, slug } });
  } catch (error) {
    rethrowAsConflictIfUniqueViolation(error);
  }
};

// Author slugs need the same collision handling as posts; kept local to avoid
// over-generalizing the post helper.
async function generateUniqueAuthorSlug(
  desiredSlug: string,
  authorDelegate: PrismaClient["author"],
): Promise<string> {
  const base = desiredSlug || "author";
  let candidate = base;
  let suffix = 2;
  while (true) {
    const existing = await authorDelegate.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
}
