import { type Author, type Post, type Tag } from "wasp/entities";
import { HttpError } from "wasp/server";
import {
  type CreateAuthor,
  type CreatePost,
  type CreateTag,
  type DeleteAuthor,
  type DeletePost,
  type DeleteTag,
  type GetAuthor,
  type GetAuthors,
  type GetPost,
  type GetPosts,
  type GetTag,
  type GetTags,
  type UpdateAuthor,
  type UpdatePost,
  type UpdateTag,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { PostStatus, postSlugSchema, postStatusSchema, slugify } from "./slug";

type AuthContext = {
  user?: { id: string; isAdmin: boolean } | null;
};

function ensureAdmin(context: AuthContext): void {
  if (!context.user) {
    throw new HttpError(401, "Only authenticated users are allowed to perform this operation");
  }
  if (!context.user.isAdmin) {
    throw new HttpError(403, "Only admins are allowed to perform this operation");
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

const authorNameSchema = z.string().trim().min(1);
const tagNameSchema = z.string().trim().min(1);
const idInputSchema = z.object({ id: z.string().min(1) });
type IdInput = z.infer<typeof idInputSchema>;

const createAuthorInputSchema = z.object({
  name: authorNameSchema,
  bio: z.string().optional(),
});
type CreateAuthorInput = z.infer<typeof createAuthorInputSchema>;

export const createAuthor: CreateAuthor<CreateAuthorInput, Author> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { name, bio } = ensureArgsSchemaOrThrowHttpError(createAuthorInputSchema, rawArgs);
  try {
    return await context.entities.Author.create({ data: { name, bio: bio || null } });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(400, "Author name already exists");
    }
    throw error;
  }
};

const updateAuthorInputSchema = z.object({
  id: z.string().min(1),
  name: authorNameSchema,
  bio: z.string().optional(),
});
type UpdateAuthorInput = z.infer<typeof updateAuthorInputSchema>;

export const updateAuthor: UpdateAuthor<UpdateAuthorInput, Author> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id, name, bio } = ensureArgsSchemaOrThrowHttpError(updateAuthorInputSchema, rawArgs);
  try {
    return await context.entities.Author.update({ where: { id }, data: { name, bio: bio || null } });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(400, "Author name already exists");
    }
    throw error;
  }
};

export const deleteAuthor: DeleteAuthor<IdInput, Author> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idInputSchema, rawArgs);
  const postCount = await context.entities.Post.count({ where: { authorId: id } });
  if (postCount > 0) {
    throw new HttpError(400, "Cannot delete author with existing posts");
  }
  return context.entities.Author.delete({ where: { id } });
};

export const getAuthors: GetAuthors<void, Author[]> = async (_args, context) => {
  ensureAdmin(context);
  return context.entities.Author.findMany({ orderBy: { name: "asc" } });
};

export const getAuthor: GetAuthor<IdInput, Author> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idInputSchema, rawArgs);
  const author = await context.entities.Author.findUnique({ where: { id } });
  if (!author) {
    throw new HttpError(404, "Author not found");
  }
  return author;
};

const createTagInputSchema = z.object({ name: tagNameSchema });
type CreateTagInput = z.infer<typeof createTagInputSchema>;

export const createTag: CreateTag<CreateTagInput, Tag> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { name } = ensureArgsSchemaOrThrowHttpError(createTagInputSchema, rawArgs);
  try {
    return await context.entities.Tag.create({ data: { name } });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(400, "Tag name already exists");
    }
    throw error;
  }
};

const updateTagInputSchema = z.object({
  id: z.string().min(1),
  name: tagNameSchema,
});
type UpdateTagInput = z.infer<typeof updateTagInputSchema>;

export const updateTag: UpdateTag<UpdateTagInput, Tag> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id, name } = ensureArgsSchemaOrThrowHttpError(updateTagInputSchema, rawArgs);
  try {
    return await context.entities.Tag.update({ where: { id }, data: { name } });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(400, "Tag name already exists");
    }
    throw error;
  }
};

export const deleteTag: DeleteTag<IdInput, Tag> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idInputSchema, rawArgs);
  return context.entities.Tag.delete({ where: { id } });
};

export const getTags: GetTags<void, Tag[]> = async (_args, context) => {
  ensureAdmin(context);
  return context.entities.Tag.findMany({ orderBy: { name: "asc" } });
};

