import { z } from "zod";

export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

export const slugSchema = z
  .string()
  .trim()
  .min(3)
  .max(120)
  .regex(
    slugPattern,
    "Slug must contain only lowercase letters, numbers, and single hyphens",
  );

const optionalHttpUrl = z
  .union([z.literal(""), z.url()])
  .refine(
    (value) =>
      value === "" ||
      value.startsWith("http://") ||
      value.startsWith("https://"),
    "URL must use http or https",
  )
  .transform((value) => value || null);

export const authorInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: slugSchema,
  bio: z.string().trim().max(2000).optional().default(""),
  avatarUrl: optionalHttpUrl.optional().default(""),
});

export const tagInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: slugSchema,
});

export const postInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  slug: slugSchema,
  excerpt: z.string().trim().min(1).max(500),
  content: z.string().trim().min(1),
  coverImageUrl: optionalHttpUrl.optional().default(""),
  authorId: z.string().uuid(),
  tagIds: z.array(z.string().uuid()).max(20).default([]),
});

export const idSchema = z.object({ id: z.string().uuid() });
export const slugArgSchema = z.object({ slug: slugSchema });

export const adminPostListSchema = z.object({
  page: z.number().int().min(1).default(1),
  search: z.string().trim().max(200).optional(),
  status: z.enum(["DRAFT", "PUBLISHED"]).optional(),
  authorId: z.string().uuid().optional(),
  tagId: z.string().uuid().optional(),
});

export const publicPostListSchema = z.object({
  page: z.number().int().min(1).default(1),
});
