import type { AnimationDraft } from "./types";

const PREVIEW_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "img-src data:",
  "connect-src 'none'",
  "font-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** Builds the isolated srcdoc used only after server-side validation succeeds. */
export function buildAnimationSrcDoc(
  draft: Pick<AnimationDraft, "html" | "css" | "javascript">,
): string {
  const css = draft.css.replaceAll(/<\/style/gi, "<\\/style");
  const javascript = draft.javascript.replaceAll(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;min-height:100%;overflow:hidden}${css}</style></head><body>${draft.html}<script>"use strict";${javascript}</script></body></html>`;
}
