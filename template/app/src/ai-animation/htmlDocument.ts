import { HTML_MAX_BYTES } from "./constants";

/**
 * Matches an opening markdown code fence at the very start of the text,
 * together with the optional info string and the newline that ends it.
 */
const OPENING_FENCE = /^\s*```[^\n]*\r?\n/;

/**
 * Matches a closing markdown code fence sitting on its own line at the very end
 * of the text, together with the newline that precedes it.
 */
const CLOSING_FENCE = /\r?\n[ \t]*```[ \t]*\s*$/;

/**
 * Removes a surrounding markdown code fence from the raw model output.
 *
 * Only fence markers are removed: the result is always a contiguous substring
 * of the input, so the body is passed through verbatim.
 */
export function stripCodeFence(raw: string): string {
  const opening = OPENING_FENCE.exec(raw);
  if (opening === null) {
    return raw;
  }

  const bodyStart = opening[0].length;
  const body = raw.slice(bodyStart);
  const closing = CLOSING_FENCE.exec(body);
  const bodyEnd = closing === null ? body.length : closing.index;

  return body.slice(0, bodyEnd);
}

/**
 * Normalizes text for the document check only. The result must never be
 * persisted or rendered: it exists purely so the prefix comparison is
 * whitespace- and case-insensitive.
 */
export function normalizeForDocumentCheck(text: string): string {
  return text.trim().toLowerCase();
}

/** Whether normalized text looks like a non-empty HTML document. */
export function isHtmlDocument(normalizedText: string): boolean {
  return (
    normalizedText.length > 0 &&
    (normalizedText.startsWith("<!doctype html") ||
      normalizedText.startsWith("<html"))
  );
}

/** Whether the chat completion stopped because it hit the output token limit. */
export function isTruncatedCompletion(
  finishReason: string | null | undefined,
): boolean {
  return finishReason === "length";
}

/** UTF-8 byte length of the given text. */
export function htmlByteLength(html: string): number {
  return new TextEncoder().encode(html).length;
}

/** Whether the document is larger than the accepted byte budget. */
export function exceedsHtmlByteLimit(html: string): boolean {
  return htmlByteLength(html) > HTML_MAX_BYTES;
}
