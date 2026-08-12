import { Prisma } from "@prisma/client";
import { env, HttpError } from "wasp/server";
import { type ChatCompletionsProxy } from "wasp/server/api";
import {
  authorizeHold,
  DEFAULT_MAX_USAGE,
  enforceRateLimit,
  logCall,
  maxHold,
  priceUsage,
  refundHold,
  settleHold,
  type AiUsage,
  type MaxUsage,
} from "./aiGuard";
import { hashApiKey } from "./apiKeyUtils";
import { isSubscribed } from "./operations";

// OpenAI-compatible LLM gateway. Exposes `POST /v1/chat/completions` so any
// OpenAI client (or `curl`) can point its base URL here, authenticate with a
// `sk-blogcms-...` key (see apiKeys.ts), and have the request forwarded to the
// real upstream — while we meter tokens and bill the key's owner through the
// exact same cost/abuse guard the blog agents use:
//
//   Bearer key -> resolve owner -> rate limit -> hold balance
//     -> forward to upstream (stream or blocking, passed through verbatim)
//     -> settle hold to real token cost + log usage
//   (on upstream/stream failure or client disconnect: refund hold, log)
//
// Only the request/response *shape* is OpenAI's; billing uses our own ¥ token
// pricing (aiGuard.priceUsage), independent of what the upstream charges.

// Where we forward to. Defaults to public OpenAI; override with OPENAI_BASE_URL
// (same var the agents use) to proxy an Azure / DeepSeek / self-hosted endpoint.
const UPSTREAM_BASE = (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(
  /\/+$/,
  "",
);
const UPSTREAM_URL = `${UPSTREAM_BASE}/chat/completions`;

// Pull token usage out of an OpenAI usage object, tolerating both the OpenAI
// (`prompt_tokens_details.cached_tokens`) and DeepSeek (`prompt_cache_hit_tokens`)
// cache fields.
function readUsage(usage: unknown): AiUsage | undefined {
  const u = usage as
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_cache_hit_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      }
    | null
    | undefined;
  if (!u) return undefined;
  return {
    promptTokens: u.prompt_tokens ?? 0,
    completionTokens: u.completion_tokens ?? 0,
    cachedInputTokens:
      u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0,
  };
}

// Size the pre-auth hold from the request's own output cap when present, so a
// caller asking for a big completion reserves enough balance up front. Input is
// bounded generously by the default; the unused hold is refunded at settle.
function holdForRequest(body: {
  max_tokens?: unknown;
  max_completion_tokens?: unknown;
}): MaxUsage {
  const requested = Number(
    body.max_completion_tokens ?? body.max_tokens ?? Number.NaN,
  );
  const completionTokens =
    Number.isFinite(requested) && requested > 0
      ? Math.max(DEFAULT_MAX_USAGE.completionTokens, requested)
      : DEFAULT_MAX_USAGE.completionTokens;
  return { promptTokens: DEFAULT_MAX_USAGE.promptTokens, completionTokens };
}

