const BLOCKED_PATTERNS: RegExp[] = [
  /<script[^>]+src\s*=/i,
  /<iframe/i,
  /<object/i,
  /<embed/i,
  /javascript:/i,
  /on\w+\s*=/i,
  /fetch\s*\(/i,
  /XMLHttpRequest/i,
  /import\s*\(/i,
];

/**
 * Lightweight guard before rendering AI output in a sandboxed iframe.
 * Not a full HTML sanitizer — the iframe sandbox is the primary isolation layer.
 */
export function assertHtmlSafeForPreview(html: string): void {
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(html)) {
      throw new Error(
        "Generated HTML contains blocked patterns (external scripts, iframes, or event handlers). Please try again.",
      );
    }
  }

  if (!/<!DOCTYPE\s+html/i.test(html) && !/<html[\s>]/i.test(html)) {
    throw new Error(
      "Generated HTML must be a complete document with <!DOCTYPE html>.",
    );
  }
}
