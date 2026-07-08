import { type Author, type Post, type Tag } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import {
  type GetAllPosts,
  type GetPostById,
  type GetPostBySlug,
  type GetAllAuthors,
  type GetAuthorById,
  type GetAllTags,
  type GetTagById,
  type CreatePost,
  type UpdatePost,
  type DeletePost,
  type SubmitPost,
  type ApprovePost,
  type RejectPost,
  type CreateAuthor,
  type UpdateAuthor,
  type DeleteAuthor,
  type CreateTag,
  type UpdateTag,
  type DeleteTag,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";

// ─── Helpers ──────────────────────────────────────────────────────

function ensureAuthenticated(context: { user?: { id: string; isAdmin: boolean } | null }): void {
  if (!context.user) {
    throw new HttpError(401, "请先登录后再执行此操作");
  }
}

function ensureAdmin(context: { user?: { id: string; isAdmin: boolean } | null }): void {
  ensureAuthenticated(context);
  if (!context.user!.isAdmin) {
    throw new HttpError(403, "仅管理员可执行此操作");
  }
}

async function ensureCreatorOrAdmin(
  context: { user?: { id: string; isAdmin: boolean } | null },
  postId: string,
  entities: { Post: { findUnique: (args: any) => Promise<any> } },
): Promise<{ id: string; userId: string; status: string }> {
  ensureAuthenticated(context);
  const post = await entities.Post.findUnique({ where: { id: postId } });
  if (!post) {
    throw new HttpError(404, "文章不存在");
  }
  if (post.userId !== context.user!.id && !context.user!.isAdmin) {
    throw new HttpError(403, "您不是此文章的创建人，无权执行此操作");
  }
  return post;
}

function baseSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9一-鿿]+/g, "-")
      .replace(/^-+|-+$/g, "")
      || "untitled"
  );
}

async function generateUniqueSlug(
  input: string,
  excludeId?: string,
): Promise<string> {
  const base = baseSlug(input);
  let slug = base;
  let counter = 1;
  while (true) {
    const existing = await prisma.post.findUnique({ where: { slug } });
    if (!existing || (excludeId && existing.id === excludeId)) {
      return slug;
    }
    slug = `${base}-${counter}`;
    counter++;
  }
}

// Lazy import to avoid circular dependency issues at module load time.
async function syncBlogOnPublish(postId: string): Promise<void> {
  try {
    const { syncPostToBlog, generateSitemap } = await import("./blog-bridge");
    const post = await prisma.post.findUnique({
      where: { id: postId },
      include: { authors: { include: { author: true } }, tags: { include: { tag: true } } },
    });
    if (post && post.status === "published") {
      const authors = post.authors.map((pa: any) => pa.author);
      const tags = post.tags.map((pt: any) => pt.tag);
      await syncPostToBlog(post, authors, tags);
      await generateSitemap();
    }
  } catch (err) {
    console.error("博客同步失败:", err);
  }
}

async function removeFromBlog(slug: string): Promise<void> {
  try {
    const { removePostFromBlog, generateSitemap } = await import("./blog-bridge");
    await removePostFromBlog(slug);
    await generateSitemap();
  } catch (err) {
    console.error("博客文件删除失败:", err);
  }
}

// ─── Zod Schemas ──────────────────────────────────────────────────

const postInputSchema = z.object({
  title: z.string().min(1, "标题不能为空"),
  slug: z.string().min(1, "别名不能为空"),
  subtitle: z.string().optional(),
  content: z.string().default(""),
  hideBannerImage: z.boolean().optional(),
  authorIds: z.array(z.string()).min(1, "至少选择一位作者"),
  tagIds: z.array(z.string()).optional(),
});

const updatePostSchema = z.object({
  id: z.string(),
  title: z.string().min(1).optional(),
  slug: z.string().min(1).optional(),
  subtitle: z.string().optional(),
  content: z.string().optional(),
  hideBannerImage: z.boolean().optional(),
  authorIds: z.array(z.string()).optional(),
  tagIds: z.array(z.string()).optional(),
});

