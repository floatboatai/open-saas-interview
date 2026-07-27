import fc from "fast-check";

/**
 * Shared generators for the AI-animation suites.
 *
 * Kept in one module so `htmlDocument.test.ts` (post-processing) and
 * `previewDocument.test.ts` (preview wrapping) exercise the *same* document
 * population, including the shapes that are easy to get wrong: uppercase tags,
 * a missing `<head>`, a missing `<html>`, `<head>`/`<html>` appearing inside a
 * comment, and `<html>` appearing inside script text.
 */

/** A pinned seed keeps failures reproducible across runs and machines. */
export const SEED = 20260727;
export const NUM_RUNS = 300;

export const doctypeArb = fc.constantFrom(
  "<!DOCTYPE html>\n",
  "<!doctype html>\n",
  "<!DocType HTML>\n",
  "",
);

/** Head fragments, including `<head>` appearing inside a comment. */
export const headArb = fc.constantFrom(
  "",
  "<title>Demo</title>",
  "<!-- a <head> mentioned inside a comment -->",
  "<style>body{margin:0}</style>",
  '<meta charset="utf-8">',
);

/** Body fragments, including `<html>` appearing inside script text. */
export const bodyArb = fc.constantFrom(
  "",
  '<div id="stage"></div>',
  '<script>const marker = "<html>";</script>',
  "<!-- <html> in a comment --><p>hi</p>",
  '<img alt="" src="data:image/gif;base64,R0lGOD">',
  '<link rel="stylesheet" href="data:text/css,">',
);

const shellArb = fc.constantFrom<(head: string, body: string) => string>(
  (head, body) => `<html><head>${head}</head><body>${body}</body></html>`,
  (head, body) => `<HTML><HEAD>${head}</HEAD><BODY>${body}</BODY></HTML>`,
  // No `<head>` element at all.
  (head, body) => `<html><body>${head}${body}</body></html>`,
  // No `<html>` element at all.
  (head, body) => `${head}${body}`,
);

/** Plausible model output: a document that is *not* wrapped in a code fence. */
export const htmlDocumentArb: fc.Arbitrary<string> = fc
  .tuple(doctypeArb, headArb, bodyArb, shellArb)
  .map(([doctype, head, body, shell]) => doctype + shell(head, body));

const fenceInfoArb = fc.constantFrom("", "html", "HTML", " html ");
const fencePadArb = fc.constantFrom("", " ", "\n", "  \n");

/** The same document wrapped in a single markdown code fence. */
export const fencedArb: fc.Arbitrary<{ raw: string; document: string }> = fc
  .tuple(htmlDocumentArb, fenceInfoArb, fencePadArb, fencePadArb)
  .map(([document, info, before, after]) => ({
    document,
    raw: `${before}\`\`\`${info}\n${document}\n\`\`\`${after}`,
  }));

/** Anything the LLM seam may hand to the post-processing pipeline. */
export const rawCompletionArb: fc.Arbitrary<string> = fc.oneof(
  htmlDocumentArb,
  fencedArb.map(({ raw }) => raw),
  fc.constantFrom(
    "",
    "   ",
    "Sure! Here you go:",
    "```",
    "```html\n<html></html>",
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">',
  ),
);
