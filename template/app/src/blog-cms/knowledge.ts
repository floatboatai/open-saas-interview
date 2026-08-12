import { randomUUID } from "node:crypto";
import { env, HttpError } from "wasp/server";
import {
  buildContextBlock,
  chunkText,
  dedupeHits,
  type KnowledgeHit,
} from "./rag";

// Server-side clients for the RAG knowledge base: an OpenAI-compatible
// embeddings endpoint (e.g. SiliconFlow bge-m3) and a Qdrant vector store,
// both spoken over plain `fetch` REST — no new npm dependency, mirroring the
// gateway in proxy.ts. The pure chunking / prompt-formatting math lives in
// ./rag (unit-tested there); this file only does the network + env wiring.
//
// The whole feature is OPTIONAL: when the vector store or embedding endpoint
// isn't configured, `isRagConfigured()` is false and callers no-op, so the app
// runs exactly as before. Payload per point:
//   { docId, userId, title, ordinal, text }
// and every search is filtered by `userId` so one author never retrieves
// another author's private material.

// --- Config ----------------------------------------------------------------
export function isRagConfigured(): boolean {
  return Boolean(
    env.QDRANT_URL && env.EMBEDDING_API_URL && env.EMBEDDING_API_KEY,
  );
}

const RETRIEVAL_TOP_K = 4;
// Below this cosine score a hit is more noise than signal; drop it so we don't
// waste prompt budget (and mislead the model) with unrelated material.
const MIN_SCORE = 0.4;

function qdrantBase(): string {
  return (env.QDRANT_URL ?? "").replace(/\/+$/, "");
}

function qdrantHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (env.QDRANT_API_KEY) headers["api-key"] = env.QDRANT_API_KEY;
  return headers;
}

// --- Embeddings -------------------------------------------------------------
// Batch-embed inputs through the OpenAI-compatible `/v1/embeddings` endpoint.
// Returns vectors in the same order as `inputs`.
export async function embed(inputs: string[]): Promise<number[][]> {
  if (inputs.length === 0) return [];
  let resp: Response;
  try {
    resp = await fetch(env.EMBEDDING_API_URL as string, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.EMBEDDING_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.EMBEDDING_MODEL,
        input: inputs,
        encoding_format: "float",
      }),
    });
  } catch {
    throw new HttpError(502, "Embedding service is unreachable.");
  }
  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    throw new HttpError(502, `Embedding service error (${resp.status}). ${detail.slice(0, 200)}`);
  }
  const json = (await resp.json()) as {
    data?: { embedding: number[]; index: number }[];
  };
  const data = json.data;
  if (!Array.isArray(data) || data.length !== inputs.length) {
    throw new HttpError(502, "Embedding service returned an unexpected payload.");
  }
  // The spec allows results out of order; sort by `index` to be safe.
  return [...data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
}

// --- Qdrant collection ------------------------------------------------------
// Create the collection on first use if it doesn't already exist. Idempotent:
// a 200 from GET means it's there; a 404 means create it with our embedding
// dimensionality + cosine distance (matches how the embeddings are compared).
export async function ensureCollection(): Promise<void> {
  const name = env.QDRANT_COLLECTION;
  const url = `${qdrantBase()}/collections/${encodeURIComponent(name)}`;
  const existing = await fetch(url, { headers: qdrantHeaders() }).catch(() => {
    throw new HttpError(502, "Vector store is unreachable.");
  });
  if (existing.ok) return;
  if (existing.status !== 404) {
    throw new HttpError(502, `Vector store error (${existing.status}).`);
  }
  const created = await fetch(url, {
    method: "PUT",
    headers: qdrantHeaders(),
    body: JSON.stringify({
      vectors: { size: env.EMBEDDING_DIM, distance: "Cosine" },
    }),
  });
  if (!created.ok) {
    const detail = await created.text().catch(() => "");
    throw new HttpError(502, `Failed to create the KB collection. ${detail.slice(0, 200)}`);
  }
}

