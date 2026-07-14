import { PostStatus, Prisma } from "@prisma/client";
import { HttpError, prisma } from "wasp/server";
import type {
  CreateAuthor,
  CreatePost,
  CreateTag,
  DeleteAuthor,
  DeletePost,
  DeleteTag,
  GetAdminPost,
  GetAdminPosts,
  GetAuthors,
  GetPublicPost,
  GetPublicPosts,
  GetTags,
  SetPostPublished,
  UpdateAuthor,
  UpdatePost,
  UpdateTag,
} from "wasp/server/operations";
import { z } from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { getAdminAccessError, type AdminAccessContext } from "./accessPolicy";
import {
  adminPostListSchema,
  authorInputSchema,
  idSchema,
  postInputSchema,
  publicPostListSchema,
  slugArgSchema,
  tagInputSchema,
} from "./validation";

const ADMIN_PAGE_SIZE = 10;
const PUBLIC_PAGE_SIZE = 9;
const postInclude = { author: true, tags: true } as const;
type PostWithRelations = Prisma.PostGetPayload<{ include: typeof postInclude }>;
type AdminPostListInput = z.infer<typeof adminPostListSchema>;
type PublicPostListInput = z.infer<typeof publicPostListSchema>;
type PostInput = z.infer<typeof postInputSchema>;
type AuthorInput = z.infer<typeof authorInputSchema>;
type TagInput = z.infer<typeof tagInputSchema>;
type IdInput = z.infer<typeof idSchema>;
type AdminPostListOutput = {
  posts: PostWithRelations[];
  page: number;
  totalPages: number;
  total: number;
};
type PublicPostListOutput = AdminPostListOutput;

export function ensureAdmin(context: AdminAccessContext): void {
  const error = getAdminAccessError(context);
  if (error === 401) throw new HttpError(401, "Authentication required");
  if (error === 403) throw new HttpError(403, "Admin access required");
}

function throwFriendlyDbError(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    throw new HttpError(409, "Slug is already in use");
  }
  throw error;
}

async function ensureRelations(authorId: string, tagIds: string[]) {
  const uniqueTagIds = [...new Set(tagIds)];
  const [author, tagCount] = await Promise.all([
    prisma.author.findUnique({ where: { id: authorId }, select: { id: true } }),
    prisma.tag.count({ where: { id: { in: uniqueTagIds } } }),
  ]);
  if (!author) throw new HttpError(400, "Author does not exist");
  if (tagCount !== uniqueTagIds.length)
    throw new HttpError(400, "One or more tags do not exist");
  return uniqueTagIds;
}

export const getAuthors: GetAuthors<
  void,
  Prisma.AuthorGetPayload<object>[]
> = async (_args, context) => {
  ensureAdmin(context);
  return prisma.author.findMany({ orderBy: { name: "asc" } });
};

export const createAuthor: CreateAuthor<
  AuthorInput,
  Prisma.AuthorGetPayload<object>
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const data = ensureArgsSchemaOrThrowHttpError(authorInputSchema, rawArgs);
  try {
    return await prisma.author.create({
      data: { ...data, avatarUrl: data.avatarUrl, bio: data.bio || null },
    });
  } catch (error) {
    throwFriendlyDbError(error);
  }
};

export const updateAuthor: UpdateAuthor<
  AuthorInput & IdInput,
  Prisma.AuthorGetPayload<object>
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id, ...data } = ensureArgsSchemaOrThrowHttpError(
    authorInputSchema.extend(idSchema.shape),
    rawArgs,
  );
  try {
    return await prisma.author.update({
      where: { id },
      data: { ...data, avatarUrl: data.avatarUrl, bio: data.bio || null },
    });
  } catch (error) {
    throwFriendlyDbError(error);
  }
};

export const deleteAuthor: DeleteAuthor<
  IdInput,
  Prisma.AuthorGetPayload<object>
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  if (await prisma.post.count({ where: { authorId: id } })) {
    throw new HttpError(409, "Author is still assigned to one or more posts");
  }
  return prisma.author.delete({ where: { id } });
};

export const getTags: GetTags<void, Prisma.TagGetPayload<object>[]> = async (
  _args,
  context,
) => {
  ensureAdmin(context);
  return prisma.tag.findMany({ orderBy: { name: "asc" } });
};

export const createTag: CreateTag<
  TagInput,
  Prisma.TagGetPayload<object>
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const data = ensureArgsSchemaOrThrowHttpError(tagInputSchema, rawArgs);
  try {
    return await prisma.tag.create({ data });
  } catch (error) {
    throwFriendlyDbError(error);
  }
};

export const updateTag: UpdateTag<
  TagInput & IdInput,
  Prisma.TagGetPayload<object>
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id, ...data } = ensureArgsSchemaOrThrowHttpError(
    tagInputSchema.extend(idSchema.shape),
    rawArgs,
  );
  try {
    return await prisma.tag.update({ where: { id }, data });
  } catch (error) {
    throwFriendlyDbError(error);
  }
};

