import * as z from "zod";

// Env for the optional RAG knowledge base (Qdrant vector store + an
// OpenAI-compatible embedding endpoint). EVERY field is optional: when the
// vector store / embedding endpoint aren't configured the feature degrades
// gracefully (ingestion + retrieval no-op) and the rest of the app boots
// unchanged — see `isRagConfigured()` in ./knowledge. Read the validated values
// via `import { env } from "wasp/server"`; the secret EMBEDDING_API_KEY lives
// only in .env.server (gitignored), never in code.
export const blogCmsRagEnvSchema = z.object({
  // Base URL of the Qdrant instance, e.g. http://127.0.0.1:6333. Unset => RAG off.
  QDRANT_URL: z.string().optional(),
  // Optional API key for a secured Qdrant (sent as the `api-key` header).
  QDRANT_API_KEY: z.string().optional(),
  // Collection the blog KB lives in. A dedicated name so we never touch other
  // collections that may already exist on the same Qdrant instance.
  QDRANT_COLLECTION: z.string().default("blogcms_kb"),
  // OpenAI-compatible embeddings endpoint, e.g.
  // https://api.siliconflow.cn/v1/embeddings. Unset => RAG off.
  EMBEDDING_API_URL: z.string().optional(),
  EMBEDDING_API_KEY: z.string().optional(),
  // Embedding model + its output dimensionality; the collection is created with
  // this size. bge-m3 emits 1024-dim vectors.
  EMBEDDING_MODEL: z.string().default("BAAI/bge-m3"),
  EMBEDDING_DIM: z.coerce.number().int().positive().default(1024),
});
