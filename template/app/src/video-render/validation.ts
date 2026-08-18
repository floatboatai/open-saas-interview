import * as z from "zod";

export const MAX_RENDER_ATTEMPTS = 3;
export const MAX_HTML_LENGTH = 300_000;
export const MAX_DURATION_SECONDS = 15;
export const MIN_WIDTH = 320;
export const MAX_WIDTH = 1920;
export const MIN_HEIGHT = 240;
export const MAX_HEIGHT = 1080;

export const createVideoRenderInputSchema = z
  .object({
    html: z.string().trim().min(40).max(MAX_HTML_LENGTH),
    format: z.enum(["MP4", "WEBM"]),
    durationSeconds: z.number().int().min(1).max(MAX_DURATION_SECONDS),
    width: z.number().int().min(MIN_WIDTH).max(MAX_WIDTH),
    height: z.number().int().min(MIN_HEIGHT).max(MAX_HEIGHT),
  })
  .superRefine((value, ctx) => {
    const normalized = value.html.toLowerCase();
    if (!normalized.includes("<html") || !normalized.includes("<body")) {
      ctx.addIssue({
        code: "custom",
        path: ["html"],
        message: "Provide a complete HTML document with <html> and <body>.",
      });
    }

    if (value.width % 2 !== 0 || value.height % 2 !== 0) {
      ctx.addIssue({
        code: "custom",
        path: ["width"],
        message: "Width and height must be even numbers for H.264 output.",
      });
    }
  });

export const videoRenderIdInputSchema = z.object({
  id: z.string().uuid(),
});

export type CreateVideoRenderInput = z.infer<
  typeof createVideoRenderInputSchema
>;
export type VideoRenderIdInput = z.infer<typeof videoRenderIdInputSchema>;
