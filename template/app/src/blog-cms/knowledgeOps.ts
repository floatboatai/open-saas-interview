import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { KnowledgeDoc } from "wasp/entities";
import { HttpError } from "wasp/server";
import type {
  AddKnowledgeText,
  DeleteKnowledgeDoc,
  GetKnowledgeDocs,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { enforceRateLimit, logCall } from "./aiGuard";
import {
  deleteDocChunks,
  isRagConfigured,
  upsertDocChunks,
} from "./knowledge";

// Wasp queries/actions for the RAG knowledge base. Ingestion + deletion touch
// BOTH the metadata row (KnowledgeDoc, in Postgres) and the vectors (Qdrant);
// this file is the only place that coordinates the two so the pairing stays
// consistent. Ingestion is rate-limited through the same guard primitive as the
// AI agents (abuse control) but not balance-charged — embeddings go to the
// author's own embedding service, so the wallet is untouched; each ingest is
// still logged (agent "embed") so it shows up on the usage dashboard.

// Metadata-only view for the list UI — deliberately omits `content` so we don't
// ship every document's full text to the client just to render a list.
type KnowledgeDocSummary = Pick<
  KnowledgeDoc,
  "id" | "title" | "source" | "charCount" | "chunkCount" | "createdAt"
>;

const docSummarySelect = {
  id: true,
  title: true,
  source: true,
  charCount: true,
  chunkCount: true,
  createdAt: true,
} as const;

export const getKnowledgeDocs: GetKnowledgeDocs<void, KnowledgeDocSummary[]> =
  async (_args, context) => {
    if (!context.user) throw new HttpError(401);
    return context.entities.KnowledgeDoc.findMany({
      where: { userId: context.user.id },
      select: docSummarySelect,
      orderBy: { createdAt: "desc" },
    });
  };

const addKnowledgeTextInputSchema = z.object({
  title: z.string().trim().min(1, "Title is required.").max(200),
  content: z.string().trim().min(1, "Content is required.").max(200_000),
});
type AddKnowledgeTextInput = z.infer<typeof addKnowledgeTextInputSchema>;

// Paste-in text -> chunk -> embed -> store vectors in Qdrant -> record the
// metadata row. The metadata row is created only after the vectors land, so a
// listed doc always has retrievable chunks (no dangling metadata on a failed
// embed).
export const addKnowledgeText: AddKnowledgeText<
  AddKnowledgeTextInput,
  KnowledgeDocSummary
> = async (rawArgs, context) => {
  if (!context.user) throw new HttpError(401);
  if (!isRagConfigured()) {
    throw new HttpError(
      503,
      "Knowledge base is not configured. Set QDRANT_URL and EMBEDDING_API_* in .env.server.",
    );
  }
  const args = ensureArgsSchemaOrThrowHttpError(
    addKnowledgeTextInputSchema,
    rawArgs,
  );

  // Rate-limit ingestion with the same window/counter as the AI agents.
  await enforceRateLimit(context.entities, context.user.id);

  // Pre-generate the doc id so vectors carry it as their `docId` before the row
  // exists; if embedding fails we simply never create the row.
  const docId = randomUUID();
  let chunkCount = 0;
  try {
    chunkCount = await upsertDocChunks({
      docId,
      userId: context.user.id,
      title: args.title,
      text: args.content,
    });
  } catch (err) {
    await logCall(context.entities, context.user.id, "embed", undefined, new Prisma.Decimal(0), "error");
    throw err;
  }
  if (chunkCount === 0) {
    throw new HttpError(400, "Nothing to index — the content was empty after cleanup.");
  }

  const doc = await context.entities.KnowledgeDoc.create({
    data: {
      id: docId,
      user: { connect: { id: context.user.id } },
      title: args.title,
      source: "text",
      content: args.content,
      charCount: args.content.length,
      chunkCount,
    },
    select: docSummarySelect,
  });

  // Embeddings go to the author's own service; we bill ¥0 but log the call so
  // KB activity is visible on the usage dashboard alongside the AI agents.
  await logCall(context.entities, context.user.id, "embed", undefined, new Prisma.Decimal(0), "ok");
  return doc;
};

const deleteKnowledgeDocInputSchema = z.object({ id: z.string().min(1) });
type DeleteKnowledgeDocInput = z.infer<typeof deleteKnowledgeDocInputSchema>;

// Delete a KB doc: remove its vectors from Qdrant first, then the metadata row.
// Ordering matters — dropping vectors first means a failure leaves the row
// (still deletable/retriable) rather than orphaned vectors with no owning row.
export const deleteKnowledgeDoc: DeleteKnowledgeDoc<
  DeleteKnowledgeDocInput,
  { id: string }
> = async (rawArgs, context) => {
  if (!context.user) throw new HttpError(401);
  const { id } = ensureArgsSchemaOrThrowHttpError(
    deleteKnowledgeDocInputSchema,
    rawArgs,
  );
  const doc = await context.entities.KnowledgeDoc.findUnique({ where: { id } });
  if (!doc) throw new HttpError(404, "Knowledge document not found.");
  if (doc.userId !== context.user.id && !context.user.isAdmin) {
    throw new HttpError(403, "You do not have permission to delete this document.");
  }

  if (isRagConfigured()) {
    await deleteDocChunks(id);
  }
  await context.entities.KnowledgeDoc.delete({ where: { id } });
  return { id };
};
