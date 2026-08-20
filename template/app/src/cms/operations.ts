import type { Author, Post, Tag, User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  CreatePost,
  DeletePost,
  GetAuthors,
  GetPostBySlug,
  GetPosts,
  GetTags,
  UpdatePost,
} from "wasp/server/operations";
import type { Prisma } from "@prisma/client";
import * as z from "zod";
import { triggerBlogRebuild } from "./rebuild";

// ── slug 校验 ────────────────────────────────────────────────
// 只允许小写字母/数字/连字符，且不能以连字符开头/结尾（避免 "a-"/"-b"）。
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 把任意标题转成合法 slug（用于用户没显式填 slug 时自动生成）。 */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-") // 非字母数字 → 连字符
    .replace(/^-+|-+$/g, ""); // 去掉首尾连字符
}

/** 所有写操作的前置检查：必须是已登录的管理员。 */
function assertAdmin(context: { user?: User | null }): void {
  if (!context.user?.isAdmin) {
    throw new HttpError(403, "Only admins can manage blog content");
  }
}

// ── 入参 schema ──────────────────────────────────────────────
const postInputSchema = z.object({
  title: z.string().min(1, "Title is required").max(200),
  // slug 可选：不填则按 title 自动生成；填了必须匹配 SLUG_RE。
  slug: z
    .string()
    .min(1)
    .max(200)
    .regex(SLUG_RE, "slug must match /^[a-z0-9]+(?:-[a-z0-9]+)*$/")
    .optional(),
  excerpt: z.string().max(500).optional(),
  content: z.string().min(1, "Content is required"),
  status: z.enum(["DRAFT", "PUBLISHED"]).optional(),
  authorId: z.string().optional(),
  tagIds: z.array(z.string()).optional(),
});
type PostInput = z.infer<typeof postInputSchema>;

const updatePostInputSchema = postInputSchema
  .partial()
  .extend({ id: z.string().min(1) });

const getPostsArgsSchema = z.object({
  status: z.enum(["DRAFT", "PUBLISHED"]).optional(),
  tagId: z.string().optional(),
  authorId: z.string().optional(),
});

// ── 写操作（admin only） ─────────────────────────────────────

export const createPost: CreatePost<PostInput, Post> = async (
  rawArgs,
  context,
) => {
  assertAdmin(context);
  const data = postInputSchema.parse(rawArgs);

  const slug = data.slug ?? slugify(data.title);
  // slug 唯一性：先查，存在就拒绝（不让前端绕过去）。
  const existing = await prisma.post.findUnique({ where: { slug } });
  if (existing) {
    throw new HttpError(400, `Slug "${slug}" already exists`);
  }

  const post = await prisma.post.create({
    data: {
      title: data.title,
      slug,
      excerpt: data.excerpt ?? "",
      content: data.content,
      status: data.status ?? "DRAFT",
      // 创建时若直接指定 PUBLISHED，补上发布时间。
      publishedAt: data.status === "PUBLISHED" ? new Date() : null,
      authorId: data.authorId,
      tags: data.tagIds?.length
        ? { connect: data.tagIds.map((id) => ({ id })) }
        : undefined,
    },
    include: { tags: true, author: true },
  });

  // 文章进入 PUBLISHED 即通知静态博客重建（异步、不阻塞响应）。
  if (post.status === "PUBLISHED") void triggerBlogRebuild();

  return post;
};

export const updatePost: UpdatePost<
  z.infer<typeof updatePostInputSchema>,
  Post
> = async (rawArgs, context) => {
  assertAdmin(context);
  const { id, ...rest } = updatePostInputSchema.parse(rawArgs);

  // slug 唯一性：只在 slug 真的变化时才查重，且排除自身。
  if (rest.slug) {
    const clash = await prisma.post.findFirst({
      where: { slug: rest.slug, NOT: { id } },
    });
    if (clash) {
      throw new HttpError(400, `Slug "${rest.slug}" already exists`);
    }
  }

  // 只在真正传了字段时才更新它，避免把未填字段清成空。
  const data: Prisma.PostUpdateInput = {};
  if (rest.title !== undefined) data.title = rest.title;
  if (rest.slug !== undefined) data.slug = rest.slug;
  if (rest.excerpt !== undefined) data.excerpt = rest.excerpt;
  if (rest.content !== undefined) data.content = rest.content;
  if (rest.status !== undefined) data.status = rest.status;
  if (rest.authorId !== undefined) data.authorId = rest.authorId;
  if (rest.tagIds !== undefined) {
    // set 会整体替换关联，符合"编辑时重新勾选标签"的语义。
    data.tags = { set: rest.tagIds.map((tagId) => ({ id: tagId })) };
  }
  // 记录旧状态用于判断是否触发重建；状态切到 PUBLISHED 且还没发布时间时补上。
  const current = await prisma.post.findUnique({
    where: { id },
    select: { publishedAt: true, status: true },
  });
  if (rest.status === "PUBLISHED" && current && !current.publishedAt) {
    data.publishedAt = new Date();
  }
  const previousStatus = current?.status;

  const post = await prisma.post.update({
    where: { id },
    data,
    include: { tags: true, author: true },
  });

  // 发布、下线，或对已发布文章做内容/标签修改，都要重建静态博客。
  if (post.status === "PUBLISHED" || previousStatus === "PUBLISHED") {
    void triggerBlogRebuild();
  }

  return post;
};

export const deletePost: DeletePost<{ id: string }, Post> = async (
  rawArgs,
  context,
) => {
  assertAdmin(context);
  const { id } = z.object({ id: z.string().min(1) }).parse(rawArgs);
  const post = await prisma.post.delete({ where: { id } });
  // 删掉已发布文章也要重建，把它从静态博客里移除。
  if (post.status === "PUBLISHED") void triggerBlogRebuild();
  return post;
};

// ── 读操作 ───────────────────────────────────────────────────

export const getPosts: GetPosts<
  z.infer<typeof getPostsArgsSchema>,
  Post[]
> = async (rawArgs, context) => {
  const args = getPostsArgsSchema.parse(rawArgs ?? {});
  const isAdmin = !!context.user?.isAdmin;

  // 权限控制（读取侧）：非管理员只能看到已发布文章；
  // 管理员可指定 status 过滤（含 DRAFT）。
  const where: Prisma.PostWhereInput = {};
  if (args.status) {
    where.status = args.status;
  } else if (!isAdmin) {
    where.status = "PUBLISHED";
  }
  if (args.tagId) where.tags = { some: { id: args.tagId } };
  if (args.authorId) where.authorId = args.authorId;

  return prisma.post.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    include: { tags: true, author: true },
  });
};

export const getPostBySlug: GetPostBySlug<
  { slug: string },
  Post | null
> = async (rawArgs, context) => {
  const { slug } = z.object({ slug: z.string().min(1) }).parse(rawArgs);
  const post = await prisma.post.findUnique({
    where: { slug },
    include: { tags: true, author: true },
  });
  if (!post) return null;
  // 草稿对非管理员不可见。
  if (post.status !== "PUBLISHED" && !context.user?.isAdmin) return null;
  return post;
};

export const getTags: GetTags<void, Tag[]> = async () => {
  return prisma.tag.findMany({ orderBy: { name: "asc" } });
};

export const getAuthors: GetAuthors<void, Author[]> = async () => {
  return prisma.author.findMany({ orderBy: { name: "asc" } });
};
