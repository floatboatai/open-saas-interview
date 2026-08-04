import DOMPurify from "dompurify";
import { marked } from "marked";

marked.setOptions({ breaks: true, gfm: true });

/**
 * Sanitized so pasted/imported Markdown can never inject a script — content
 * created by CMS editors/admins is semi-trusted, but the public /blog pages
 * render it for anonymous visitors, so treat it as untrusted at the render
 * boundary regardless of who authored it.
 */
export function renderMarkdownToSafeHtml(markdown: string): string {
  const rawHtml = marked.parse(markdown, { async: false }) as string;
  return DOMPurify.sanitize(rawHtml);
}