export const deleteTag: DeleteTag<
  IdInput,
  Prisma.TagGetPayload<object>
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  return prisma.tag.delete({ where: { id } });
};

export const getAdminPosts: GetAdminPosts<
  AdminPostListInput,
  AdminPostListOutput
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(adminPostListSchema, rawArgs);
  const where: Prisma.PostWhereInput = {
    status: args.status,
    authorId: args.authorId,
    tags: args.tagId ? { some: { id: args.tagId } } : undefined,
    OR: args.search
      ? [
          { title: { contains: args.search, mode: "insensitive" } },
          { slug: { contains: args.search, mode: "insensitive" } },
        ]
      : undefined,
  };
  const [posts, total] = await prisma.$transaction([
    prisma.post.findMany({
      where,
      include: postInclude,
      orderBy: { updatedAt: "desc" },
      skip: (args.page - 1) * ADMIN_PAGE_SIZE,
      take: ADMIN_PAGE_SIZE,
    }),
    prisma.post.count({ where }),
  ]);
  return {
    posts,
    page: args.page,
    totalPages: Math.ceil(total / ADMIN_PAGE_SIZE),
    total,
  };
};

export const getAdminPost: GetAdminPost<IdInput, PostWithRelations> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const post = await prisma.post.findUnique({
    where: { id },
    include: postInclude,
  });
  if (!post) throw new HttpError(404, "Post not found");
  return post;
};

export const createPost: CreatePost<PostInput, PostWithRelations> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);
  const data = ensureArgsSchemaOrThrowHttpError(postInputSchema, rawArgs);
  const tagIds = await ensureRelations(data.authorId, data.tagIds);
  const postData = {
    title: data.title,
    slug: data.slug,
    excerpt: data.excerpt,
    content: data.content,
    coverImageUrl: data.coverImageUrl,
    authorId: data.authorId,
  };
  try {
    return await prisma.post.create({
      data: { ...postData, tags: { connect: tagIds.map((id) => ({ id })) } },
      include: postInclude,
    });
  } catch (error) {
    throwFriendlyDbError(error);
  }
};

export const updatePost: UpdatePost<
  PostInput & IdInput,
  PostWithRelations
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id, ...data } = ensureArgsSchemaOrThrowHttpError(
    postInputSchema.extend(idSchema.shape),
    rawArgs,
  );
  const tagIds = await ensureRelations(data.authorId, data.tagIds);
  const postData = {
    title: data.title,
    slug: data.slug,
    excerpt: data.excerpt,
    content: data.content,
    coverImageUrl: data.coverImageUrl,
    authorId: data.authorId,
  };
  try {
    return await prisma.post.update({
      where: { id },
      data: {
        ...postData,
        tags: { set: tagIds.map((tagId) => ({ id: tagId })) },
      },
      include: postInclude,
    });
  } catch (error) {
    throwFriendlyDbError(error);
  }
};

export const setPostPublished: SetPostPublished<
  IdInput & { published: boolean },
  PostWithRelations
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id, published } = ensureArgsSchemaOrThrowHttpError(
    idSchema.extend({ published: z.boolean() }),
    rawArgs,
  );
  return prisma.post.update({
    where: { id },
    data: {
      status: published ? PostStatus.PUBLISHED : PostStatus.DRAFT,
      publishedAt: published ? new Date() : null,
    },
    include: postInclude,
  });
};

export const deletePost: DeletePost<
  IdInput,
  Prisma.PostGetPayload<object>
> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  return prisma.post.delete({ where: { id } });
};

export const getPublicPosts: GetPublicPosts<
  PublicPostListInput,
  PublicPostListOutput
> = async (rawArgs) => {
  const { page } = ensureArgsSchemaOrThrowHttpError(
    publicPostListSchema,
    rawArgs,
  );
  const where: Prisma.PostWhereInput = {
    status: PostStatus.PUBLISHED,
    publishedAt: { lte: new Date() },
  };
  const [posts, total] = await prisma.$transaction([
    prisma.post.findMany({
      where,
      include: postInclude,
      orderBy: { publishedAt: "desc" },
      skip: (page - 1) * PUBLIC_PAGE_SIZE,
      take: PUBLIC_PAGE_SIZE,
    }),
    prisma.post.count({ where }),
  ]);
  return {
    posts,
    page,
    totalPages: Math.ceil(total / PUBLIC_PAGE_SIZE),
    total,
  };
};

export const getPublicPost: GetPublicPost<
  z.infer<typeof slugArgSchema>,
  PostWithRelations
> = async (rawArgs) => {
  const { slug } = ensureArgsSchemaOrThrowHttpError(slugArgSchema, rawArgs);
  const post = await prisma.post.findFirst({
    where: {
      slug,
      status: PostStatus.PUBLISHED,
      publishedAt: { lte: new Date() },
    },
    include: postInclude,
  });
  if (!post) throw new HttpError(404, "Post not found");
  return post;
};
