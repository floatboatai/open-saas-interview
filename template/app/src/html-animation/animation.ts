import * as z from "zod";

/** 模型一次生成返回的动画标题 + HTML 正文 */
export const generateAnimationModelResultSchema = z.object({
  title: z
    .string()
    .min(1)
    .max(80)
    .describe("Short animation title for list scanning, preferably Chinese"),
  html: z
    .string()
    .min(1)
    .describe(
      "Full self-contained HTML document using only inline CSS/@keyframes; no script tags; no external URLs",
    ),
});

export type GenerateAnimationModelResult = z.infer<
  typeof generateAnimationModelResultSchema
>;

/**
 * 校验 HTML 动画技术边界：禁止 script、事件处理器与外链资源。
 * @returns 违规原因；合法则返回 null
 */
export function getHtmlAnimationConstraintViolation(
  html: string,
): string | null {
  const lower = html.toLowerCase();

  if (/<script[\s>]/i.test(html)) {
    return "HTML 动画不得包含 <script>";
  }
  // 必须用词边界，避免误伤 meta viewport 的 content= 等属性
  if (/\bon[a-z]+\s*=/i.test(html)) {
    return "HTML 动画不得包含内联事件处理器";
  }
  // 常见外链：http(s)、协议相对、以及 src/href 指向站外
  if (
    /(?:src|href)\s*=\s*["']\s*(?:https?:)?\/\//i.test(html) ||
    /url\s*\(\s*["']?\s*(?:https?:)?\/\//i.test(lower) ||
    /@import\b/i.test(html)
  ) {
    return "HTML 动画不得引用外链资源";
  }
  if (/<link[\s>]/i.test(html) || /<iframe[\s>]/i.test(html)) {
    return "HTML 动画不得包含 link 或 iframe";
  }

  return null;
}
