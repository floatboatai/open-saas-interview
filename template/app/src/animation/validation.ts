import { parse } from "parse5";
import * as z from "zod";

export const MIN_ANIMATION_DURATION_MS = 1000;
export const DEFAULT_ANIMATION_DURATION_MS = 10000;
export const ABSOLUTE_MAX_ANIMATION_DURATION_MS = 10000;
export const ANIMATION_WIDTH = 1920;
export const ANIMATION_HEIGHT = 1080;

export const generateAnimationInputSchema = z.object({
  prompt: z.string().trim().min(10).max(4000),
  title: z.string().trim().min(1).max(120).optional(),
  durationMs: z
    .number()
    .int()
    .min(MIN_ANIMATION_DURATION_MS)
    .max(ABSOLUTE_MAX_ANIMATION_DURATION_MS)
    .default(DEFAULT_ANIMATION_DURATION_MS),
  idempotencyKey: z.string().uuid(),
});

export const animationIdInputSchema = z.object({
  id: z.string().uuid(),
});

export const retryGenerationInputSchema = animationIdInputSchema.extend({
  idempotencyKey: z.string().uuid(),
});

export const renameAnimationInputSchema = animationIdInputSchema.extend({
  title: z.string().trim().min(1).max(120),
});

export const listAnimationsInputSchema = z.object({
  cursor: z.string().uuid().optional(),
  pageSize: z.number().int().min(1).max(50).default(12),
});

export const generatedAnimationSchema = z.object({
  title: z.string().trim().min(1).max(120),
  html: z.string().min(1),
});

type HtmlNode = {
  nodeName?: string;
  tagName?: string;
  value?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: HtmlNode[];
};

const forbiddenTags = new Set([
  "audio",
  "base",
  "embed",
  "form",
  "frame",
  "frameset",
  "iframe",
  "link",
  "object",
  "portal",
  "source",
  "track",
  "video",
]);

const resourceAttributes = new Set([
  "action",
  "cite",
  "data",
  "formaction",
  "href",
  "poster",
  "src",
  "srcset",
  "xlink:href",
]);

const forbiddenScriptPatterns: Array<[RegExp, string]> = [
  [/\bfetch\s*\(/i, "fetch is not allowed"],
  [/\bXMLHttpRequest\b/i, "XMLHttpRequest is not allowed"],
  [/\bWebSocket\b/i, "WebSocket is not allowed"],
  [/\bEventSource\b/i, "EventSource is not allowed"],
  [/\bsendBeacon\s*\(/i, "sendBeacon is not allowed"],
  [/\b(?:Shared)?Worker\s*\(/i, "workers are not allowed"],
  [/\bimport\s*\(/i, "dynamic imports are not allowed"],
  [/\b(?:localStorage|sessionStorage|indexedDB)\b/i, "storage is not allowed"],
  [/\bdocument\.cookie\b/i, "cookies are not allowed"],
  [/\bwindow\.open\s*\(/i, "popups are not allowed"],
  [/\b(?:window\.)?location\s*(?:=|\.)/i, "navigation is not allowed"],
];

export class AnimationHtmlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnimationHtmlValidationError";
  }
}

export function validateAnimationHtml(html: string, maxBytes = 262144): string {
  const normalized = html.trim();
  if (Buffer.byteLength(normalized, "utf8") > maxBytes) {
    throw new AnimationHtmlValidationError(
      `Generated HTML exceeds the ${maxBytes} byte limit`,
    );
  }
  if (!/<body(?:\s|>)/i.test(normalized)) {
    throw new AnimationHtmlValidationError(
      "Generated HTML must contain a body element",
    );
  }

  const document = parse(normalized) as HtmlNode;
  let nodeCount = 0;

  const visit = (node: HtmlNode) => {
    nodeCount += 1;
    if (nodeCount > 2000) {
      throw new AnimationHtmlValidationError(
        "Generated HTML contains too many nodes",
      );
    }

    const tagName = node.tagName?.toLowerCase();
    if (tagName && forbiddenTags.has(tagName)) {
      throw new AnimationHtmlValidationError(`<${tagName}> is not allowed`);
    }

    for (const attr of node.attrs ?? []) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name === "http-equiv" && /refresh/i.test(value)) {
        throw new AnimationHtmlValidationError("Meta refresh is not allowed");
      }
      if (resourceAttributes.has(name) && value) {
        const isInlineImage =
          name === "src" &&
          /^data:image\/(?:png|gif|jpeg|webp);base64,/i.test(value);
        const isFragment = name.endsWith("href") && value.startsWith("#");
        if (!isInlineImage && !isFragment) {
          throw new AnimationHtmlValidationError(
            `External resource attribute ${name} is not allowed`,
          );
        }
      }
      if (/^on/i.test(name)) {
        throw new AnimationHtmlValidationError(
          `Inline event or namespace attribute ${name} is not allowed`,
        );
      }
      if (
        name !== "xmlns" &&
        /\b(?:https?:|file:|ftp:|javascript:|\/\/)/i.test(value)
      ) {
        throw new AnimationHtmlValidationError(
          `Unsafe URL in attribute ${name}`,
        );
      }
      if (name === "style" && /(?:@import|url\s*\()/i.test(value)) {
        throw new AnimationHtmlValidationError(
          "CSS imports and URL resources are not allowed",
        );
      }
    }

    if (tagName === "script") {
      if (
        (node.attrs ?? []).some((attr) => attr.name.toLowerCase() === "src")
      ) {
        throw new AnimationHtmlValidationError(
          "External scripts are not allowed",
        );
      }
      const script = (node.childNodes ?? [])
        .map((child) => child.value ?? "")
        .join("");
      for (const [pattern, message] of forbiddenScriptPatterns) {
        if (pattern.test(script)) {
          throw new AnimationHtmlValidationError(message);
        }
      }
    }

    if (tagName === "style") {
      const css = (node.childNodes ?? [])
        .map((child) => child.value ?? "")
        .join("");
      if (/(?:@import|url\s*\()/i.test(css)) {
        throw new AnimationHtmlValidationError(
          "CSS imports and URL resources are not allowed",
        );
      }
    }

    for (const child of node.childNodes ?? []) visit(child);
  };

  visit(document);
  return normalized;
}
