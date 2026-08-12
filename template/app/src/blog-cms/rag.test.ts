import { describe, expect, it } from "vitest";
import {
  buildContextBlock,
  chunkText,
  dedupeHits,
  DEFAULT_CHUNK_CHARS,
  type KnowledgeHit,
} from "./rag";

describe("chunkText", () => {
  it("returns [] for empty / whitespace-only input", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("   \n\n  ")).toEqual([]);
  });

  it("returns a single chunk when text fits within the window", () => {
    expect(chunkText("hello world")).toEqual(["hello world"]);
  });

  it("splits long text into multiple chunks", () => {
    const text = "a ".repeat(1000); // 2000 chars
    const chunks = chunkText(text, { maxChars: 500, overlap: 50 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(500);
  });

  it("overlaps consecutive chunks so boundary facts aren't lost", () => {
    // Distinct word markers so we can detect the overlap concretely.
    const words = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
    const chunks = chunkText(words, { maxChars: 300, overlap: 60 });
    expect(chunks.length).toBeGreaterThan(1);
    // The tail of chunk[0] should reappear at the head of chunk[1].
    const tail = chunks[0].slice(-30);
    const someWordFromTail = tail.trim().split(" ").pop()!;
    expect(chunks[1]).toContain(someWordFromTail);
  });

  it("prefers to break on a paragraph boundary", () => {
    const para1 = "x".repeat(300);
    const para2 = "y".repeat(300);
    const [first] = chunkText(`${para1}\n\n${para2}`, {
      maxChars: 450,
      overlap: 20,
    });
    // The first chunk should end at the paragraph break, not mid-way through y's.
    expect(first).toBe(para1);
  });

  it("never emits chunks longer than maxChars", () => {
    const text = "lorem ipsum dolor sit amet ".repeat(200);
    for (const c of chunkText(text, { maxChars: DEFAULT_CHUNK_CHARS })) {
      expect(c.length).toBeLessThanOrEqual(DEFAULT_CHUNK_CHARS);
    }
  });

  it("terminates on pathological input with tiny window and big overlap", () => {
    const chunks = chunkText("abcdefghij".repeat(50), {
      maxChars: 5,
      overlap: 10, // clamped to maxChars-1 internally
    });
    expect(chunks.length).toBeGreaterThan(0);
  });
});

describe("buildContextBlock", () => {
  const hits: KnowledgeHit[] = [
    { text: "Wasp is a full-stack framework.", title: "Wasp docs", score: 0.9 },
    { text: "It compiles to React + Node.", title: "Wasp docs", score: 0.8 },
  ];

  it("returns '' when there are no hits", () => {
    expect(buildContextBlock([])).toBe("");
  });

  it("numbers references for inline citation", () => {
    const block = buildContextBlock(hits);
    expect(block).toContain("[1] (Wasp docs) Wasp is a full-stack framework.");
    expect(block).toContain("[2] (Wasp docs) It compiles to React + Node.");
  });

  it("collapses internal whitespace/newlines in each reference", () => {
    const block = buildContextBlock([
      { text: "line one\n\n   line two", title: "t", score: 1 },
    ]);
    expect(block).toContain("[1] (t) line one line two");
  });
});

describe("dedupeHits", () => {
  it("keeps the highest-scoring copy and sorts by score desc", () => {
    const out = dedupeHits([
      { text: "same fact", title: "a", score: 0.5 },
      { text: "same fact", title: "a", score: 0.9 },
      { text: "other fact", title: "b", score: 0.7 },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].score).toBe(0.9);
    expect(out[1].text).toBe("other fact");
  });
});
