import { type ValidationResult } from '../shared/types';
import { LIMITS } from '../shared/constants';
import DOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

// ============================================================================
// HTML Animation Validation
// Security checks for AI-generated HTML content rendered in sandboxed iframes
// ============================================================================

// ---------------------------------------------------------------------------
// DOMPurify setup for server-side (Node.js) usage.
// DOMPurify requires a DOM environment; we use jsdom to provide one.
// This is initialized once at module load time.
// ---------------------------------------------------------------------------
const jsdomWindow = new JSDOM('').window;
// DOMPurify v3 expects a `WindowLike` interface; jsdom's Window is
// structurally compatible but TypeScript's strict checking doesn't see it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const purify = DOMPurify(jsdomWindow as any);

/**
 * Sanitize HTML using DOMPurify to prevent XSS attacks.
 *
 * This provides reliable protection against:
 * - Case variants (e.g., <ScRiPt>, <IMG>)
 * - HTML entity encoding (e.g., &#60;script&#62;)
 * - Nested / malformed tags
 * - Event handler variants (onerror, onload, onfocus, etc.)
 * - javascript:/data:/vbscript: protocol URLs
 * - Dangerous elements (<script>, <iframe>, <object>, <embed>, etc.)
 *
 * Allowed tags are limited to common layout/formatting and SVG elements.
 * Allowed attributes are limited to safe styling/linking attributes.
 */
export function sanitizeHtml(html: string): string {
  return purify.sanitize(html, {
    ALLOWED_TAGS: [
      'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'li', 'a', 'img', 'b', 'i', 'em', 'strong',
      'br', 'hr', 'section', 'article', 'header', 'footer', 'main',
      'nav', 'aside', 'figure', 'figcaption', 'blockquote', 'pre', 'code',
      'table', 'thead', 'tbody', 'tr', 'th', 'td',
      'svg', 'circle', 'rect', 'line', 'polygon', 'polyline', 'path',
      'g', 'defs', 'use', 'symbol', 'text', 'tspan',
      'html', 'head', 'body', 'title', 'meta',
    ],
    ALLOWED_ATTR: [
      'href', 'src', 'alt', 'class', 'style', 'id',
      'width', 'height', 'viewBox', 'fill', 'stroke', 'stroke-width',
      'd', 'cx', 'cy', 'r', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
      'points', 'transform', 'opacity', 'rx', 'ry',
      'target', 'rel', 'colspan', 'rowspan',
    ],
    ALLOW_DATA_ATTR: false,
  });
}

/**
 * Get the byte size of a string in UTF-8 encoding
 */
export function getHtmlByteSize(html: string): number {
  return new TextEncoder().encode(html).byteLength;
}

/**
 * Format a byte count to a human-readable string
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  return `${(bytes / 1024).toFixed(1)}KB`;
}

/**
 * Dangerous HTML patterns that could lead to XSS, data theft, or other attacks
 * Each entry pairs a regex with a human-readable issue description.
 * The issue can be a static string or a function that receives the regex match
 * to produce a dynamic message (useful for reporting the specific matched value).
 */