// --- Ingestion --------------------------------------------------------------
// Chunk + embed the given text and upsert one point per chunk. Returns the
// number of chunks stored. Point ids are UUIDs (Qdrant requires uint/UUID ids);
// the owning `docId` lives in the payload so we can delete every point of a doc
// with a single filtered delete.
export async function upsertDocChunks(args: {
  docId: string;
  userId: string;
  title: string;
  text: string;
}): Promise<number> {
  const chunks = chunkText(args.text);
  if (chunks.length === 0) return 0;

  await ensureCollection();
  const vectors = await embed(chunks);

  const points = chunks.map((text, ordinal) => ({
    id: randomUUID(),
    vector: vectors[ordinal],
    payload: {
      docId: args.docId,
      userId: args.userId,
      title: args.title,
      ordinal,
      text,
    },
  }));

  const url = `${qdrantBase()}/collections/${encodeURIComponent(
    env.QDRANT_COLLECTION,
  )}/points?wait=true`;
  const resp = await fetch(url, {
    method: "PUT",
    headers: qdrantHeaders(),
    body: JSON.stringify({ points }),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    throw new HttpError(502, `Failed to store embeddings. ${detail.slice(0, 200)}`);
  }
  return chunks.length;
}

// Remove every point belonging to a doc (used when a KB doc is deleted). Best
// effort: a vector-store hiccup shouldn't block deleting the metadata row, so
// callers may swallow errors — but we still surface a clear message if it fails.
export async function deleteDocChunks(docId: string): Promise<void> {
  const url = `${qdrantBase()}/collections/${encodeURIComponent(
    env.QDRANT_COLLECTION,
  )}/points/delete?wait=true`;
  const resp = await fetch(url, {
    method: "POST",
    headers: qdrantHeaders(),
    body: JSON.stringify({
      filter: { must: [{ key: "docId", match: { value: docId } }] },
    }),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    throw new HttpError(502, `Failed to delete embeddings. ${detail.slice(0, 200)}`);
  }
}

// --- Retrieval --------------------------------------------------------------
// Embed the query, search the KB scoped to `userId`, and return the surviving
// hits (above MIN_SCORE, de-duplicated). Returns [] when RAG isn't configured so
// the write pipeline transparently falls back to non-augmented generation.
export async function retrieveHits(
  query: string,
  userId: string,
  topK: number = RETRIEVAL_TOP_K,
): Promise<KnowledgeHit[]> {
  if (!isRagConfigured() || !query.trim()) return [];

  const [vector] = await embed([query]);
  const url = `${qdrantBase()}/collections/${encodeURIComponent(
    env.QDRANT_COLLECTION,
  )}/points/search`;
  const resp = await fetch(url, {
    method: "POST",
    headers: qdrantHeaders(),
    body: JSON.stringify({
      vector,
      limit: topK,
      with_payload: true,
      filter: { must: [{ key: "userId", match: { value: userId } }] },
    }),
  });
  // Retrieval must never break generation: on any vector-store error we log and
  // fall back to non-augmented writing rather than failing the whole call.
  if (!resp.ok) {
    console.error(`[knowledge] search failed (${resp.status})`);
    return [];
  }
  const json = (await resp.json().catch(() => null)) as {
    result?: { score: number; payload?: { text?: string; title?: string } }[];
  } | null;
  const result = json?.result ?? [];
  const hits: KnowledgeHit[] = result
    .filter((r) => r.score >= MIN_SCORE && r.payload?.text)
    .map((r) => ({
      text: r.payload!.text as string,
      title: (r.payload!.title as string) ?? "knowledge",
      score: r.score,
    }));
  return dedupeHits(hits);
}

// Convenience: retrieve + format the prompt context block in one call. Returns
// "" when nothing relevant is found (or RAG is off), so the caller can decide
// whether to augment the prompt at all.
export async function retrieveContext(
  query: string,
  userId: string,
): Promise<{ block: string; hits: KnowledgeHit[] }> {
  const hits = await retrieveHits(query, userId);
  return { block: buildContextBlock(hits), hits };
}
