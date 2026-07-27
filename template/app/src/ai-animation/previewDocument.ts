/**
 * The Content-Security-Policy enforced on the preview iframe.
 *
 * `default-src 'none'` blocks every external resource load (scripts, styles,
 * fonts, images) and every fetch / XHR / WebSocket. Inline styles and scripts
 * are allowed so the animation itself can run, and `data:` images are allowed
 * so a document can embed its own artwork. `form-action` does not fall back to
 * `default-src`, so it has to be spelled out or a form submit could still
 * exfiltrate data.
 *
 * This policy does not restrict the preview frame navigating itself: CSP has no
 * navigation directive. See the design doc (C-25, R-03).
 */
export const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; form-action 'none'";

function serializeDoctype(doctype: DocumentType | null): string {
  if (doctype === null) {
    return "";
  }

  let serialized = `<!DOCTYPE ${doctype.name}`;
  if (doctype.publicId !== "") {
    serialized += ` PUBLIC "${doctype.publicId}"`;
  } else if (doctype.systemId !== "") {
    serialized += " SYSTEM";
  }
  if (doctype.systemId !== "") {
    serialized += ` "${doctype.systemId}"`;
  }
  return `${serialized}>\n`;
}

/**
 * Wraps generated HTML into the document handed to the preview iframe's
 * `srcDoc`, injecting {@link PREVIEW_CSP} as the first child of `<head>`.
 *
 * The insertion point is decided by spec-compliant HTML parsing rather than
 * string matching, so `<HEAD>`/`<Html>` casing variants are handled and
 * `<head>`-looking text inside comments, scripts or attributes is never
 * mistaken for a tag. The parser always materializes a `head` element, so the
 * insertion point always exists.
 *
 * This function is the only place in the app that injects the policy: the
 * persisted `html` column is never rewritten.
 */
export function buildPreviewDocument(html: string): string {
  const parsed = new DOMParser().parseFromString(html, "text/html");

  const meta = parsed.createElement("meta");
  meta.setAttribute("http-equiv", "Content-Security-Policy");
  meta.setAttribute("content", PREVIEW_CSP);
  parsed.head.insertBefore(meta, parsed.head.firstChild);

  return serializeDoctype(parsed.doctype) + parsed.documentElement.outerHTML;
}
