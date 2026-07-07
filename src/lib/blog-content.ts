/**
 * Build BlogPostContent from Astro content collection entries.
 *
 * Parses Markdown body (not HTML) for links, images, and word count.
 * Uses Astro's rendered headings for H1/H2 structure.
 */
import type { BlogPostContent } from './seo-checker';

export interface BlogPostInput {
  slug: string;
  origin: string;
  title: string;
  description?: string;
  excerpt?: string;
  canonicalUrl?: string;
  body: string;
  headings: { depth: number; text: string }[];
  isBlogPost?: boolean;
}

function extractMarkdownImages(body: string): { alt: string; src: string }[] {
  const images: { alt: string; src: string }[] = [];
  const regex = /!\[([^\]]*)\]\(([^)]+)\)/g;
  let match;
  while ((match = regex.exec(body)) !== null) {
    images.push({ alt: match[1] ?? '', src: match[2] ?? '' });
  }
  return images;
}

function extractMarkdownLinks(body: string): { internal: string[]; external: string[] } {
  const links: string[] = [];
  const regex = /\[([^\]]*)\]\(([^)]+)\)/g;
  let match;
  while ((match = regex.exec(body)) !== null) {
    links.push(match[2] ?? '');
  }
  const internal = links.filter(
    (l) => l.startsWith('/') || l.startsWith('#') || l.startsWith('./') || l.startsWith('../')
  );
  const external = links.filter((l) => l.startsWith('http://') || l.startsWith('https://'));
  return { internal, external };
}

function extractPlainTextFromMarkdown(body: string): string {
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, ' ')
    .replace(/[*_~>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(text: string): number {
  if (!text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

export function buildBlogPostContent(input: BlogPostInput): BlogPostContent {
  const body = input.body || '';
  const h1List = input.headings.filter((h) => h.depth === 1).map((h) => h.text);
  const h2List = input.headings.filter((h) => h.depth === 2).map((h) => h.text);
  const pageUrl = `${input.origin}/blog/${input.slug}`;
  const { internal, external } = extractMarkdownLinks(body);

  return {
    url: pageUrl,
    title: input.title || '',
    metaDescription: input.description || input.excerpt || '',
    canonicalUrl: input.canonicalUrl || pageUrl,
    // Blog template renders frontmatter title as the page H1 when Markdown has none
    h1List: h1List.length > 0 ? h1List : input.title ? [input.title] : [],
    h2List,
    images: extractMarkdownImages(body),
    internalLinks: internal,
    externalLinks: external,
    wordCount: countWords(extractPlainTextFromMarkdown(body)),
    isBlogPost: input.isBlogPost ?? true,
  };
}