const postByIdSchema = z.object({ id: z.string() });

const postSlugSchema = z.object({ slug: z.string() });

const postsListSchema = z.object({
  status: z.enum(["draft", "submitted", "rejected", "published"]).optional(),
  skipPages: z.number().int().min(0).default(0),
});

const deletePostSchema = z.object({ id: z.string() });

const submitPostSchema = z.object({ id: z.string() });

const approvePostSchema = z.object({ id: z.string() });

const rejectPostSchema = z.object({
  id: z.string(),
  reason: z.string().optional(),
});

const authorInputSchema = z.object({
  name: z.string().min(1, "作者名称不能为空"),
  title: z.string().optional(),
  url: z.string().url("请输入有效的 URL").optional().or(z.literal("")),
  avatarUrl: z.string().optional(),
});

const updateAuthorSchema = z.object({
  id: z.string(),
  name: z.string().min(1).optional(),
  title: z.string().optional(),
  url: z.string().url("请输入有效的 URL").optional().or(z.literal("")).optional(),
  avatarUrl: z.string().optional(),
});

const tagInputSchema = z.object({
  name: z.string().min(1, "标签名称不能为空"),
  slug: z
    .string()
    .min(1, "别名不能为空")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "别名只能包含小写字母、数字和连字符，且不能以连字符开头或结尾"),
});

const updateTagSchema = z.object({
  id: z.string(),
  name: z.string().min(1).optional(),
  slug: z
    .string()
    .min(1)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "别名只能包含小写字母、数字和连字符，且不能以连字符开头或结尾")
    .optional(),
});

// ─── Queries: Posts ───────────────────────────────────────────────

type GetAllPostsInput = z.infer<typeof postsListSchema>;
type GetAllPostsOutput = {
  posts: (Post & { user: { id: string; email: string; username: string }; authors: { author: Author }[]; tags: { tag: Tag }[] })[];
  totalPages: number;
};

export const getAllPosts: GetAllPosts<GetAllPostsInput, GetAllPostsOutput> = async (
  rawArgs,
  context,
) => {
  ensureAuthenticated(context);

  const { status, skipPages } = ensureArgsSchemaOrThrowHttpError(postsListSchema, rawArgs);
  const pageSize = 10;

  const where: Record<string, any> = {};

  // 普通用户只能看自己创建的文章，管理员可以看全部
  if (!context.user!.isAdmin) {
    where.userId = context.user!.id;
  }

  if (status) {
    where.status = status;
  }

  const [posts, totalCount] = await Promise.all([
    context.entities.Post.findMany({
      where,
      skip: skipPages * pageSize,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { id: true, email: true, username: true } },
        authors: { include: { author: true } },
        tags: { include: { tag: true } },
      },
    }),
    context.entities.Post.count({ where }),
  ]);

  return {
    posts,
    totalPages: Math.ceil(totalCount / pageSize),
  };
};

type GetPostByIdInput = z.infer<typeof postByIdSchema>;
type GetPostByIdOutput = Post & {
  user: { id: string; email: string; username: string };
  authors: { author: Author }[];
  tags: { tag: Tag }[];
} | null;

export const getPostById: GetPostById<GetPostByIdInput, GetPostByIdOutput> = async (
  rawArgs,
  context,
) => {
  ensureAuthenticated(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(postByIdSchema, rawArgs);

  const post = await context.entities.Post.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, email: true, username: true } },
      authors: { include: { author: true } },
      tags: { include: { tag: true } },
    },
  });

  if (!post) return null;

  // 普通用户只能看自己的文章
  if (!context.user!.isAdmin && post.userId !== context.user!.id) {
    throw new HttpError(403, "您无权查看此文章");
  }

  return post;
};

type GetPostBySlugInput = z.infer<typeof postSlugSchema>;
type GetPostBySlugOutput = { id: string; slug: string; title: string } | null;

export const getPostBySlug: GetPostBySlug<GetPostBySlugInput, GetPostBySlugOutput> = async (
  rawArgs,
  context,
) => {
  const { slug } = ensureArgsSchemaOrThrowHttpError(postSlugSchema, rawArgs);

  const post = await context.entities.Post.findUnique({
    where: { slug },
    select: { id: true, slug: true, title: true },
  });

  return post;
};