export const getTag: GetTag<IdInput, Tag> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idInputSchema, rawArgs);
  const tag = await context.entities.Tag.findUnique({ where: { id } });
  if (!tag) {
    throw new HttpError(404, "Tag not found");
  }
  return tag;
};

type PostWithRelations = Post & {
  author: Author;
  tags: Tag[];
};

const createPostInputSchema = z.object({
  title: z.string().trim().min(1),
  content: z.string().min(1),
  status: postStatusSchema,
  authorId: z.string().min(1),
  tagIds: z.array(z.string().min(1)).default([]),
});
type CreatePostInput = z.infer<typeof createPostInputSchema>;

async function buildUniqueSlug(
  baseTitle: string,
  isTaken: (slug: string) => Promise<boolean>,
): Promise<string> {
  const baseSlug = postSlugSchema.parse(slugify(baseTitle));
  if (!(await isTaken(baseSlug))) {
    return baseSlug;
  }
  for (let suffix = 2; suffix < 1000; suffix++) {
    const candidate = `${baseSlug}-${suffix}`;
    if (!(await isTaken(candidate))) {
      return candidate;
    }
  }
  throw new HttpError(400, "Unable to generate a unique slug");
}

export const createPost: CreatePost<CreatePostInput, PostWithRelations> = async (rawArgs, context) => {
  ensureAdmin(context);
  const data = ensureArgsSchemaOrThrowHttpError(createPostInputSchema, rawArgs);

  const author = await context.entities.Author.findUnique({ where: { id: data.authorId } });
  if (!author) {
    throw new HttpError(400, "Author not found");
  }

  const slug = await buildUniqueSlug(data.title, async (candidate) => {
    const existing = await context.entities.Post.findUnique({ where: { slug: candidate } });
    return Boolean(existing);
  });

  try {
    return await context.entities.Post.create({
      data: {
        title: data.title,
        slug,
        content: data.content,
        status: data.status,
        publishedAt: data.status === PostStatus.Published ? new Date() : null,
        author: { connect: { id: data.authorId } },
        tags: { connect: data.tagIds.map((tagId) => ({ id: tagId })) },
      },
      include: { author: true, tags: true },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(400, "Slug already exists");
    }
    throw error;
  }
};

const updatePostInputSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1),
  content: z.string().min(1),
  status: postStatusSchema,
  authorId: z.string().min(1),
  tagIds: z.array(z.string().min(1)).default([]),
});
type UpdatePostInput = z.infer<typeof updatePostInputSchema>;

export const updatePost: UpdatePost<UpdatePostInput, PostWithRelations> = async (rawArgs, context) => {
  ensureAdmin(context);
  const data = ensureArgsSchemaOrThrowHttpError(updatePostInputSchema, rawArgs);

  const existing = await context.entities.Post.findUnique({ where: { id: data.id } });
  if (!existing) {
    throw new HttpError(404, "Post not found");
  }

  const author = await context.entities.Author.findUnique({ where: { id: data.authorId } });
  if (!author) {
    throw new HttpError(400, "Author not found");
  }

  const publishedAt =
    data.status === PostStatus.Published && !existing.publishedAt
      ? new Date()
      : existing.publishedAt;

  return context.entities.Post.update({
    where: { id: data.id },
    data: {
      title: data.title,
      content: data.content,
      status: data.status,
      publishedAt,
      author: { connect: { id: data.authorId } },
      tags: { set: data.tagIds.map((tagId) => ({ id: tagId })) },
    },
    include: { author: true, tags: true },
  });
};

export const deletePost: DeletePost<IdInput, Post> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idInputSchema, rawArgs);
  return context.entities.Post.delete({ where: { id } });
};

export const getPosts: GetPosts<void, PostWithRelations[]> = async (_args, context) => {
  ensureAdmin(context);
  return context.entities.Post.findMany({
    include: { author: true, tags: true },
    orderBy: { updatedAt: "desc" },
  });
};

export const getPost: GetPost<IdInput, PostWithRelations> = async (rawArgs, context) => {
  ensureAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idInputSchema, rawArgs);
  const post = await context.entities.Post.findUnique({
    where: { id },
    include: { author: true, tags: true },
  });
  if (!post) {
    throw new HttpError(404, "Post not found");
  }
  return post;
};
