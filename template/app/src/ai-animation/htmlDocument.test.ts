import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { HTML_MAX_BYTES } from "./constants";
import {
  exceedsHtmlByteLimit,
  htmlByteLength,
  isHtmlDocument,
  isTruncatedCompletion,
  normalizeForDocumentCheck,
  stripCodeFence,
} from "./htmlDocument";
import { PREVIEW_CSP } from "./previewDocument";
import {
  fencedArb,
  htmlDocumentArb,
  NUM_RUNS,
  rawCompletionArb,
  SEED,
} from "./testFixtures";

/**
 * `stripCodeFence` / `normalizeForDocumentCheck` are pure normalizers, so this
 * suite is generated + invariant-oracle driven rather than example driven.
 *
 * Determinism: every `fc.assert` runs with a pinned `seed` and a fixed
 * `numRuns`, so a failure reproduces exactly and fast-check prints the shrunk
 * counterexample.
 *
 * Mutation check (performed manually, round 1):
 *   - `stripCodeFence`: returning `body.trim()` instead of `body.slice(...)`
 *     -> the fidelity property stays green but the round-trip property goes
 *     red; returning `raw.replace(/```/g, "")` -> the fidelity property goes
 *     red with a shrunk counterexample. Restored afterwards.
 *   - `isHtmlDocument`: dropping the `startsWith("<html")` branch -> the
 *     "<html> without a doctype" row goes red. Restored afterwards.
 *   - `exceedsHtmlByteLimit`: `>` -> `>=` -> the "exactly at the limit" row
 *     goes red. Restored afterwards.
 */
// ---------------------------------------------------------------------------
// Oracles. Each one is checked against a deliberately corrupted value below
// ("oracle positive control") so a vacuously-true oracle cannot pass silently.
// ---------------------------------------------------------------------------

/** C-37 fidelity: the de-fenced text is always a contiguous slice of the input. */
function isContiguousSubstringOf(input: string, output: string): boolean {
  return input.includes(output);
}

/** C-31 (persistence side): de-fencing never introduces CSP text. */
function preservesAbsenceOfCsp(input: string, output: string): boolean {
  return input.includes("Content-Security-Policy")
    ? true
    : !output.includes("Content-Security-Policy");
}

