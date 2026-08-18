import { MAX_DOCUMENT_HTML_BYTES, type GeneratedArtifact } from "./contract";

const forbiddenDocumentTags =
  /<\s*(iframe|frame|frameset|object|embed|link|base|form)\b/i;
const forbiddenJavascriptApis =
  /\b(fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon|openDatabase|localStorage|sessionStorage|indexedDB)\b/i;
const externalResourceAttribute =
  /\b(?:src|href|action|xlink:href|data)\s*=\s*(["'])\s*(https?:|\/\/)/i;
const externalCssUrl = /url\s*\(\s*(["']?)\s*(https?:|\/\/)/i;
const scriptSrc = /<\s*script\b[^>]*\bsrc\s*=/i;
const eventHandler = /\son[a-z]+\s*=/i;
const javascriptUrl = /javascript\s*:/i;

export class UnsafeAnimationArtifactError extends Error {
  constructor(reason: string) {
    super(`Unsafe animation artifact: ${reason}`);
    this.name = "UnsafeAnimationArtifactError";
  }
}

export function validateGeneratedArtifactForDocument(
  artifact: Pick<GeneratedArtifact, "documentHtml">,
): void {
  const document = artifact.documentHtml.trim();

  if (
    !/^<!doctype\s+html\s*>/i.test(document) ||
    !/<\s*html\b/i.test(document) ||
    !/<\s*head\b/i.test(document) ||
    !/<\s*body\b/i.test(document)
  ) {
    throw new UnsafeAnimationArtifactError(
      "artifact must be a complete HTML document",
    );
  }

  if (!/<meta[^>]+charset=["']?utf-8/i.test(document)) {
    throw new UnsafeAnimationArtifactError("document must declare UTF-8");
  }
  if (forbiddenDocumentTags.test(document)) {
    throw new UnsafeAnimationArtifactError(
      "document contains a forbidden element",
    );
  }
  if (scriptSrc.test(document)) {
    throw new UnsafeAnimationArtifactError(
      "document contains an external or src-based script",
    );
  }
  if (
    externalResourceAttribute.test(document) ||
    externalCssUrl.test(document) ||
    /@import/i.test(document)
  ) {
    throw new UnsafeAnimationArtifactError(
      "document references an external resource",
    );
  }
  if (eventHandler.test(document) || javascriptUrl.test(document)) {
    throw new UnsafeAnimationArtifactError(
      "document contains an inline event handler",
    );
  }
  if (
    forbiddenJavascriptApis.test(document) ||
    /\bdocument\.cookie\b/i.test(document)
  ) {
    throw new UnsafeAnimationArtifactError(
      "JavaScript uses a forbidden browser API",
    );
  }

  const bytes = new TextEncoder().encode(document).length;
  if (bytes > MAX_DOCUMENT_HTML_BYTES) {
    throw new UnsafeAnimationArtifactError(
      `document exceeds ${MAX_DOCUMENT_HTML_BYTES} bytes`,
    );
  }
}

export function createAnimationNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * Returns the canonical source with deterministic randomness installed. The
 * stored artifact is never mutated; preview and export each receive a prepared
 * rendering copy.
 */
export function buildSafeAnimationDocument(
  artifact: Pick<GeneratedArtifact, "documentHtml">,
): string {
  validateGeneratedArtifactForDocument(artifact);
  const deterministicRandom = `<script>(function(){var s=0x6d2b79f5;Math.random=function(){s|=0;s=(s+0x6d2b79f5)|0;var t=Math.imul(s^(s>>>15),1|s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296}})();</script>`;
  const document = artifact.documentHtml.trim();

  if (/<\/head\s*>/i.test(document)) {
    return document.replace(/<\/head\s*>/i, `${deterministicRandom}</head>`);
  }

  // Validation requires <head>, but keep this fallback defensive for parsers
  // that normalize an unclosed head while still preserving a complete document.
  return document.replace(/<body\b/i, `${deterministicRandom}<body`);
}
