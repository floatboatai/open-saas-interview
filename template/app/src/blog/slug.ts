import * as z from "zod";

export const PostStatus = {
  Draft: "draft",
  Published: "published",
} as const;

export type PostStatus = (typeof PostStatus)[keyof typeof PostStatus];

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "post";
}

export const postSlugSchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase letters, numbers, and hyphens only");

export const postStatusSchema = z.enum([PostStatus.Draft, PostStatus.Published]);
