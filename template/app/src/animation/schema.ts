import * as z from "zod";

export type HtmlAnimationOutput = z.infer<typeof htmlAnimationOutputSchema>;

// The structured object the model must return via function calling.
export const htmlAnimationOutputSchema = z.object({
  title: z
    .string()
    .describe("A short, descriptive title for the generated animation."),
  html: z
    .string()
    .describe(
      "A complete, self-contained HTML document (doctype, <head> with inline <style>, " +
        "<body> with the animated element) that renders a CSS/JS animation. " +
        "All CSS and JS must be inlined — no external resources (no CDN links, " +
        "no <script src>, no external images or fonts).",
    ),
});
