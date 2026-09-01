import { parseFragment } from "parse5";

export type SeoField =
  | "title"
  | "excerpt"
  | "headings"
  | "canonical"
  | "imageAlt"
  | "internalLinks";

export type SeoFinding = {
  rule: string;
  field: SeoField;
  severity: "error" | "warning";
  message: string;
  suggestion: string;
};

export type SeoReport = {
  score: number;
  publishable: boolean;
  findings: SeoFinding[];
  facts: {
    titleLength: number;
    excerptLength: number;
    h1Count: number;
    h2Count: number;
    imageCount: number;
    imagesMissingAlt: number;
    internalLinks: string[];
  };
};

export type BlogSeoInput = {
  title: string;
  slug: string;
  excerpt: string;
  canonicalUrl: string;
  contentHtml: string;
  coverImageUrl?: string | null;
  coverImageAlt?: string | null;
  siteUrl?: string;
};

type HtmlNode = {
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: HtmlNode[];
  content?: HtmlNode;
};

const DEFAULT_SITE_URL = "https://example.com";

export function canonicalForSlug(slug: string, siteUrl = DEFAULT_SITE_URL) {
  return new URL(`/blog/${slug}/`, ensureTrailingSlash(siteUrl)).toString();
}

export function auditBlogPost(input: BlogSeoInput): SeoReport {
  const findings: SeoFinding[] = [];
  const siteUrl = input.siteUrl || DEFAULT_SITE_URL;
  const title = input.title.trim();
  const excerpt = input.excerpt.trim();
  const root = parseFragment(input.contentHtml) as unknown as HtmlNode;
  const h1s = findElements(root, "h1");
  const h2s = findElements(root, "h2");
  const images = findElements(root, "img");
  const links = findElements(root, "a")
    .map((node) => attribute(node, "href"))
    .filter((href): href is string => Boolean(href));
  const internalLinks = links.filter((href) => isInternalLink(href, siteUrl));
  const imagesMissingAlt = images.filter(
    (image) => !attribute(image, "alt")?.trim(),
  ).length;

  if (!title) {
    findings.push(
      issue(
        "title.missing",
        "title",
        "error",
        "文章标题不能为空。",
        "填写一个能准确描述搜索意图的标题。",
      ),
    );
  } else if (title.length < 30 || title.length > 60) {
    findings.push(
      issue(
        "title.length",
        "title",
        "warning",
        `标题当前为 ${title.length} 个字符，建议控制在 30–60 个字符。`,
        title.length < 30
          ? "补充读者收益或具体场景。"
          : "删去重复修饰词，把核心关键词放在前面。",
      ),
    );
  }

  if (!excerpt) {
    findings.push(
      issue(
        "excerpt.missing",
        "excerpt",
        "error",
        "摘要不能为空。",
        "用一到两句话说明文章解决的问题和读者能获得什么。",
      ),
    );
  } else if (excerpt.length < 120 || excerpt.length > 160) {
    findings.push(
      issue(
        "excerpt.length",
        "excerpt",
        "warning",
        `摘要当前为 ${excerpt.length} 个字符，建议控制在 120–160 个字符。`,
        excerpt.length < 120
          ? "增加具体收益、适用对象或关键结论。"
          : "精简为搜索结果中可完整展示的一到两句话。",
      ),
    );
  }

  // The public blog template renders the post title as the document's only H1.
  if (h1s.length > 0) {
    findings.push(
      issue(
        "headings.duplicate-h1",
        "headings",
        "error",
        `正文中发现 ${h1s.length} 个 H1；页面标题已经自动生成 H1。`,
        "把正文中的 H1 改为 H2 或 H3，确保页面只有一个主标题。",
      ),
    );
  }
  if (h2s.length === 0) {
    findings.push(
      issue(
        "headings.missing-h2",
        "headings",
        "error",
        "正文缺少 H2，文章结构无法被快速扫描。",
        "至少添加一个 H2，将正文拆成清晰的主题章节。",
      ),
    );
  }

  validateCanonical(input, siteUrl, findings);

  if (imagesMissingAlt > 0) {
    findings.push(
      issue(
        "images.missing-alt",
        "imageAlt",
        "error",
        `${imagesMissingAlt} 张正文图片缺少替代文本。`,
        "在 CKEditor 中选中图片，为每张有信息价值的图片填写具体 alt。",
      ),
    );
  }
  if (input.coverImageUrl && !input.coverImageAlt?.trim()) {
    findings.push(
      issue(
        "images.cover-alt",
        "imageAlt",
        "error",
        "封面图片缺少替代文本。",
        "填写能说明封面信息的 alt；纯装饰图片可移除封面。",
      ),
    );
  }

  if (internalLinks.length === 0) {
    findings.push(
      issue(
        "links.no-internal-link",
        "internalLinks",
        "warning",
        "正文中没有内部链接。",
        "添加至少一个指向相关指南或已发布文章的内部链接。",
      ),
    );
  }

  const score = Math.max(
    0,
    100 -
      findings.reduce(
        (total, finding) => total + (finding.severity === "error" ? 15 : 5),
        0,
      ),
  );

  return {
    score,
    publishable: findings.every((finding) => finding.severity !== "error"),
    findings,
    facts: {
      titleLength: title.length,
      excerptLength: excerpt.length,
      h1Count: 1 + h1s.length,
      h2Count: h2s.length,
      imageCount: images.length + (input.coverImageUrl ? 1 : 0),
      imagesMissingAlt:
        imagesMissingAlt +
        (input.coverImageUrl && !input.coverImageAlt?.trim() ? 1 : 0),
      internalLinks,
    },
  };
}

