import * as z from "zod";

export const htmlAnimationResultSchema = z.object({
  id: z.string().uuid(),
  htmlContent: z.string().min(1),
});

export type HtmlAnimationResult = z.infer<typeof htmlAnimationResultSchema>;

export const HTML_ANIMATION_STATUS = {
  Succeeded: "succeeded",
  Failed: "failed",
} as const;

export const ANIMATION_RENDER_JOB_STATUS = {
  Queued: "queued",
  Processing: "processing",
  Succeeded: "succeeded",
  Failed: "failed",
} as const;

export const ANIMATION_RENDER_FORMAT = {
  Webm: "webm",
} as const;

export const ANIMATION_RENDER_MAX_RETRIES = 2;
