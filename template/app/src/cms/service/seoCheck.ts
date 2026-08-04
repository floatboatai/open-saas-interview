export interface CmsSeoCheckInput {
  title: string;
  summary: string;
  content: string;
  slug: string;
}

export interface CmsSeoCheckResult {
  passed: boolean;
  issues: string[];
}

const SUMMARY_MIN_LENGTH = 60;
const SUMMARY_MAX_LENGTH = 120;
const SLUG_MAX_LENGTH = 60;
const SLUG_PATTERN = /^[a-z0-9-]+$/;
const MARKDOWN_IMAGE_WITHOUT_ALT = /!\[\s*\]\([^)]*\)/g;

export function checkPostSeo(input: CmsSeoCheckInput): CmsSeoCheckResult {
  const issues: string[] = [];

  if (!input.title.trim()) {
    issues.push("标题（页面 H1）不能为空。");
  }

  const summaryLength = input.summary.trim().length;
  if (summaryLength < SUMMARY_MIN_LENGTH || summaryLength > SUMMARY_MAX_LENGTH) {
    issues.push(
      `摘要长度建议在 ${SUMMARY_MIN_LENGTH}-${SUMMARY_MAX_LENGTH} 字符之间（当前 ${summaryLength} 字符）。`,
    );
  }

  const imagesWithoutAlt = input.content.match(MARKDOWN_IMAGE_WITHOUT_ALT) ?? [];
  if (imagesWithoutAlt.length > 0) {
    issues.push(`正文中有 ${imagesWithoutAlt.length} 处图片缺少 alt 描述文字。`);
  }

  if (!input.slug) {
    issues.push("slug 不能为空。");
  } else {
    if (input.slug.length > SLUG_MAX_LENGTH) {
      issues.push(`slug 过长，建议控制在 ${SLUG_MAX_LENGTH} 字符以内。`);
    }
    if (!SLUG_PATTERN.test(input.slug)) {
      issues.push("slug 应仅包含小写字母、数字与短横线，便于 SEO 友好展示。");
    }
  }

  return { passed: issues.length === 0, issues };
}