// ─── Queries: Authors ─────────────────────────────────────────────

export const getAllAuthors: GetAllAuthors<void, (Author & { _count: { posts: number } })[]> = async (
  _args,
  context,
) => {
  ensureAuthenticated(context);

  return context.entities.Author.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { posts: true } } },
  });
};

type GetAuthorByIdInput = z.infer<typeof postByIdSchema>;

export const getAuthorById: GetAuthorById<GetAuthorByIdInput, (Author & { _count: { posts: number } }) | null> = async (
  rawArgs,
  context,
) => {
  ensureAuthenticated(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(postByIdSchema, rawArgs);

  return context.entities.Author.findUnique({
    where: { id },
    include: { _count: { select: { posts: true } } },
  });
};

// ─── Queries: Tags ────────────────────────────────────────────────

export const getAllTags: GetAllTags<void, (Tag & { _count: { posts: number } })[]> = async (
  _args,
  context,
) => {
  ensureAuthenticated(context);

  return context.entities.Tag.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { posts: true } } },
  });
};

type GetTagByIdInput = z.infer<typeof postByIdSchema>;

export const getTagById: GetTagById<GetTagByIdInput, (Tag & { _count: { posts: number } }) | null> = async (
  rawArgs,
  context,
) => {
  ensureAuthenticated(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(postByIdSchema, rawArgs);

  return context.entities.Tag.findUnique({
    where: { id },
    include: { _count: { select: { posts: true } } },
  });
};

// ─── Actions: Posts ───────────────────────────────────────────────

type CreatePostInput = z.infer<typeof postInputSchema>;
type CreatePostOutput = Post;

export const createPost: CreatePost<CreatePostInput, CreatePostOutput> = async (
  rawArgs,
  context,
) => {
  ensureAuthenticated(context);

  const { title, slug: inputSlug, subtitle, content, hideBannerImage, authorIds, tagIds } =
    ensureArgsSchemaOrThrowHttpError(postInputSchema, rawArgs);

  // 自动去重 slug
  const slug = await generateUniqueSlug(inputSlug || title);

  const post = await context.entities.Post.create({
    data: {
      title,
      slug,
      subtitle,
      content,
      hideBannerImage: hideBannerImage ?? false,
      status: "draft",
      user: { connect: { id: context.user!.id } },
      authors: {
        create: authorIds.map((authorId: string) => ({
          author: { connect: { id: authorId } },
        })),
      },
      tags: tagIds?.length
        ? {
            create: tagIds.map((tagId: string) => ({
              tag: { connect: { id: tagId } },
            })),
          }
        : undefined,
    },
    include: {
      authors: { include: { author: true } },
      tags: { include: { tag: true } },
    },
  });

  return post;
};

type UpdatePostInput = z.infer<typeof updatePostSchema>;
type UpdatePostOutput = Post;

export const updatePost: UpdatePost<UpdatePostInput, UpdatePostOutput> = async (
  rawArgs,
  context,
) => {
  const { id, title, slug: inputSlug, subtitle, content, hideBannerImage, authorIds, tagIds } =
    ensureArgsSchemaOrThrowHttpError(updatePostSchema, rawArgs);

  const existing = await ensureCreatorOrAdmin(context, id, context.entities);

  // 只有草稿或驳回状态才能编辑
  if (existing.status !== "draft" && existing.status !== "rejected") {
    throw new HttpError(400, "只有草稿或驳回状态的文章才能编辑");
  }

  // 如果修改了 slug，需要去重
  let slug = inputSlug;
  if (inputSlug) {
    slug = await generateUniqueSlug(inputSlug, id);
  }

  const post = await context.entities.Post.update({
    where: { id },
    data: {
      ...(title !== undefined && { title }),
      ...(slug !== undefined && { slug }),
      ...(subtitle !== undefined && { subtitle }),
      ...(content !== undefined && { content }),
      ...(hideBannerImage !== undefined && { hideBannerImage }),
    },
    include: {
      authors: { include: { author: true } },
      tags: { include: { tag: true } },
    },
  });

  // 更新关联
  if (authorIds) {
    await context.entities.PostAuthor.deleteMany({ where: { postId: id } });
    if (authorIds.length > 0) {
      await context.entities.PostAuthor.createMany({
        data: authorIds.map((authorId: string) => ({ postId: id, authorId })),
      });
    }
  }

  if (tagIds) {
    await context.entities.PostTag.deleteMany({ where: { postId: id } });
    if (tagIds.length > 0) {
      await context.entities.PostTag.createMany({
        data: tagIds.map((tagId: string) => ({ postId: id, tagId })),
      });
    }
  }

  return post;
};

type DeletePostInput = z.infer<typeof deletePostSchema>;
type DeletePostOutput = { success: boolean };

export const deletePost: DeletePost<DeletePostInput, DeletePostOutput> = async (
  rawArgs,
  context,
) => {
  const { id } = ensureArgsSchemaOrThrowHttpError(deletePostSchema, rawArgs);

  const post = await ensureCreatorOrAdmin(context, id, context.entities);

  // 删除前先清理博客中的 MD 文件
  await removeFromBlog(post.slug);

  // 先删关联表
  await context.entities.PostAuthor.deleteMany({ where: { postId: id } });
  await context.entities.PostTag.deleteMany({ where: { postId: id } });
  await context.entities.Post.delete({ where: { id } });

  return { success: true };
};

// ─── Actions: Submission / Review ─────────────────────────────────

type SubmitPostInput = z.infer<typeof submitPostSchema>;
type SubmitPostOutput = Post;

export const submitPost: SubmitPost<SubmitPostInput, SubmitPostOutput> = async (
  rawArgs,
  context,
) => {
  const { id } = ensureArgsSchemaOrThrowHttpError(submitPostSchema, rawArgs);

  const post = await ensureCreatorOrAdmin(context, id, context.entities);

  if (post.status !== "draft" && post.status !== "rejected") {
    throw new HttpError(400, "只有草稿或驳回状态的文章才能提交审核");
  }

  return context.entities.Post.update({
    where: { id },
    data: { status: "submitted" },
    include: {
      authors: { include: { author: true } },
      tags: { include: { tag: true } },
    },
  });
};

type ApprovePostInput = z.infer<typeof approvePostSchema>;
type ApprovePostOutput = Post;

export const approvePost: ApprovePost<ApprovePostInput, ApprovePostOutput> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(approvePostSchema, rawArgs);

  const existing = await context.entities.Post.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, "文章不存在");
  }
  if (existing.status !== "submitted") {
    throw new HttpError(400, "只有已提交审核状态的文章才能审核通过");
  }

  const post = await context.entities.Post.update({
    where: { id },
    data: {
      status: "published",
      publishedAt: new Date(),
    },
    include: {
      authors: { include: { author: true } },
      tags: { include: { tag: true } },
    },
  });

  // 触发博客同步
  await syncBlogOnPublish(id);

  return post;
};