export const chatCompletionsProxy: ChatCompletionsProxy = async (
  req,
  res,
  context,
) => {
  // Registered as "ALL" so the cors middleware can answer the CORS preflight
  // (see blog-cms.wasp.ts); reject any non-POST that slips through.
  if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");

  // --- 1) Authenticate via `Authorization: Bearer sk-...`. This route is NOT
  // Wasp-session auth'd; the API key IS the credential.
  const header = String(req.headers["authorization"] ?? "");
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) {
    throw new HttpError(401, "Missing bearer API key.");
  }
  const key = await context.entities.ApiKey.findUnique({
    where: { hash: hashApiKey(match[1].trim()) },
    include: { user: true },
  });
  if (!key || key.revoked) {
    throw new HttpError(401, "Invalid or revoked API key.");
  }
  const user = key.user;

  // --- 2) Validate the OpenAI request body.
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new HttpError(400, "Request body must include a non-empty `messages` array.");
  }
  const wantStream = body.stream === true;

  // Best-effort "last used" stamp for the dashboard; never block the call on it.
  await context.entities.ApiKey.update({
    where: { id: key.id },
    data: { lastUsedAt: new Date() },
  }).catch(() => undefined);

  // --- 3) Rate limit + pre-authorize the worst-case cost.
  await enforceRateLimit(context.entities, user.id);
  const subscribed = isSubscribed(user);
  const hold = maxHold(holdForRequest(body));
  if (!subscribed) {
    await authorizeHold(context.entities, user.id, hold);
  }

  // Settle (or refund) the hold exactly once, and always log the call.
  let finalized = false;
  const finalize = async (usage: AiUsage | undefined, status: "ok" | "error") => {
    if (finalized) return;
    finalized = true;
    const cost = status === "ok" ? priceUsage(usage) : new Prisma.Decimal(0);
    if (!subscribed) {
      if (status === "ok") await settleHold(context.entities, user.id, hold, cost);
      else await refundHold(context.entities, user.id, hold);
    }
    await logCall(context.entities, user.id, "proxy", usage, cost, status);
  };

  // Abort the upstream call if the client hangs up (matters most for streaming).
  const controller = new AbortController();
  let clientGone = false;
  req.on("close", () => {
    if (!finalized) {
      clientGone = true;
      controller.abort();
    }
  });

  // Force usage reporting on streamed responses so we can meter them; OpenAI
  // only emits the final usage chunk when `stream_options.include_usage` is set.
  const upstreamBody = wantStream
    ? {
        ...body,
        stream: true,
        stream_options: {
          ...((body.stream_options as object) ?? {}),
          include_usage: true,
        },
      }
    : body;

  let upstream: Response;
  try {
    upstream = await fetch(UPSTREAM_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify(upstreamBody),
      signal: controller.signal,
    });
  } catch (err) {
    await finalize(undefined, "error");
    if (clientGone) return; // client already gone; nothing to send
    throw new HttpError(502, "Upstream request failed.");
  }

  // --- 4a) Non-streaming: read the JSON, meter, and relay verbatim.
  if (!wantStream) {
    const text = await upstream.text();
    if (!upstream.ok) {
      await finalize(undefined, "error");
      res
        .status(upstream.status)
        .set("Content-Type", "application/json")
        .send(text);
      return;
    }
    let usage: AiUsage | undefined;
    try {
      usage = readUsage((JSON.parse(text) as { usage?: unknown }).usage);
    } catch {
      /* non-JSON success is unexpected; log with no usage */
    }
    await finalize(usage, "ok");
    res.status(200).set("Content-Type", "application/json").send(text);
    return;
  }

  // --- 4b) Streaming: pass the upstream SSE bytes straight through to the
  // client while sniffing the trailing usage chunk for billing.
  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => "");
    await finalize(undefined, "error");
    res
      .status(upstream.ok ? 502 : upstream.status)
      .set("Content-Type", "application/json")
      .send(text || JSON.stringify({ error: { message: "Upstream error." } }));
    return;
  }

  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();
  const flush = () => (res as { flush?: () => void }).flush?.();

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let sseBuf = "";
  let usage: AiUsage | undefined;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      res.write(chunk); // forward bytes unchanged
      flush();

      // Line-buffer to find the `data: {...}` frame that carries `usage`.
      sseBuf += chunk;
      let nl: number;
      while ((nl = sseBuf.indexOf("\n")) !== -1) {
        const line = sseBuf.slice(0, nl).trim();
        sseBuf = sseBuf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload) as { usage?: unknown };
          if (parsed.usage) usage = readUsage(parsed.usage);
        } catch {
          /* partial frame across chunks — ignore, next line completes it */
        }
      }
    }
    // Got the whole stream: bill the real usage (or 0 if the provider sent none).
    await finalize(usage, "ok");
    res.end();
  } catch (err) {
    // Client disconnect or mid-stream error. If we already captured usage,
    // charge for what was delivered; otherwise refund the whole hold.
    await finalize(usage, usage ? "ok" : "error");
    if (!clientGone) {
      res.write(
        `data: ${JSON.stringify({ error: { message: "Stream interrupted." } })}\n\n`,
      );
      res.end();
    }
  }
};
