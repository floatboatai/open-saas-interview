import { Prisma, PostStatus } from "@prisma/client";
import { nanoid } from "nanoid";
import type { Post } from "wasp/entities";
import { HttpError } from "wasp/server";
import { type GenerateStream } from "wasp/server/api";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { splitTitleBody, streamWriteAgent } from "./agents";
import { retrieveContext } from "./knowledge";
import {
  authorizeHold,
  DEFAULT_MAX_USAGE,
  enforceRateLimit,
  logCall,
  maxHold,
  priceUsage,
  refundHold,
  settleHold,
} from "./aiGuard";
import {
  assertCanEdit,
  isSlugConflict,
  isSubscribed,
  resolveSlug,
  tagsConnectOrCreate,
} from "./operations";

// Concurrent generations of similarly-titled posts can resolve to the same slug
// before either commits; the loser trips the unique constraint. Retry the
// persist a few times — each retry re-reads the (now-updated) collision set, and
// the final attempts append a random discriminator so contention can't loop.
const SLUG_RETRY_ATTEMPTS = 4;

// The single content-generation entry point. Wasp operations are
// request/response RPC and can't stream, so live generation is exposed as a
// custom `api` route that speaks Server-Sent Events. It reuses the same
// cost/abuse guard primitives as the blocking review action, just unbundled,
// because streaming needs hold-before / settle-or-refund to straddle the
// long-lived response:
//
//   validate -> own post -> rate limit -> hold balance
//     -> [SSE] stream Markdown deltas -> persist article + SEO/tags
//     -> settle hold to real token cost + log usage
//   (on error or client disconnect: refund hold, log, abort the model call)

const inputSchema = z.object({
  postId: z.string().min(1),
  prompt: z.string().min(1),
});

