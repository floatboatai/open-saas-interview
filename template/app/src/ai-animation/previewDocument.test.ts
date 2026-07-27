import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildPreviewDocument, PREVIEW_CSP } from "./previewDocument";
import { htmlDocumentArb, NUM_RUNS, SEED } from "./testFixtures";

/**
 * `buildPreviewDocument` is a document transformation, so this suite is
 * generated + invariant-oracle driven. The oracles are expressed against the
 * *parsed* result, never against the serialized string, because "the CSP is
 * effective" is a statement about document structure, not about text.
 *
 * Determinism: pinned `SEED` and fixed `NUM_RUNS`; a failure prints the shrunk
 * counterexample.
 *
 * Mutation check (performed manually, round 1):
 *   - replacing the DOM insertion with the naive
 *     `html.replace("<head>", '<head><meta http-equiv="...">')` -> the
 *     "<head> mentioned inside a comment" row and the "no <head> element" row
 *     go red (the meta lands inside the comment / is never inserted).
 *   - `parsed.head.insertBefore(meta, parsed.head.firstChild)` ->
 *     `parsed.head.appendChild(meta)` -> the "CSP meta precedes every resource
 *     element" property goes red with a shrunk counterexample containing a
 *     `<style>` in the head.
 *   - dropping `img-src data:` from `PREVIEW_CSP` -> the "exact policy" row
 *     goes red.
 *   All restored afterwards.
 */

const RESOURCE_TAGS = ["SCRIPT", "LINK", "IMG", "STYLE"];

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

function cspMetas(doc: Document): Element[] {
  return Array.from(
    doc.querySelectorAll('meta[http-equiv="Content-Security-Policy"]'),
  );
}

/**
 * C-29 oracle: a CSP meta exists and, in document order, comes before every
 * element that could pull in a resource.
 */
function cspMetaPrecedesEveryResource(doc: Document): boolean {
  const all = Array.from(doc.querySelectorAll("*"));
  const metaIndex = all.findIndex(
    (el) =>
      el.tagName === "META" &&
      el.getAttribute("http-equiv") === "Content-Security-Policy",
  );
  if (metaIndex === -1) {
    return false;
  }
  const firstResourceIndex = all.findIndex((el) =>
    RESOURCE_TAGS.includes(el.tagName),
  );
  return firstResourceIndex === -1 || metaIndex < firstResourceIndex;
}

describe("oracle positive controls", () => {
  it("rejects a document with no CSP meta", () => {
    expect(
      cspMetaPrecedesEveryResource(
        parse("<html><head></head><body><script></script></body></html>"),
      ),
    ).toBe(false);
  });

  it("rejects a document whose CSP meta comes after a resource element", () => {
    const late = parse(
      "<html><head><style>a{}</style>" +
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">' +
        "</head><body></body></html>",
    );
    expect(cspMetaPrecedesEveryResource(late)).toBe(false);
  });

  it("accepts a document whose CSP meta comes first", () => {
    const early = parse(
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">' +
        '<style>a{}</style></head><body><img alt=""></body></html>',
    );
    expect(cspMetaPrecedesEveryResource(early)).toBe(true);
  });

  it("rejects a meta that only *mentions* CSP in text", () => {
    const decoy = parse(
      "<html><head><!-- Content-Security-Policy --></head>" +
        "<body><script></script></body></html>",
    );
    expect(cspMetaPrecedesEveryResource(decoy)).toBe(false);
  });
});

describe("buildPreviewDocument", () => {
  it("injects exactly one CSP meta, before every resource element", () => {
    fc.assert(
      fc.property(htmlDocumentArb, (html) => {
        const previewed = parse(buildPreviewDocument(html));
        expect(cspMetas(previewed)).toHaveLength(1);
        expect(cspMetaPrecedesEveryResource(previewed)).toBe(true);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("injects the meta into <head>, never into <body>", () => {
    fc.assert(
      fc.property(htmlDocumentArb, (html) => {
        const previewed = parse(buildPreviewDocument(html));
        const [meta] = cspMetas(previewed);
        expect(meta.parentElement?.tagName).toBe("HEAD");
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("leaves the body content of the generated document untouched", () => {
    fc.assert(
      fc.property(htmlDocumentArb, (html) => {
        expect(parse(buildPreviewDocument(html)).body.innerHTML).toBe(
          parse(html).body.innerHTML,
        );
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("preserves the presence or absence of a doctype", () => {
    fc.assert(
      fc.property(htmlDocumentArb, (html) => {
        const hadDoctype = parse(html).doctype !== null;
        expect(parse(buildPreviewDocument(html)).doctype !== null).toBe(
          hadDoctype,
        );
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  const structuralCases: { label: string; html: string }[] = [
    {
      label: "a well-formed document",
      html: "<!DOCTYPE html><html><head><title>t</title></head><body><p>hi</p></body></html>",
    },
    {
      label: "no <head> element",
      html: "<!DOCTYPE html><html><body><script>const a = 1;</script></body></html>",
    },
    { label: "no <html> element", html: "<div>bare fragment</div>" },
    {
      label: "uppercase tags",
      html: "<!DOCTYPE HTML><HTML><HEAD><STYLE>a{}</STYLE></HEAD><BODY></BODY></HTML>",
    },
    {
      label: "<head> mentioned inside a comment",
      html: "<html><body><!-- <head> --><p>hi</p></body></html>",
    },
    {
      label: "<html> mentioned inside script text",
      html: '<html><body><script>const m = "<head><html>";</script></body></html>',
    },
    { label: "an empty document", html: "" },
    {
      label: "a head that already starts with a <style>",
      html: "<html><head><style>body{margin:0}</style></head><body></body></html>",
    },
  ];

  it.each(structuralCases)("puts the CSP meta first for $label", ({ html }) => {
    const previewed = parse(buildPreviewDocument(html));
    expect(cspMetas(previewed)).toHaveLength(1);
    expect(cspMetaPrecedesEveryResource(previewed)).toBe(true);
  });

  it("keeps script text verbatim rather than string-rewriting it", () => {
    const html =
      '<html><body><script>const m = "<head><html>";</script></body></html>';
    const previewed = parse(buildPreviewDocument(html));
    expect(previewed.querySelector("script")?.textContent).toBe(
      'const m = "<head><html>";',
    );
  });

  it("applies exactly the policy the design fixes", () => {
    const previewed = parse(buildPreviewDocument("<html><body></body></html>"));
    expect(cspMetas(previewed)[0].getAttribute("content")).toBe(PREVIEW_CSP);
    expect(PREVIEW_CSP).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; form-action 'none'",
    );
  });
});
