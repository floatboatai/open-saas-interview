export const ALLOWED_HTML_TAGS = new Set([
  "html",
  "head",
  "body",
  "meta",
  "title",
  "style",
  "div",
  "span",
  "p",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "canvas",
  "svg",
  "g",
  "circle",
  "rect",
  "path",
  "line",
  "polyline",
  "polygon",
  "text",
  "animate",
  "animatetransform",
  "script",
  "h1",
  "h2",
  "h3",
  "ul",
  "ol",
  "li",
  "strong",
  "em",
]);

const FORBIDDEN_PATTERNS: RegExp[] = [
  /javascript:/gi,
  /on[a-z]+\s*=/gi,
  /\bfetch\s*\(/gi,
  /XMLHttpRequest/gi,
  /localStorage/gi,
  /sessionStorage/gi,
  /document\.cookie/gi,
  /<iframe/gi,
  /<object/gi,
  /<embed/gi,
  /<link/gi,
  /<base/gi,
  /https?:\/\//gi,
  /src\s*=\s*["']\/\//gi,
];

export const ANIMATION_PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'; form-action 'none'; frame-src 'none';";

export const ANIMATION_IFRAME_SANDBOX = "allow-scripts";

export class HtmlAnimationSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HtmlAnimationSecurityError";
  }
}

export function assertHtmlAnimationIsSafe(html: string) {
  for (const pattern of FORBIDDEN_PATTERNS) {
    if (pattern.test(html)) {
      throw new HtmlAnimationSecurityError(
        "Generated HTML contains disallowed external links, event handlers, or embedded frames.",
      );
    }
  }
}

export function stripDisallowedHtmlTags(html: string) {
  return html.replace(/<\/?([a-zA-Z0-9]+)(?:\s[^>]*)?\/?>/g, (match, tagName) => {
    const normalizedTag = tagName.toLowerCase();
    return ALLOWED_HTML_TAGS.has(normalizedTag) ? match : "";
  });
}

export function buildSandboxedHtmlDocument(htmlContent: string) {
  const sanitizedBody = stripDisallowedHtmlTags(htmlContent.trim());
  assertHtmlAnimationIsSafe(sanitizedBody);

  if (/<html[\s>]/i.test(sanitizedBody)) {
    if (!/<meta[^>]+http-equiv=["']content-security-policy["']/i.test(sanitizedBody)) {
      return sanitizedBody.replace(
        /<head(\s[^>]*)?>/i,
        `<head$1><meta http-equiv="Content-Security-Policy" content="${ANIMATION_PREVIEW_CSP}">`,
      );
    }

    return sanitizedBody;
  }

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${ANIMATION_PREVIEW_CSP}" />
    <title>Animation Preview</title>
  </head>
  <body>
    ${sanitizedBody}
  </body>
</html>`;
}

export function sanitizeHtmlAnimation(htmlContent: string) {
  return buildSandboxedHtmlDocument(htmlContent);
}
