/**
 * Astro Content Collections Configuration
 *
 * Defines the 'blog' collection schema used by the SEO Quality Checker
 * and other blog-related features.
 *
 * Design: Uses Zod for runtime validation of frontmatter. This ensures
 * the SEO checker receives well-structured data and catches issues early.
 */
import { defineCollection, z } from 'astro:content';

const blogCollection = defineCollection({
  type: 'content',
  schema: z.object({
    /** Page title (used in <title> and OG tags) */
    title: z.string(),
    /** Meta description for SERP snippets */
    description: z.string().optional(),
    /** Publication date */
    date: z.date().optional(),
    /** Author name */
    author: z.string().optional(),
    /** Comma-separated tags for categorization */
    tags: z.array(z.string()).optional(),
    /** Override canonical URL (defaults to page URL) */
    canonicalUrl: z.string().url().optional(),
    /** Draft status: draft posts are excluded from production builds */
    draft: z.boolean().optional().default(false),
  }),
});

export const collections = {
  blog: blogCollection,
};