export function appendBrokenInternalLinks(
  report: SeoReport,
  brokenLinks: string[],
): SeoReport {
  if (brokenLinks.length === 0) return report;
  const findings = [
    ...report.findings,
    issue(
      "links.broken-internal",
      "internalLinks",
      "error",
      `发现 ${brokenLinks.length} 个无法解析的内部链接：${brokenLinks.join(", ")}。`,
      "修正路径，或先发布目标文章再发布当前文章。",
    ),
  ];
  return {
    ...report,
    score: Math.max(0, report.score - 15),
    publishable: false,
    findings,
  };
}

function validateCanonical(
  input: BlogSeoInput,
  siteUrl: string,
  findings: SeoFinding[],
) {
  if (!input.canonicalUrl.trim()) {
    findings.push(
      issue(
        "canonical.missing",
        "canonical",
        "error",
        "Canonical URL 不能为空。",
        `使用建议地址：${canonicalForSlug(input.slug, siteUrl)}`,
      ),
    );
    return;
  }

  try {
    const canonical = new URL(input.canonicalUrl);
    const expected = new URL(canonicalForSlug(input.slug, siteUrl));
    const isLocalDevelopmentUrl =
      canonical.protocol === "http:" &&
      ["localhost", "127.0.0.1", "::1"].includes(canonical.hostname);
    if (canonical.protocol !== "https:" && !isLocalDevelopmentUrl) {
      findings.push(
        issue(
          "canonical.protocol",
          "canonical",
          "error",
          "Canonical URL 必须使用 HTTPS。",
          `替换为：${canonicalForSlug(input.slug, siteUrl)}`,
        ),
      );
    }
    if (canonical.origin !== expected.origin) {
      findings.push(
        issue(
          "canonical.origin-mismatch",
          "canonical",
          "error",
          "Canonical URL 必须指向当前主站，不能发布到其他域名。",
          `替换为：${expected.toString()}`,
        ),
      );
    }
    if (canonical.pathname !== expected.pathname) {
      findings.push(
        issue(
          "canonical.slug-mismatch",
          "canonical",
          "error",
          "Canonical 路径与当前 slug 不一致。",
          `改为当前文章的可访问地址：${expected.toString()}`,
        ),
      );
    }
  } catch {
    findings.push(
      issue(
        "canonical.invalid",
        "canonical",
        "error",
        "Canonical URL 格式无效。",
        `使用完整绝对地址：${canonicalForSlug(input.slug, siteUrl)}`,
      ),
    );
  }
}

function issue(
  rule: string,
  field: SeoField,
  severity: SeoFinding["severity"],
  message: string,
  suggestion: string,
): SeoFinding {
  return { rule, field, severity, message, suggestion };
}

function findElements(root: HtmlNode, tagName: string) {
  const matches: HtmlNode[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) continue;
    if (node.tagName === tagName) matches.push(node);
    if (node.childNodes) stack.push(...node.childNodes);
    if (node.content) stack.push(node.content);
  }
  return matches;
}

function attribute(node: HtmlNode, name: string) {
  return node.attrs?.find(
    (attribute) => attribute.name.toLowerCase() === name.toLowerCase(),
  )?.value;
}

function isInternalLink(href: string, siteUrl: string) {
  if (/^(#|mailto:|tel:|javascript:|data:|\/\/)/i.test(href)) return false;
  try {
    const site = new URL(siteUrl);
    return new URL(href, site).origin === site.origin;
  } catch {
    return false;
  }
}

function ensureTrailingSlash(value: string) {
  return value.endsWith("/") ? value : `${value}/`;
}