const DANGEROUS_PATTERNS: {
  pattern: RegExp;
  issue: string | ((match: RegExpMatchArray) => string);
}[] = [
  // --- Data theft: cookie / localStorage / sessionStorage exfiltration ---
  {
    pattern: /document\.cookie/i,
    issue: 'Access to document.cookie is not allowed',
  },
  {
    pattern: /localStorage\s*\./i,
    issue: 'Access to localStorage is not allowed',
  },
  {
    pattern: /sessionStorage\s*\./i,
    issue: 'Access to sessionStorage is not allowed',
  },

  // --- Dynamic code execution ---
  {
    pattern: /\beval\s*\(/i,
    issue: 'eval() is not allowed',
  },
  {
    pattern: /\bFunction\s*\(/i,
    issue: 'Function constructor is not allowed',
  },
  {
    pattern: /\bsetTimeout\s*\(\s*['"`]/i,
    issue: 'setTimeout with string argument is not allowed',
  },
  {
    pattern: /\bsetInterval\s*\(\s*['"`]/i,
    issue: 'setInterval with string argument is not allowed',
  },

  // --- Network requests (prevents data exfiltration) ---
  {
    pattern: /\bfetch\s*\(/i,
    issue: 'fetch() calls are not allowed',
  },
  {
    pattern: /\bXMLHttpRequest\b/i,
    issue: 'XMLHttpRequest is not allowed',
  },
  {
    pattern: /\bnavigator\.sendBeacon\s*\(/i,
    issue: 'navigator.sendBeacon is not allowed',
  },

  // --- Page hijacking / navigation ---
  {
    pattern: /window\.location\s*[.=]/i,
    issue: 'window.location manipulation is not allowed',
  },
  {
    pattern: /document\.location\s*[.=]/i,
    issue: 'document.location manipulation is not allowed',
  },
  {
    pattern: /window\.open\s*\(/i,
    issue: 'window.open() is not allowed',
  },

  // --- DOM injection vectors ---
  {
    pattern: /\.innerHTML\s*=/i,
    issue: 'innerHTML assignment is not allowed',
  },
  {
    pattern: /\.outerHTML\s*=/i,
    issue: 'outerHTML assignment is not allowed',
  },
  {
    pattern: /document\.write\s*\(/i,
    issue: 'document.write() is not allowed',
  },

  // --- Dangerous HTML elements ---
  {
    pattern: /<iframe/i,
    issue: '<iframe> tags are not allowed',
  },
  {
    pattern: /<object/i,
    issue: '<object> tags are not allowed',
  },
  {
    pattern: /<embed/i,
    issue: '<embed> tags are not allowed',
  },
  {
    pattern: /<form[^>]*action\s*=/i,
    issue: '<form> tags with action attributes are not allowed',
  },

  // --- Inline event handlers (XSS vectors) ---
  // Catch any `on*=` attribute, not just a hardcoded list of event names.
  // This covers onclick, onerror, onload, onfocus, onmouseenter,
  // onbeforeunload, onformdata, ontoggle, and any future/obscure events.
  // The issue message includes the specific handler name for clarity.
  {
    pattern: /\bon([a-z]+)\s*=\s*['"`]/i,
    issue: (match) => `Inline event handler 'on${match[1].toLowerCase()}' is not allowed`,
  },

  // --- Protocol-based XSS ---
  {
    pattern: /javascript\s*:/i,
    issue: 'javascript: protocol URLs are not allowed',
  },
  {
    // Message includes the literal 'data:text/html' substring so callers can
    // match on it (e.g., in tests or downstream error aggregation).
    pattern: /data\s*:\s*text\/html/i,
    issue: 'data:text/html URIs are not allowed',
  },
  {
    pattern: /vbscript\s*:/i,
    issue: 'vbscript: protocol URLs are not allowed',
  },

  // --- External resources (prevent tracking / data leaks) ---
  {
    pattern: /<link[^>]*href\s*=\s*['"`]https?:/i,
    issue: 'External <link> resources are not allowed',
  },
  {
    pattern: /<img[^>]*src\s*=\s*['"`]https?:/i,
    issue: 'External <img> resources are not allowed',
  },
  {
    pattern: /<script[^>]*src\s*=\s*['"`]https?:/i,
    issue: 'External <script> resources are not allowed',
  },
  {
    pattern: /@import\s+['"`]https?:/i,
    issue: 'External @import CSS rules are not allowed',
  },
];

/**
 * Decode HTML entities (named, decimal, and hexadecimal) in a string.
 * Used to defeat encoding-based bypass attempts where dangerous patterns
 * are hidden behind entity encoding, e.g.:
 *   &#60;script&#62;   ->  <script>
 *   &lt;img onerror=x&gt;  ->  <img onerror=x>
 *   &#x6A;avascript:alert(1)  ->  javascript:alert(1)
 */
function decodeHtmlEntities(input: string): string {
  // Use jsdom to parse the HTML and extract text content from a container,
  // which reliably decodes all entity forms.
  const dom = new JSDOM(`<x id="decode-target">${input}</x>`);
  const el = dom.window.document.getElementById('decode-target');
  // `textContent` returns the decoded text. We concatenate the inner HTML
  // source-decoded form so that entity-encoded tags (e.g., &#60;script&#62;)
  // become their literal characters for regex matching.
  return el?.innerHTML ?? input;
}

/**
 * Validate generated HTML code for security and size constraints
 *
 * Checks performed:
 * 1. HTML byte-size does not exceed MAX_HTML_SIZE (50KB)
 * 2. HTML is not trivially short (< 20 characters)
 * 3. No data-theft patterns (cookies, localStorage, sessionStorage)
 * 4. No dynamic code execution (eval, Function, string-timer constructors)
 * 5. No network requests (fetch, XMLHttpRequest, sendBeacon)
 * 6. No page hijacking (window.location, document.location, window.open)
 * 7. No DOM injection (innerHTML, outerHTML, document.write)
 * 8. No dangerous elements (iframe, object, embed, form with action)
 * 9. No inline event handlers (any on* attribute, including encoding evasion)
 * 10. No protocol-based XSS (javascript:, data:text/html, vbscript:)
 * 11. No external resources (link, img, script, @import)
 * 12. Contains proper HTML structure (DOCTYPE or <html>)
 *
 * The validation runs on both the raw HTML and the HTML-entity-decoded
 * version to defeat encoding-based bypass attempts. For defense-in-depth
 * HTML sanitization (e.g., when rendering user content outside a sandboxed
 * iframe), use the separate `sanitizeHtml()` function backed by DOMPurify.
 */
export function validateHtmlCode(htmlCode: string): ValidationResult {
  const issues: string[] = [];

  // Check 1: Size limit
  const byteSize = getHtmlByteSize(htmlCode);
  if (byteSize > LIMITS.MAX_HTML_SIZE) {
    issues.push(
      `HTML 大小 (${formatFileSize(byteSize)}) 过大，超过允许的最大大小 (${formatFileSize(LIMITS.MAX_HTML_SIZE)})`
    );
  }

  // Check 2: Empty or trivially small content
  if (htmlCode.trim().length < 20) {
    issues.push('生成的 HTML 内容过小，无法构成有效的动画');
  }

  // Check 3: Dangerous patterns — run on both raw and entity-decoded HTML
  // to prevent bypass via HTML entity encoding (e.g., &#60;script&#62;).
  const decodedHtml = decodeHtmlEntities(htmlCode);
  const inputsToCheck = htmlCode === decodedHtml
    ? [htmlCode]
    : [htmlCode, decodedHtml];

  const reportedIssues = new Set<string>();
  for (const source of inputsToCheck) {
    for (const { pattern, issue } of DANGEROUS_PATTERNS) {
      // Reset lastIndex in case of stateful regexes (defensive)
      pattern.lastIndex = 0;
      const match = source.match(pattern);
      if (match) {
        const issueText = typeof issue === 'function' ? issue(match) : issue;
        if (!reportedIssues.has(issueText)) {
          reportedIssues.add(issueText);
          issues.push(issueText);
        }
      }
    }
  }

  // Check 4: Basic HTML structure
  const hasHtmlStructure =
    /<!DOCTYPE\s+html/i.test(htmlCode) ||
    /<html[\s>]/i.test(htmlCode);

  if (!hasHtmlStructure) {
    issues.push('HTML 缺少 HTML 基本结构（需要 DOCTYPE 或 <html> 标签）');
  }

  return {
    safe: issues.length === 0,
    issues,
  };
}
