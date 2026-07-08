import * as fs from "fs";
import * as path from "path";

// ─── Config ───────────────────────────────────────────────────────

function getBlogModulePath(): string {
  return process.env.BLOG_MODULE_PATH || path.resolve(__dirname, "..", "..", "blog");
}

function getSiteUrl(): string {
  return process.env.SITE_URL || "https://your-site.com";
}

// ─── Helpers ──────────────────────────────────────────────────────

function escapeYamlValue(value: string): string {
  // Escape double quotes and backslashes; if the value contains
  // special chars (colon, hash, etc.) wrap it in double quotes.
  if (/[":#{}[\],&*!|>'%@`]/.test(value) || value.includes("\n")) {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return value;
}

function buildFrontmatter(post: {
  title: string;
  publishedAt: Date | null;
  createdAt: Date;
  subtitle: string | null;
  hideBannerImage: boolean;
}, authors: { name: string; title?: string | null; url?: string | null }[], tags: { name: string }[]): string {
  const lines: string[] = ["---"];

  lines.push(`title: ${escapeYamlValue(post.title)}`);

  const date = post.publishedAt || post.createdAt;
  const dateStr = date.toISOString().split("T")[0]; // YYYY-MM-DD
  lines.push(`date: ${dateStr}`);

  if (tags.length > 0) {
    const tagNames = tags.map((t) => t.name);
    lines.push(`tags: [${tagNames.join(", ")}]`);
  }

  if (authors.length > 0) {
    lines.push("authors:");
    for (const author of authors) {
      lines.push(`  - name: ${escapeYamlValue(author.name)}`);
      if (author.title) {
        lines.push(`    title: ${escapeYamlValue(author.title)}`);
      }
      if (author.url) {
        lines.push(`    url: ${author.url}`);
      }
    }
  }

  if (post.subtitle) {
    lines.push(`subtitle: ${escapeYamlValue(post.subtitle)}`);
  }

  if (post.hideBannerImage) {
    lines.push(`hideBannerImage: true`);
  }

  // Add canonical URL based on site config
  const siteUrl = getSiteUrl();
  lines.push(`canonicalURL: ${siteUrl}/blog/${post.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}/`);

  lines.push("---");
  lines.push("");

  return lines.join("\n");
}

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

// ─── Public API ───────────────────────────────────────────────────

export async function syncPostToBlog(
  post: {
    id: string;
    slug: string;
    title: string;
    subtitle: string | null;
    content: string;
    publishedAt: Date | null;
    createdAt: Date;
    hideBannerImage: boolean;
  },
  authors: { name: string; title?: string | null; url?: string | null }[],
  tags: { name: string }[],
): Promise<void> {
  const blogPath = getBlogModulePath();
  const contentDir = path.join(blogPath, "src", "content", "docs", "blog");
  ensureDir(contentDir);

  const frontmatter = buildFrontmatter(post, authors, tags);
  const fileContent = frontmatter + post.content;

  const filePath = path.join(contentDir, `${post.slug}.md`);
  fs.writeFileSync(filePath, fileContent, "utf-8");

  console.log(`[CMS] 博客文章已同步: ${filePath}`);
}

export async function removePostFromBlog(slug: string): Promise<void> {
  const blogPath = getBlogModulePath();
  const contentDir = path.join(blogPath, "src", "content", "docs", "blog");
  const filePath = path.join(contentDir, `${slug}.md`);

  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    console.log(`[CMS] 博客文章已删除: ${filePath}`);
  }
}

export async function generateSitemap(): Promise<void> {
  const blogPath = getBlogModulePath();
  const contentDir = path.join(blogPath, "src", "content", "docs", "blog");
  const publicDir = path.join(blogPath, "public");
  ensureDir(publicDir);

  const siteUrl = getSiteUrl();
  const urls: string[] = [];

  // Add the blog index page
  urls.push(`  <url>
    <loc>${siteUrl}/blog/</loc>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>`);

  // Scan for existing .md files in the blog content directory
  if (fs.existsSync(contentDir)) {
    const files = fs.readdirSync(contentDir).filter((f) => f.endsWith(".md"));

    for (const file of files) {
      const slug = file.replace(/\.md$/, "");
      const filePath = path.join(contentDir, file);
      const stat = fs.statSync(filePath);
      const lastmod = stat.mtime.toISOString().split("T")[0];

      urls.push(`  <url>
    <loc>${siteUrl}/blog/${slug}/</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`);
    }
  }

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${urls.join("\n")}
</urlset>
`;

  const sitemapPath = path.join(publicDir, "sitemap.xml");
  fs.writeFileSync(sitemapPath, sitemap, "utf-8");

  console.log(`[CMS] Sitemap 已更新: ${sitemapPath}`);
}

export async function syncAuthors(
  authors: { name: string; title?: string | null; url?: string | null; avatarUrl?: string | null }[],
): Promise<void> {
  const blogPath = getBlogModulePath();
  const contentDir = path.join(blogPath, "src", "content");
  ensureDir(contentDir);

  const authorsObj: Record<string, { name: string; title?: string; picture?: string; url?: string }> = {};

  for (const author of authors) {
    const key = author.name.toLowerCase().replace(/\s+/g, "_");
    authorsObj[key] = {
      name: author.name,
      ...(author.title && { title: author.title }),
      ...(author.url && { url: author.url }),
      ...(author.avatarUrl && { picture: author.avatarUrl }),
    };
  }

  const filePath = path.join(contentDir, "authors.json");
  fs.writeFileSync(filePath, JSON.stringify(authorsObj, null, 2), "utf-8");

  console.log(`[CMS] 作者数据已同步: ${filePath}`);
}