type RejectPostInput = z.infer<typeof rejectPostSchema>;
type RejectPostOutput = Post;

export const rejectPost: RejectPost<RejectPostInput, RejectPostOutput> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);

  const { id, reason } = ensureArgsSchemaOrThrowHttpError(rejectPostSchema, rawArgs);

  const existing = await context.entities.Post.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, "文章不存在");
  }
  if (existing.status !== "submitted") {
    throw new HttpError(400, "只有已提交审核状态的文章才能驳回");
  }

  const post = await context.entities.Post.update({
    where: { id },
    data: {
      status: "rejected",
    },
    include: {
      authors: { include: { author: true } },
      tags: { include: { tag: true } },
    },
  });

  // 驳回时清理可能已存在的博客文件
  if (existing.status === "published") {
    await removeFromBlog(existing.slug);
  }

  // 记录驳回原因到控制台（后续可扩展为存到数据库字段）
  if (reason) {
    console.log(`文章 ${id} 被驳回，原因: ${reason}`);
  }

  return post;
};

// ─── Actions: Authors ─────────────────────────────────────────────

type CreateAuthorInput = z.infer<typeof authorInputSchema>;
type CreateAuthorOutput = Author;

export const createAuthor: CreateAuthor<CreateAuthorInput, CreateAuthorOutput> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);

  const { name, title, url, avatarUrl } =
    ensureArgsSchemaOrThrowHttpError(authorInputSchema, rawArgs);

  return context.entities.Author.create({
    data: {
      name,
      title: title || null,
      url: url || null,
      avatarUrl: avatarUrl || null,
    },
  });
};

