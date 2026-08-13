import * as z from "zod";

export const MAX_PROMPT_LENGTH = 1000;
export const MAX_HTML_LENGTH = 100_000;

export const generateHtmlAnimationInputSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(1, "Prompt is required.")
    .max(
      MAX_PROMPT_LENGTH,
      `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer.`,
    ),
});

export type HtmlValidationResult =
  | { ok: true }
  | { ok: false; reason: "empty" | "too-long" | "external-resource" };

// Matches tags that would load an external resource over http(s). The model is
// instructed to inline everything; this is a defensive server-side backstop so a
// hostile or garbled payload can't pull in third-party content (or exfiltrate
// data) when the animation is previewed in the sandboxed iframe.
const EXTERNAL_RESOURCE_REGEX =
  /<(script|link|img|iframe|object|embed|source|video|audio)\b[^>]*(?:src|href|poster)\s*=\s*["']https?:\/\//i;

export function validateGeneratedHtml(html: string): HtmlValidationResult {
  if (!html || html.trim().length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (html.length > MAX_HTML_LENGTH) {
    return { ok: false, reason: "too-long" };
  }
  if (EXTERNAL_RESOURCE_REGEX.test(html)) {
    return { ok: false, reason: "external-resource" };
  }
  return { ok: true };
}
