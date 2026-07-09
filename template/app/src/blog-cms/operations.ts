import { HttpError, prisma } from "wasp/server";
import { type GetPublishedPostBySlugApi } from "wasp/server/api";
import {
  type GetAllPosts,
  type GetPost,
  type GetPostBySlug,
  type GetPublishedPosts,
  type CreatePost,
  type UpdatePost,
  type DeletePost,
  type GetAllTags,
  type CreateTag,
  type DeleteTag,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  isValidSlug,
  generateSlug,
  isAllowedTransition,
  SLUG_MIN_LENGTH,
  SLUG_MAX_LENGTH,
  SLUG_REGEX,
} from "./utils";

// --- Permission Guard ---

function requireAdmin(context: { user?: { isAdmin?: boolean } | null }) {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }
  if (!context.user.isAdmin) {
    throw new HttpError(403, "Admin access required");
  }
}

async function ensureUniqueSlug(
  slug: string,
  excludePostId?: string,
): Promise<string> {
  const existing = await prisma.post.findUnique({ where: { slug } });
  if (!existing || (excludePostId && existing.id === excludePostId)) {
    return slug;
  }
  // Append suffix until unique
  let suffix = 2;
  let candidate = `${slug}-${suffix}`;
  while (await prisma.post.findUnique({ where: { slug: candidate } })) {
    suffix++;
    candidate = `${slug}-${suffix}`;
  }
  return candidate;
}

// --- Post Queries ---

const paginationSchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(10),
});

type GetAllPostsInput = z.infer<typeof paginationSchema> & {
  status?: string;
  tagId?: string;
  search?: string;
};

type GetAllPostsOutput = {
  posts: Array<{
    id: string;
    title: string;
    slug: string;
    status: string;
    excerpt: string | null;
    publishedAt: string | null;
    createdAt: string;
    updatedAt: string;
    author: { id: string; username: string | null; email: string | null };
    tags: Array<{ id: string; name: string; slug: string }>;
  }>;
  total: number;
  page: number;
  totalPages: number;
};

