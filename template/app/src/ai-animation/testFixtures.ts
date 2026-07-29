/**
 * Shared *data* corpus for the AI-animation suites.
 *
 * Kept in one module so `htmlDocument.test.ts` (post-processing),
 * `previewDocument.test.ts` (preview wrapping) and `persistence.test.ts` (what
 * gets written) exercise the *same* document population, including the shapes
 * that are easy to get wrong: uppercase tags, a missing `<head>`, a missing
 * `<html>`, `<head>`/`<html>` appearing inside a comment, and `<html>`
 * appearing inside script text.
 *
 * The corpus is plain data rather than ready-made arbitraries on purpose: per
 * C-42 the property-testing dependency may only appear in `devDependencies`
 * and in `*.test.ts(x)` files, and this module is neither. Each suite wraps
 * these arrays with `fc.constantFrom(...)` / `fc.oneof(...)` itself.
 */

/** A pinned seed keeps failures reproducible across runs and machines. */
export const SEED = 20260727;
export const NUM_RUNS = 300;

const DOCTYPES = [
  "<!DOCTYPE html>\n",
  "<!doctype html>\n",
  "<!DocType HTML>\n",
  "",
];

/** Head fragments, including `<head>` appearing inside a comment. */
const HEAD_FRAGMENTS = [
  "",
  "<title>Demo</title>",
  "<!-- a <head> mentioned inside a comment -->",
  "<style>body{margin:0}</style>",
  '<meta charset="utf-8">',
];

/** Body fragments, including `<html>` appearing inside script text. */
const BODY_FRAGMENTS = [
  "",
  '<div id="stage"></div>',
  '<script>const marker = "<html>";</script>',
  "<!-- <html> in a comment --><p>hi</p>",
  '<img alt="" src="data:image/gif;base64,R0lGOD">',
  '<link rel="stylesheet" href="data:text/css,">',
];

const SHELLS: ((head: string, body: string) => string)[] = [
  (head, body) => `<html><head>${head}</head><body>${body}</body></html>`,
  (head, body) => `<HTML><HEAD>${head}</HEAD><BODY>${body}</BODY></HTML>`,
  // No `<head>` element at all.
  (head, body) => `<html><body>${head}${body}</body></html>`,
  // No `<html>` element at all.
  (head, body) => `${head}${body}`,
];

/** Plausible model output: documents that are *not* wrapped in a code fence. */
export const HTML_DOCUMENTS: string[] = DOCTYPES.flatMap((doctype) =>
  HEAD_FRAGMENTS.flatMap((head) =>
    BODY_FRAGMENTS.flatMap((body) =>
      SHELLS.map((shell) => doctype + shell(head, body)),
    ),
  ),
);

const FENCE_INFOS = ["", "html", "HTML", " html "];
const FENCE_PADS = ["", " ", "\n", "  \n"];

/**
 * The same documents wrapped in a single markdown code fence.
 *
 * Rather than a full cross product (64x the corpus), each document takes the
 * fence variant its index selects. The three rotations have periods 1, 4 and
 * 16 over a 4-valued alphabet, so indices 0..63 walk every one of the 4x4x4
 * fence combinations and the 480-document corpus covers each of them 7 times
 * or more.
 */
export const FENCED_COMPLETIONS: { raw: string; document: string }[] =
  HTML_DOCUMENTS.map((document, index) => {
    const info = FENCE_INFOS[index % FENCE_INFOS.length];
    const before = FENCE_PADS[Math.floor(index / 4) % FENCE_PADS.length];
    const after = FENCE_PADS[Math.floor(index / 16) % FENCE_PADS.length];
    return {
      document,
      raw: `${before}\`\`\`${info}\n${document}\n\`\`\`${after}`,
    };
  });

/**
 * Completions that are not documents at all, plus one that already carries a
 * CSP meta of its own: the model is allowed to emit one, and both the
 * post-processing and the persistence path have to pass it through verbatim
 * rather than strip, duplicate or re-inject it.
 */
export const NON_DOCUMENT_COMPLETIONS = [
  "",
  "   ",
  "Sure! Here you go:",
  "```",
  "```html\n<html></html>",
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">',
];

/**
 * Everything the LLM seam may hand to the post-processing pipeline, grouped so
 * a suite can give each group equal weight via `fc.oneof` instead of letting
 * the largest group swamp the draw.
 */
export const COMPLETION_GROUPS: string[][] = [
  HTML_DOCUMENTS,
  FENCED_COMPLETIONS.map(({ raw }) => raw),
  NON_DOCUMENT_COMPLETIONS,
];

/**
 * Oracle shared by the post-processing and persistence suites: neither path may
 * *introduce* the preview CSP. Deliberately conditional — a completion that
 * already contains the text is passed through verbatim, so an unconditional
 * "the output contains no CSP" assertion would fail a correct implementation.
 */
export function preservesAbsenceOfCsp(input: string, output: string): boolean {
  return input.includes("Content-Security-Policy")
    ? true
    : !output.includes("Content-Security-Policy");
}