// Small helper: serialize one SSE `data:` frame.
function sseFrame(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export const generateStream: GenerateStream = async (req, res, context) => {
  // --- Phase 1: everything that may fail BEFORE we commit to an SSE stream,
  // so failures surface as ordinary JSON status codes the client can branch on.
  // Route is "ALL" so the cors middleware can answer the CORS preflight (see
  // blog-cms.wasp.ts); cors handles OPTIONS before we get here — reject any
  // other non-POST method.
  if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
  const user = context.user;
  if (!user) throw new HttpError(401);

  const { postId, prompt } = ensureArgsSchemaOrThrowHttpError(
    inputSchema,
    req.body,
  );

  const post = await context.entities.Post.findUnique({
    where: { id: postId },
    include: { author: true },
  });
  if (!post) throw new HttpError(404, "Post not found.");
  assertCanEdit(post, user);

  await enforceRateLimit(context.entities, user.id);
  const subscribed = isSubscribed(user);
  // Pre-authorize the worst-case token cost before opening the stream; settled
  // to the real usage on success, fully refunded if generation fails.
  const hold = maxHold(DEFAULT_MAX_USAGE);
  if (!subscribed) {
    await authorizeHold(context.entities, user.id, hold);
  }

  // --- Phase 2: commit to SSE. From here we never throw to Express (headers
  // are already sent); errors are reported as an `error` event on the stream.
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    // Disable proxy buffering so deltas reach the browser immediately.
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();

  const flush = () => (res as { flush?: () => void }).flush?.();

  // Abort the model call if the client navigates away / closes the tab.
  const controller = new AbortController();
  let finished = false;
  req.on("close", () => {
    if (!finished) controller.abort();
  });

  try {
    // RAG: retrieve the author's own knowledge-base material relevant to the
    // brief and inject it into the write prompt. Scoped to this user, best-effort
    // (a KB/embedding hiccup returns an empty block and we generate un-augmented
    // rather than failing). No-op when the KB isn't configured.
    const { block: referenceBlock, hits } = await retrieveContext(
      prompt,
      user.id,
    );
    if (hits.length > 0) {
      // Tell the client which sources grounded the article (nice for the UI and
      // makes the RAG hop observable).
      res.write(
        sseFrame({
          type: "sources",
          sources: hits.map((h) => ({ title: h.title, score: h.score })),
        }),
      );
      flush();
    }

    // The agent streams the article for live display and returns the parsed SEO
    // metadata trailer (excerpt / tags / meta fields) — one call, no separate
    // SEO step. `meta` is null if the model didn't emit a valid trailer, in
    // which case we persist just the article.
    const { article, meta, usage } = await streamWriteAgent(
      prompt,
      (delta) => {
        res.write(sseFrame({ type: "delta", text: delta }));
        flush();
      },
      controller.signal,
      referenceBlock,
    );

    const { title, body } = splitTitleBody(article);
    const data: Prisma.PostUpdateInput = {
      title,
      body,
      status: PostStatus.DRAFT,
    };
    if (meta) {
      data.excerpt = meta.excerpt;
      data.metaTitle = meta.metaTitle;
      data.metaDescription = meta.metaDescription;
      data.keywords = meta.keywords.join(", ");
      // Replace any existing tags with the freshly generated set. Build the
      // connectOrCreate list through the de-duping helper so duplicate or
      // slug-colliding tag names (common with non-ASCII tags) can't abort the
      // whole persist on Tag.slug's unique index.
      data.tags = { set: [], connectOrCreate: tagsConnectOrCreate(meta.tags) };
    }

    // Resolve-then-write, retrying on the unique-slug race (see isSlugConflict).
    let updated: Post | null = null;
    for (let attempt = 0; attempt < SLUG_RETRY_ATTEMPTS; attempt++) {
      // First attempt uses the clean title; middle attempts append a short random
      // discriminator so two racing writers can't keep colliding on the suffix;
      // the FINAL attempt appends this post's id, which is globally unique (and
      // excluded from the collision read on itself), so the write can never trip
      // the constraint — the retry loop is guaranteed to terminate with success.
      const desired =
        attempt === 0
          ? title
          : attempt < SLUG_RETRY_ATTEMPTS - 1
            ? `${title}-${nanoid(6)}`
            : `${title}-${post.id}`;
      const slug = await resolveSlug(context.entities.Post, desired, post.id);
      try {
        updated = await context.entities.Post.update({
          where: { id: post.id },
          data: { ...data, slug },
        });
        break;
      } catch (err) {
        // Log the exact values so a recurring collision is diagnosable rather
        // than mysterious (see the historical slug-race investigation).
        console.error(
          `[generateStream] slug persist attempt ${attempt} failed ` +
            `(desired=${JSON.stringify(desired)}, resolved=${JSON.stringify(slug)}, ` +
            `conflict=${isSlugConflict(err)}):`,
          err,
        );
        if (isSlugConflict(err) && attempt < SLUG_RETRY_ATTEMPTS - 1) continue;
        throw err;
      }
    }
    if (!updated) throw new HttpError(500, "Failed to persist a unique slug.");

    const cost = priceUsage(usage);
    if (!subscribed) {
      await settleHold(context.entities, user.id, hold, cost);
    }
    await logCall(context.entities, user.id, "write", usage, cost, "ok");

    finished = true;
    res.write(
      sseFrame({
        type: "done",
        post: { id: updated.id, title: updated.title, slug: updated.slug },
      }),
    );
    res.end();
  } catch (err) {
    // Surface the real cause on the server console — SSE swallows it into an
    // `error` event otherwise, making failures invisible in the logs.
    console.error("[generateStream] failed:", err);
    // Roll back the balance hold and record the failed attempt, mirroring the
    // blocking guard's failure path.
    if (!subscribed) await refundHold(context.entities, user.id, hold);
    await logCall(
      context.entities,
      user.id,
      "write",
      undefined,
      new Prisma.Decimal(0),
      "error",
    );

    finished = true;
    const message =
      err instanceof Error ? err.message : "Generation failed. Please retry.";
    res.write(sseFrame({ type: "error", message }));
    res.end();
  }
};