export const getAllPosts: GetAllPosts<GetAllPostsInput, GetAllPostsOutput> = async (
  rawArgs,
  context,
) => {
  requireAdmin(context);

  const args = rawArgs as GetAllPostsInput;
  const page = args.page ?? 1;
  const pageSize = args.pageSize ?? 10;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (args.status) {
    where.status = args.status;
  }
  if (args.tagId) {
    where.tags = { some: { tagId: args.tagId } };
  }
  if (args.search) {
    where.OR = [
      { title: { contains: args.search, mode: "insensitive" } },
      { content: { contains: args.search, mode: "insensitive" } },
    ];
  }

  const [posts, total] = await prisma.$transaction([
    context.entities.Post.findMany({
      skip,
      take: pageSize,
      where,
      include: {
        author: { select: { id: true, username: true, email: true } },
        tags: { include: { tag: { select: { id: true, name: true, slug: true } } } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    context.entities.Post.count({ where }),
  ]);

  const postsWithFlattenedTags = posts.map(({ tags, publishedAt, createdAt, updatedAt, ...rest }) => ({
    ...rest,
    publishedAt: publishedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    tags: tags.map((pt) => pt.tag),
  }));

  return {
    posts: postsWithFlattenedTags,
    total,
    page,
    totalPages: Math.ceil(total / pageSize),
  };
};

// --- getPost ---

const getPostInputSchema = z.object({
  id: z.string().nonempty(),
});

type GetPostInput = z.infer<typeof getPostInputSchema>;

export const getPost: GetPost<GetPostInput, object> = async (rawArgs, context) => {
  requireAdmin(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(getPostInputSchema, rawArgs);

  const post = await context.entities.Post.findUnique({
    where: { id },
    include: {
      author: { select: { id: true, username: true, email: true } },
      tags: { include: { tag: { select: { id: true, name: true, slug: true } } } },
    },
  });

  if (!post) {
    throw new HttpError(404, "Post not found");
  }

  const { tags, publishedAt, createdAt, updatedAt, ...rest } = post;
  return {
    ...rest,
    publishedAt: publishedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    tags: tags.map((pt) => pt.tag),
  };
};

// --- getPostBySlug (public) ---

const getPostBySlugInputSchema = z.object({
  slug: z.string().nonempty(),
});

type GetPostBySlugInput = z.infer<typeof getPostBySlugInputSchema>;

export const getPostBySlug: GetPostBySlug<GetPostBySlugInput, object | null> = async (
  rawArgs,
  context,
) => {
  const { slug } = ensureArgsSchemaOrThrowHttpError(getPostBySlugInputSchema, rawArgs);

  const post = await context.entities.Post.findUnique({
    where: { slug },
    include: {
      author: { select: { id: true, username: true, email: true } },
      tags: { include: { tag: { select: { id: true, name: true, slug: true } } } },
    },
  });

  // Only return published posts for public queries
  if (!post || post.status !== "PUBLISHED") {
    return null;
  }

  const { tags, publishedAt, createdAt, updatedAt, ...rest } = post;
  return {
    ...rest,
    publishedAt: publishedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    tags: tags.map((pt) => pt.tag),
  };
};

// --- getPublishedPosts (public, paginated) ---

type GetPublishedPostsInput = {
  page?: number;
  pageSize?: number;
  tagSlug?: string;
};

export const getPublishedPosts: GetPublishedPosts<GetPublishedPostsInput, object> = async (
  rawArgs,
  context,
) => {
  const args = rawArgs as GetPublishedPostsInput;
  const page = args.page ?? 1;
  const pageSize = args.pageSize ?? 10;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { status: "PUBLISHED" };
  if (args.tagSlug) {
    where.tags = { some: { tag: { slug: args.tagSlug } } };
  }

  const [posts, total] = await prisma.$transaction([
    context.entities.Post.findMany({
      skip,
      take: pageSize,
      where,
      include: {
        author: { select: { id: true, username: true, email: true } },
        tags: { include: { tag: { select: { id: true, name: true, slug: true } } } },
      },
      orderBy: { publishedAt: "desc" },
    }),
    context.entities.Post.count({ where }),
  ]);

  const postsWithFlattenedTags = posts.map(({ tags, publishedAt, createdAt, updatedAt, ...rest }) => ({
    ...rest,
    publishedAt: publishedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    tags: tags.map((pt) => pt.tag),
  }));

  return {
    posts: postsWithFlattenedTags,
    total,
    page,
    totalPages: Math.ceil(total / pageSize),
  };
};

// --- Post Mutations ---

const createPostInputSchema = z.object({
  title: z.string().min(1).max(500),
  slug: z.string().min(SLUG_MIN_LENGTH).max(SLUG_MAX_LENGTH).regex(SLUG_REGEX, "Slug must contain only lowercase letters, numbers, and hyphens (no leading/trailing/consecutive hyphens)").optional(),
  content: z.string().min(1),
  excerpt: z.string().max(500).optional(),
  coverImage: z.string().url().optional().or(z.literal("")),
  tagIds: z.array(z.string()).optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
});

type CreatePostInput = z.infer<typeof createPostInputSchema>;

export const createPost: CreatePost<CreatePostInput, object> = async (rawArgs, context) => {
  requireAdmin(context);

  const args = ensureArgsSchemaOrThrowHttpError(createPostInputSchema, rawArgs);

  // Generate or validate slug
  let slug = args.slug ?? generateSlug(args.title);
  if (!isValidSlug(slug)) {
    throw new HttpError(400, "Invalid slug format. Use lowercase letters, numbers, and hyphens only (3-200 characters).");
  }
  slug = await ensureUniqueSlug(slug);

  // Validate status transition
  if (args.status === "ARCHIVED") {
    throw new HttpError(400, "Cannot create a post with ARCHIVED status. Use DRAFT or PUBLISHED.");
  }

  const post = await context.entities.Post.create({
    data: {
      title: args.title,
      slug,
      content: args.content,
      excerpt: args.excerpt ?? null,
      coverImage: args.coverImage || null,
      status: args.status ?? "DRAFT",
      authorId: context.user!.id,
      publishedAt: args.status === "PUBLISHED" ? new Date() : null,
      tags: args.tagIds?.length
        ? { create: args.tagIds.map((tagId) => ({ tagId })) }
        : undefined,
    },
    include: {
      author: { select: { id: true, username: true, email: true } },
      tags: { include: { tag: { select: { id: true, name: true, slug: true } } } },
    },
  });

  const { tags, publishedAt, createdAt, updatedAt, ...rest } = post;
  return {
    ...rest,
    publishedAt: publishedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    tags: tags.map((pt) => pt.tag),
  };
};

const updatePostInputSchema = z.object({
  id: z.string().nonempty(),
  title: z.string().min(1).max(500).optional(),
  slug: z.string().min(SLUG_MIN_LENGTH).max(SLUG_MAX_LENGTH).regex(SLUG_REGEX).optional(),
  content: z.string().min(1).optional(),
  excerpt: z.string().max(500).optional().nullable(),
  coverImage: z.string().url().optional().nullable().or(z.literal("")),
  tagIds: z.array(z.string()).optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
});

type UpdatePostInput = z.infer<typeof updatePostInputSchema>;

export const updatePost: UpdatePost<UpdatePostInput, object> = async (rawArgs, context) => {
  requireAdmin(context);

  const args = ensureArgsSchemaOrThrowHttpError(updatePostInputSchema, rawArgs);

  // Fetch existing post to validate status transition
  const existing = await context.entities.Post.findUnique({ where: { id: args.id } });
  if (!existing) {
    throw new HttpError(404, "Post not found");
  }

  // Validate slug uniqueness if changing
  let slug = args.slug;
  if (slug && slug !== existing.slug) {
    if (!isValidSlug(slug)) {
      throw new HttpError(400, "Invalid slug format");
    }
    slug = await ensureUniqueSlug(slug, args.id);
  }

  // Validate status transitions
  if (args.status) {
    if (!isAllowedTransition(existing.status, args.status)) {
      throw new HttpError(400, `Invalid status transition: ${existing.status}->${args.status}`);
    }
  }

  // Handle publishedAt
  let publishedAt: Date | null | undefined;
  if (args.status === "PUBLISHED" && existing.status !== "PUBLISHED") {
    publishedAt = new Date();
  } else if (args.status === "DRAFT" && existing.status === "PUBLISHED") {
    publishedAt = null;
  }

  // Update tags if provided
  if (args.tagIds !== undefined) {
    // Remove existing tags and create new ones
    await context.entities.PostTag.deleteMany({ where: { postId: args.id } });
  }

  const post = await context.entities.Post.update({
    where: { id: args.id },
    data: {
      ...(args.title !== undefined && { title: args.title }),
      ...(slug !== undefined && { slug }),
      ...(args.content !== undefined && { content: args.content }),
      ...(args.excerpt !== undefined && { excerpt: args.excerpt }),
      ...(args.coverImage !== undefined && { coverImage: args.coverImage || null }),
      ...(args.status !== undefined && { status: args.status }),
      ...(publishedAt !== undefined && { publishedAt }),
      ...(args.tagIds !== undefined && {
        tags: { create: args.tagIds.map((tagId) => ({ tagId })) },
      }),
    },
    include: {
      author: { select: { id: true, username: true, email: true } },
      tags: { include: { tag: { select: { id: true, name: true, slug: true } } } },
    },
  });

  const { tags, publishedAt: pa, createdAt, updatedAt, ...rest } = post;
  return {
    ...rest,
    publishedAt: pa?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    tags: tags.map((pt) => pt.tag),
  };
};

const deletePostInputSchema = z.object({
  id: z.string().nonempty(),
});

type DeletePostInput = z.infer<typeof deletePostInputSchema>;

export const deletePost: DeletePost<DeletePostInput, { success: boolean }> = async (
  rawArgs,
  context,
) => {
  requireAdmin(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(deletePostInputSchema, rawArgs);

  const existing = await context.entities.Post.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, "Post not found");
  }

  await context.entities.Post.delete({ where: { id } });

  return { success: true };
};

// --- Tag Operations ---

const createTagInputSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z.string().min(SLUG_MIN_LENGTH).max(SLUG_MAX_LENGTH).regex(SLUG_REGEX).optional(),
});

type CreateTagInput = z.infer<typeof createTagInputSchema>;

export const createTag: CreateTag<CreateTagInput, object> = async (rawArgs, context) => {
  requireAdmin(context);

  const args = ensureArgsSchemaOrThrowHttpError(createTagInputSchema, rawArgs);

  let slug = args.slug ?? generateSlug(args.name);
  if (!isValidSlug(slug)) {
    throw new HttpError(400, "Invalid tag slug format");
  }

  // Check uniqueness
  const existingByName = await context.entities.Tag.findUnique({ where: { name: args.name } });
  if (existingByName) {
    throw new HttpError(409, "A tag with this name already exists");
  }

  const existingBySlug = await context.entities.Tag.findUnique({ where: { slug } });
  if (existingBySlug) {
    throw new HttpError(409, "A tag with this slug already exists");
  }

  return context.entities.Tag.create({
    data: { name: args.name, slug },
  });
};

export const getAllTags: GetAllTags<void, Array<{ id: string; name: string; slug: string; _count: { posts: number } }>> = async (
  _args,
  context,
) => {
  requireAdmin(context);

  return context.entities.Tag.findMany({
    include: { _count: { select: { posts: true } } },
    orderBy: { name: "asc" },
  });
};

const deleteTagInputSchema = z.object({
  id: z.string().nonempty(),
});

type DeleteTagInput = z.infer<typeof deleteTagInputSchema>;

export const deleteTag: DeleteTag<DeleteTagInput, { success: boolean }> = async (
  rawArgs,
  context,
) => {
  requireAdmin(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(deleteTagInputSchema, rawArgs);

  const existing = await context.entities.Tag.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, "Tag not found");
  }

  await context.entities.Tag.delete({ where: { id } });

  return { success: true };
};

// --- Public REST API ---

export const getPublishedPostBySlugApi: GetPublishedPostBySlugApi = async (req, res, context) => {
  const { slug } = req.params;
  if (!slug || typeof slug !== "string") {
    return res.status(400).json({ error: "Slug parameter is required" });
  }

  const post = await context.entities.Post.findUnique({
    where: { slug },
    include: {
      author: { select: { id: true, username: true } },
      tags: { include: { tag: { select: { id: true, name: true, slug: true } } } },
    },
  });

  if (!post || post.status !== "PUBLISHED") {
    return res.status(404).json({ error: "Post not found" });
  }

  const { tags, publishedAt, createdAt, updatedAt, ...rest } = post;
  return res.json({
    ...rest,
    publishedAt: publishedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    tags: tags.map((pt) => pt.tag),
  });
};
