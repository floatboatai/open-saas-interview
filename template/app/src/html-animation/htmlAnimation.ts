import * as z from "zod";

export const PROMPT_TRANSFER_KEY = "html-animation-prompt";

export const generatedHtmlAnimationSchema = z.object({
  title: z
    .string()
    .min(1)
    .max(120)
    .describe("Short title for the animation"),
  description: z
    .string()
    .min(1)
    .max(500)
    .describe("One-sentence description of the animation effect"),
  html: z
    .string()
    .min(50)
    .max(50000)
    .describe(
      "Complete self-contained HTML document with inline <style> and optional inline <script>. Must include <!DOCTYPE html>, responsive viewport meta, and a centered animation. No external URLs, no network requests.",
    ),
});

export type GeneratedHtmlAnimation = z.infer<typeof generatedHtmlAnimationSchema>;

export type GenerateHtmlAnimationOutput = GeneratedHtmlAnimation & {
  id: string;
  prompt: string;
  createdAt: Date;
};
