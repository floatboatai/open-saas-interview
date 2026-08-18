/**
 * Reads blog post frontmatter straight from disk.
 *
 * The Astro config and the Node scripts run outside the Astro runtime, so they
 * cannot use `getCollection()`. Parsing the content directory keeps the sitemap,
 * the audit and the index-notification step driven by the exact same source of
 * truth as the rendered pages: the post's frontmatter.
 */

import fm from "front-matter";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BLOG_CONTENT_DIR, BLOG_PATH_PREFIX } from "./constants.mjs";

const CONTENT_EXTENSIONS = new Set([".md", ".mdx"]);

const DOCS_DIR = fileURLToPath(new URL("../content/docs/", import.meta.url));

/** Recursively collect content files below `dir`. */
function collectContentFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return collectContentFiles(fullPath);
    return CONTENT_EXTENSIONS.has(path.extname(entry.name)) ? [fullPath] : [];
  });
}

/**
 * Turn a content file path into the URL path Astro will serve it at.
 * `trailingSlash: "always"` is configured in `astro.config.mjs`.
 */
function toUrlPath(filePath) {
  const relative = path.relative(DOCS_DIR, filePath).split(path.sep).join("/");
  const withoutExtension = relative.replace(/\.mdx?$/, "");
  const slug =
    withoutExtension === "index"
      ? ""
      : withoutExtension.replace(/\/index$/, "");
  return slug === "" ? "/" : `/${slug}/`;
}

/** Coerce a YAML date (or ISO string) into a `Date`, or `undefined` if unusable. */
function toDate(value) {
  if (value === undefined || value === null) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Read every blog post with its SEO-relevant frontmatter.
 *
 * `lastModified` falls back through `updatedDate` -> `date` -> file mtime so the
 * sitemap always carries a `<lastmod>`, even for posts that predate the pipeline.
 */
export function readBlogPosts({ contentDir = DOCS_DIR } = {}) {
  const blogDir = path.join(contentDir, BLOG_CONTENT_DIR);
  return collectContentFiles(blogDir)
    .map((filePath) => {
      const { attributes } = fm(readFileSync(filePath, "utf8"));
      const publishedAt = toDate(attributes.date);
      const updatedAt = toDate(attributes.updatedDate);
      return {
        filePath,
        urlPath: toUrlPath(filePath),
        title: attributes.title,
        description: attributes.description,
        draft: attributes.draft === true,
        noindex: attributes.noindex === true,
        canonicalUrl: attributes.canonicalUrl,
        publishedAt,
        updatedAt,
        lastModified: updatedAt ?? publishedAt ?? statSync(filePath).mtime,
      };
    })
    .sort((a, b) => a.urlPath.localeCompare(b.urlPath));
}

/**
 * Map of URL path -> post, for O(1) lookups while serializing the sitemap.
 */
export function buildPostIndex(posts = readBlogPosts()) {
  return new Map(posts.map((post) => [post.urlPath, post]));
}

/** Posts that should be visible to search engines. */
export function selectIndexablePosts(posts = readBlogPosts()) {
  return posts.filter((post) => !post.draft && !post.noindex);
}

export { BLOG_PATH_PREFIX };
