// Pure, wasp-free helpers for the RAG knowledge base: text chunking and the
// prompt-context formatting. Kept import-free (like slug.ts / pricing.ts) so the
// fiddly boundary logic is unit-testable without a DB, a vector store, or the
// server runtime. knowledge.ts wires these into the embedding + Qdrant calls.

export interface KnowledgeHit {
  /** Text of the retrieved chunk. */
  text: string;
  /** Human-facing source label (the doc title), used for citations. */
  title: string;
  /** Cosine similarity score from the vector store, 0..1. */
  score: number;
}

// Chunking defaults. Chunks are sized in characters (not tokens) to stay
// dependency-free; ~800 chars ≈ a few hundred tokens, small enough that several
// fit in the write agent's prompt budget, large enough to keep a coherent idea
// together. The overlap re-includes the tail of the previous chunk so a fact
// straddling a boundary is still fully present in at least one chunk.
export const DEFAULT_CHUNK_CHARS = 800;
export const DEFAULT_CHUNK_OVERLAP = 100;

export interface ChunkOptions {
  maxChars?: number;
  overlap?: number;
}

/**
 * Split text into overlapping chunks. Normalizes newlines and collapses runs of
 * blank lines first, then walks the text in `maxChars` windows that each start
 * `overlap` characters before the previous window ended. Prefers to break on a
 * paragraph/sentence/whitespace boundary within the window so chunks don't cut
 * mid-word. Returns [] for empty input.
 */
export function chunkText(text: string, opts: ChunkOptions = {}): string[] {
  const maxChars = Math.max(1, opts.maxChars ?? DEFAULT_CHUNK_CHARS);
  const overlap = Math.min(
    Math.max(0, opts.overlap ?? DEFAULT_CHUNK_OVERLAP),
    maxChars - 1,
  );

  const normalized = text
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(start + maxChars, normalized.length);
    // If we're not at the very end, try to end on a natural boundary within the
    // window (paragraph > sentence/newline > space) so we don't cut mid-word.
    if (end < normalized.length) {
      const window = normalized.slice(start, end);
      const boundary = lastBoundary(window);
      // Only honor the boundary if it keeps a reasonable chunk size (avoid tiny
      // slivers when the only boundary is right after `start`).
      if (boundary > maxChars * 0.5) {
        end = start + boundary;
      }
    }
    const chunk = normalized.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= normalized.length) break;
    // Next window starts `overlap` chars before this one ended.
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

// Index (exclusive end) of the best break point in a window: prefer the last
// paragraph break, else the last sentence end / newline, else the last space.
// Returns the window length when none is found (caller falls back to a hard cut).
function lastBoundary(window: string): number {
  const para = window.lastIndexOf("\n\n");
  if (para !== -1) return para + 2;
  const sentence = Math.max(
    window.lastIndexOf(". "),
    window.lastIndexOf("。"),
    window.lastIndexOf("\n"),
    window.lastIndexOf("! "),
    window.lastIndexOf("? "),
  );
  if (sentence !== -1) return sentence + 1;
  const space = window.lastIndexOf(" ");
  return space !== -1 ? space + 1 : window.length;
}

/**
 * Format retrieved hits into a reference block that gets prepended to the write
 * agent's user message. Numbered so the model can cite `[1]`, `[2]`, ... in the
 * article. Returns "" when there are no hits, so the caller can decide whether
 * to inject anything at all.
 */
export function buildContextBlock(hits: KnowledgeHit[]): string {
  if (hits.length === 0) return "";
  const refs = hits
    .map((h, i) => `[${i + 1}] (${h.title}) ${collapseWhitespace(h.text)}`)
    .join("\n\n");
  return (
    "Reference material from the author's knowledge base. Ground the article in " +
    "these facts and cite the ones you use inline as [1], [2], etc.:\n\n" +
    refs
  );
}

function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * De-duplicate hits that point at the same underlying text (overlapping chunks
 * or a chunk retrieved twice), keeping the highest-scoring occurrence and
 * preserving score-descending order. Used to clean up the top-K before we spend
 * prompt budget on it.
 */
export function dedupeHits(hits: KnowledgeHit[]): KnowledgeHit[] {
  const seen = new Set<string>();
  const out: KnowledgeHit[] = [];
  for (const hit of [...hits].sort((a, b) => b.score - a.score)) {
    const fingerprint = collapseWhitespace(hit.text).slice(0, 200);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    out.push(hit);
  }
  return out;
}