type UpdateAuthorInput = z.infer<typeof updateAuthorSchema>;
type UpdateAuthorOutput = Author;

export const updateAuthor: UpdateAuthor<UpdateAuthorInput, UpdateAuthorOutput> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);

  const { id, name, title, url, avatarUrl } =
    ensureArgsSchemaOrThrowHttpError(updateAuthorSchema, rawArgs);

  const existing = await context.entities.Author.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, "作者不存在");
  }

  return context.entities.Author.update({
    where: { id },
    data: {
      ...(name !== undefined && { name }),
      ...(title !== undefined && { title: title || null }),
      ...(url !== undefined && { url: url || null }),
      ...(avatarUrl !== undefined && { avatarUrl: avatarUrl || null }),
    },
  });
};

type DeleteAuthorInput = z.infer<typeof deletePostSchema>;
type DeleteAuthorOutput = { success: boolean };

export const deleteAuthor: DeleteAuthor<DeleteAuthorInput, DeleteAuthorOutput> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(deletePostSchema, rawArgs);

  const existing = await context.entities.Author.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, "作者不存在");
  }

  // 先删关联
  await context.entities.PostAuthor.deleteMany({ where: { authorId: id } });
  await context.entities.Author.delete({ where: { id } });

  return { success: true };
};

// ─── Actions: Tags ────────────────────────────────────────────────

type CreateTagInput = z.infer<typeof tagInputSchema>;
type CreateTagOutput = Tag;

export const createTag: CreateTag<CreateTagInput, CreateTagOutput> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);

  const { name, slug } = ensureArgsSchemaOrThrowHttpError(tagInputSchema, rawArgs);

  // 检查 slug 唯一性
  const existing = await context.entities.Tag.findUnique({ where: { slug } });
  if (existing) {
    throw new HttpError(400, `别名 "${slug}" 已被标签 "${existing.name}" 使用`);
  }

  return context.entities.Tag.create({
    data: { name, slug },
  });
};

type UpdateTagInput = z.infer<typeof updateTagSchema>;
type UpdateTagOutput = Tag;

export const updateTag: UpdateTag<UpdateTagInput, UpdateTagOutput> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);

  const { id, name, slug } = ensureArgsSchemaOrThrowHttpError(updateTagSchema, rawArgs);

  const existing = await context.entities.Tag.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, "标签不存在");
  }

  // 如果修改了 slug，检查唯一性
  if (slug && slug !== existing.slug) {
    const slugExists = await context.entities.Tag.findUnique({ where: { slug } });
    if (slugExists) {
      throw new HttpError(400, `别名 "${slug}" 已被使用`);
    }
  }

  return context.entities.Tag.update({
    where: { id },
    data: {
      ...(name !== undefined && { name }),
      ...(slug !== undefined && { slug }),
    },
  });
};

type DeleteTagInput = z.infer<typeof deletePostSchema>;
type DeleteTagOutput = { success: boolean };

export const deleteTag: DeleteTag<DeleteTagInput, DeleteTagOutput> = async (
  rawArgs,
  context,
) => {
  ensureAdmin(context);

  const { id } = ensureArgsSchemaOrThrowHttpError(deletePostSchema, rawArgs);

  const existing = await context.entities.Tag.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, "标签不存在");
  }

  await context.entities.PostTag.deleteMany({ where: { tagId: id } });
  await context.entities.Tag.delete({ where: { id } });

  return { success: true };
};