describe("oracle positive controls", () => {
  it("the fidelity oracle rejects an output that is not a slice of the input", () => {
    expect(isContiguousSubstringOf("<html></html>", "<html></html>")).toBe(
      true,
    );
    expect(isContiguousSubstringOf("<html></html>", "<html></html>!")).toBe(
      false,
    );
    // Same characters, non-contiguous ordering.
    expect(isContiguousSubstringOf("<html>ab</html>", "<html>b</html>")).toBe(
      false,
    );
  });

  it("the CSP-absence oracle rejects an output that gained CSP text", () => {
    expect(preservesAbsenceOfCsp("<html></html>", "<html></html>")).toBe(true);
    expect(
      preservesAbsenceOfCsp(
        "<html></html>",
        '<html><meta http-equiv="Content-Security-Policy"></html>',
      ),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("stripCodeFence", () => {
  it("always returns a contiguous substring of its input (C-37 fidelity)", () => {
    fc.assert(
      fc.property(rawCompletionArb, (raw) => {
        expect(isContiguousSubstringOf(raw, stripCodeFence(raw))).toBe(true);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("is idempotent on already de-fenced text", () => {
    fc.assert(
      fc.property(rawCompletionArb, (raw) => {
        const once = stripCodeFence(raw);
        expect(stripCodeFence(once)).toBe(once);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("recovers the exact document from a fenced completion", () => {
    fc.assert(
      fc.property(fencedArb, ({ raw, document }) => {
        expect(stripCodeFence(raw)).toBe(document);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("leaves an unfenced document untouched", () => {
    fc.assert(
      fc.property(htmlDocumentArb, (document) => {
        expect(stripCodeFence(document)).toBe(document);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("never introduces CSP text into what gets persisted (C-31)", () => {
    fc.assert(
      fc.property(rawCompletionArb, (raw) => {
        expect(preservesAbsenceOfCsp(raw, stripCodeFence(raw))).toBe(true);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("does not inject the preview CSP on the persistence path", () => {
    const document = "<!DOCTYPE html>\n<html><body><p>hi</p></body></html>";
    expect(stripCodeFence("```html\n" + document + "\n```")).not.toContain(
      PREVIEW_CSP,
    );
  });
});

// ---------------------------------------------------------------------------
// Table-driven rows for the small predicates
// ---------------------------------------------------------------------------

describe("isHtmlDocument", () => {
  const cases: { label: string; text: string; expected: boolean }[] = [
    {
      label: "a lowercase doctype",
      text: "<!doctype html>\n<html>",
      expected: true,
    },
    {
      label: "an uppercase doctype",
      text: "<!DOCTYPE HTML>\n<html>",
      expected: true,
    },
    { label: "a mixed-case doctype", text: "<!DocType Html>", expected: true },
    {
      label: "leading whitespace",
      text: "\n\n  <!DOCTYPE html>",
      expected: true,
    },
    {
      label: "<html> without a doctype",
      text: "<html><body></body></html>",
      expected: true,
    },
    {
      label: "<HTML> without a doctype",
      text: "<HTML></HTML>",
      expected: true,
    },
    { label: "an empty string", text: "", expected: false },
    { label: "whitespace only", text: "   \n ", expected: false },
    { label: "prose", text: "Sure! Here is your animation:", expected: false },
    { label: "a bare fragment", text: "<div>hello</div>", expected: false },
    {
      label: "an XML declaration",
      text: '<?xml version="1.0"?><html>',
      expected: false,
    },
    {
      label: "a doctype that is only a prefix",
      text: "<!doctype",
      expected: false,
    },
  ];

  it.each(cases)("is $expected for $label", ({ text, expected }) => {
    expect(isHtmlDocument(normalizeForDocumentCheck(text))).toBe(expected);
  });

  it("is insensitive to case and surrounding whitespace", () => {
    fc.assert(
      fc.property(
        htmlDocumentArb,
        fc.constantFrom("", " ", "\n", "\t\n  "),
        (document, pad) => {
          const padded = `${pad}${document}${pad}`;
          expect(isHtmlDocument(normalizeForDocumentCheck(padded))).toBe(
            isHtmlDocument(normalizeForDocumentCheck(document)),
          );
        },
      ),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });
});

describe("isTruncatedCompletion", () => {
  const cases: {
    finishReason: string | null | undefined;
    expected: boolean;
  }[] = [
    { finishReason: "length", expected: true },
    { finishReason: "stop", expected: false },
    { finishReason: "content_filter", expected: false },
    { finishReason: "tool_calls", expected: false },
    { finishReason: "", expected: false },
    { finishReason: null, expected: false },
    { finishReason: undefined, expected: false },
  ];

  it.each(cases)(
    "is $expected for finish_reason $finishReason",
    ({ finishReason, expected }) => {
      expect(isTruncatedCompletion(finishReason)).toBe(expected);
    },
  );
});

describe("htmlByteLength / exceedsHtmlByteLimit", () => {
  it("counts UTF-8 bytes, not UTF-16 code units", () => {
    expect(htmlByteLength("é")).toBe(2);
    expect(htmlByteLength("😀")).toBe(4);
    expect(htmlByteLength("ab")).toBe(2);
  });

  const cases: { label: string; html: string; expected: boolean }[] = [
    { label: "an empty document", html: "", expected: false },
    {
      label: "one byte under the limit",
      html: "a".repeat(HTML_MAX_BYTES - 1),
      expected: false,
    },
    {
      label: "exactly at the limit",
      html: "a".repeat(HTML_MAX_BYTES),
      expected: false,
    },
    {
      label: "one byte over the limit",
      html: "a".repeat(HTML_MAX_BYTES + 1),
      expected: true,
    },
    {
      label: "exactly at the limit in two-byte characters",
      html: "é".repeat(HTML_MAX_BYTES / 2),
      expected: false,
    },
    {
      label: "one byte over the limit in two-byte characters",
      html: "é".repeat(HTML_MAX_BYTES / 2) + "a",
      expected: true,
    },
    {
      label: "under the limit by code units but over it by bytes",
      html: "é".repeat(HTML_MAX_BYTES - 1),
      expected: true,
    },
  ];

  it.each(cases)("is $expected for $label", ({ html, expected }) => {
    expect(exceedsHtmlByteLimit(html)).toBe(expected);
  });
});
