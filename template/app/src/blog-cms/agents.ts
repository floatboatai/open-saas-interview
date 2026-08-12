import OpenAI from "openai";
import { env } from "wasp/server";
import * as z from "zod";
import type { AiRunResult, AiUsage } from "./aiGuard";

// The two content-pipeline agents: a streaming write agent that produces the
// article and its SEO metadata in one call, and a review agent that gates
// publishing. Each is a single LLM call (no multi-turn tool loop) —
// deterministic to reason about, cheap, and easy to test/replace. They are pure
// w.r.t. the DB: they take inputs and return output + token usage; persistence
// lives in operations.ts (blocking) and streamGenerate.ts (streaming).

// Reuses the demo-ai-app's OpenAI config (OPENAI_API_KEY / OPENAI_BASE_URL).
// A full-article generation legitimately takes ~20-40s, so we cap the request
// at 90s and disable retries: without these the SDK waits up to its 10-minute
// default and silently retries, which surfaces to the user as an indefinite
// "hang". On timeout the SDK throws, and withAiGuard refunds the credit,
// releases the idempotency key, and logs the failure.
const REQUEST_TIMEOUT_MS = 90_000;
const openAi = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  baseURL: env.OPENAI_BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  maxRetries: 1,
});
// Public model by default; override via OPENAI_MODEL to match a custom
// deployment (kept in sync with demo-ai-app's config).
const MODEL = env.OPENAI_MODEL ?? "gpt-4o-mini";
// Bounds output length (and thus latency/cost). We use the newer
// `max_completion_tokens` field so GPT-5-family / Azure deployments work too.
const MAX_COMPLETION_TOKENS = 4096;
// gpt-5 / o-series are reasoning models: their hidden reasoning tokens count
// against max_completion_tokens AND dominate latency. Neither of these calls (a
// checklist review, a format-constrained article) needs deep reasoning, so we
// ask for a low effort. In testing this cut the review call from ~16s to ~7s,
// keeping submit-for-review well under REQUEST_TIMEOUT_MS even for long
// articles — heavy default reasoning on a long body could otherwise blow past
// the 90s timeout (+1 retry) and surface as an indefinite "hang". Non-reasoning
// models (e.g. gpt-4o-mini) reject the field, so we only send it when the model
// name looks like a reasoner.
const isReasoningModel = /^(gpt-5|o\d)/i.test(MODEL);
const REASONING_EFFORT = "low" as const;

// Providers report cached prompt tokens under different keys: OpenAI nests it as
// `usage.prompt_tokens_details.cached_tokens`, DeepSeek exposes a flat
// `usage.prompt_cache_hit_tokens`. Read both defensively; when neither is
// present we return 0, so the guard bills all input at the cache-miss rate
// (never undercharging).
function readCachedInputTokens(usage: unknown): number {
  const u = usage as {
    prompt_cache_hit_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  } | null | undefined;
  return (
    u?.prompt_cache_hit_tokens ?? u?.prompt_tokens_details?.cached_tokens ?? 0
  );
}

// --- Output schemas --------------------------------------------------------
// The write agent produces the article AND its SEO metadata in a single call —
// there is no separate SEO extraction step. `generatedMetaSchema` is the
// structured trailer the streaming agent appends after the Markdown body.
export const generatedMetaSchema = z.object({
  excerpt: z.string(),
  tags: z.array(z.string()),
  metaTitle: z.string(),
  metaDescription: z.string(),
  keywords: z.array(z.string()),
});

export const reviewIssueSchema = z.object({
  field: z.string(),
  severity: z.enum(["error", "warning", "info"]),
  message: z.string(),
  suggestion: z.string(),
});

export const reviewAgentSchema = z.object({
  passed: z.boolean(),
  score: z.number().int().min(0).max(100),
  issues: z.array(reviewIssueSchema),
  summary: z.string(),
});

export type GeneratedMeta = z.infer<typeof generatedMetaSchema>;
export type ReviewAgentOutput = z.infer<typeof reviewAgentSchema>;

// --- Generic structured call ----------------------------------------------
// Forces the model to answer through a single function tool whose parameters
// are the given zod schema (same technique as demo-ai-app), then validates the
// arguments with the schema so callers get a typed, trustworthy object.
async function callStructured<T>(opts: {
  system: string;
  user: string;
  toolName: string;
  toolDescription: string;
  schema: z.ZodType<T>;
}): Promise<AiRunResult<T>> {
  const completion = await openAi.chat.completions.create({
    model: MODEL,
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content: opts.user },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: opts.toolName,
          description: opts.toolDescription,
          parameters: z.toJSONSchema(opts.schema),
        },
      },
    ],
    tool_choice: { type: "function", function: { name: opts.toolName } },
    temperature: 1,
    max_completion_tokens: MAX_COMPLETION_TOKENS,
    reasoning_effort: isReasoningModel ? REASONING_EFFORT : undefined,
  });

  const raw = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;
  if (raw === undefined) {
    throw new Error("AI response did not include the expected structured output");
  }

  return {
    data: opts.schema.parse(JSON.parse(raw)),
    usage: {
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
      cachedInputTokens: readCachedInputTokens(completion.usage),
    },
  };
}

// --- Agent 1 (streaming): writing + SEO ------------------------------------
// The single content-generation agent. It streams a plain-Markdown article for
// the live editor experience (a forced tool-call can't be used here — tool-call
// args stream as half-built JSON, which is ugly to render live), then appends a
// structured metadata trailer after a `<<<METADATA>>>` marker. The server
// forwards only the article portion to the browser (the trailer is suppressed)
// and parses the JSON for excerpt / tags / SEO fields — so one call produces
// everything, and there is no separate SEO extraction step.
const METADATA_MARKER = "<<<METADATA>>>";

const STREAM_WRITE_SYSTEM =
  "You are an expert blog writer and SEO copywriter. Given a short brief (a " +
  "few sentences), produce a complete blog post AND its SEO metadata.\n\n" +
  "Follow this OUTPUT FORMAT exactly:\n" +
  "1. The VERY FIRST line MUST be the title as a single H1 (`# Title`).\n" +
  "2. Then write the article body in Markdown: at least two H2 sections, a " +
  "natural engaging tone, and at least one link. Do NOT repeat the H1 in the body.\n" +
  `3. After the article, output a line containing exactly \`${METADATA_MARKER}\` and nothing else.\n` +
  "4. On the following line output a single-line minified JSON object (no code " +
  "fences, no commentary) with exactly these keys:\n" +
  '   "excerpt": a 1-2 sentence plain-text summary;\n' +
  '   "tags": array of 2-5 short lowercase topic tags;\n' +
  '   "metaTitle": SEO title, at most 60 characters;\n' +
  '   "metaDescription": SEO description between 50 and 160 characters;\n' +
  '   "keywords": array of 3-8 SEO keywords.\n' +
  "Output nothing after the JSON object.";

// When the author has a knowledge base, we prepend retrieved reference material
// to the brief. This extra system line tells the model to actually use it (and
// cite it) rather than ignore it in favour of its own priors.
const RAG_SYSTEM_ADDENDUM =
  "\n\nIf reference material is provided with the brief, PREFER its facts, " +
  "names, and terminology over your own assumptions, and cite the references " +
  "you rely on inline as [1], [2], etc.";

export async function streamWriteAgent(
  prompt: string,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
  // Optional RAG context block (from knowledge.retrieveContext). When non-empty
  // it's injected ahead of the brief and the system prompt is nudged to use it.
  referenceBlock?: string,
): Promise<{ article: string; meta: GeneratedMeta | null; usage?: AiUsage }> {
  const hasRefs = Boolean(referenceBlock && referenceBlock.trim());
  const system = hasRefs
    ? STREAM_WRITE_SYSTEM + RAG_SYSTEM_ADDENDUM
    : STREAM_WRITE_SYSTEM;
  const userContent = hasRefs
    ? `${referenceBlock}\n\nBrief:\n${prompt}\n\nWrite the full article now.`
    : `Brief:\n${prompt}\n\nWrite the full article now.`;

  const stream = await openAi.chat.completions.create(
    {
      model: MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: userContent },
      ],
      temperature: 1,
      max_completion_tokens: MAX_COMPLETION_TOKENS,
      reasoning_effort: isReasoningModel ? REASONING_EFFORT : undefined,
      stream: true,
      stream_options: { include_usage: true },
    },
    { signal },
  );

  let full = "";
  let forwarded = 0;
  let usage: AiUsage | undefined;

  // Forward only the article text (everything before the metadata marker). While
  // the marker hasn't appeared we hold back a marker-length tail so a partial
  // marker never flashes into the editor; on the final flush we release it.
  const flushVisible = (isFinal: boolean) => {
    const markerIdx = full.indexOf(METADATA_MARKER);
    const visibleEnd =
      markerIdx !== -1
        ? markerIdx
        : isFinal
          ? full.length
          : Math.max(forwarded, full.length - METADATA_MARKER.length);
    if (visibleEnd > forwarded) {
      onDelta(full.slice(forwarded, visibleEnd));
      forwarded = visibleEnd;
    }
  };

  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content ?? "";
    if (delta) {
      full += delta;
      flushVisible(false);
    }
    // The usage chunk arrives last (choices is empty on it).
    if (chunk.usage) {
      usage = {
        promptTokens: chunk.usage.prompt_tokens ?? 0,
        completionTokens: chunk.usage.completion_tokens ?? 0,
        cachedInputTokens: readCachedInputTokens(chunk.usage),
      };
    }
  }
  flushVisible(true);

  const markerIdx = full.indexOf(METADATA_MARKER);
  const article = (markerIdx === -1 ? full : full.slice(0, markerIdx)).trim();
  const meta =
    markerIdx === -1
      ? null
      : parseMetaTrailer(full.slice(markerIdx + METADATA_MARKER.length));
  return { article, meta, usage };
}

// Best-effort parse of the JSON metadata trailer. Tolerates stray code fences or
// surrounding prose; returns null if nothing valid is found so the caller can
// fall back to persisting just the article.
function parseMetaTrailer(raw: string): GeneratedMeta | null {
  const cleaned = raw
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();
  const candidates = [cleaned, cleaned.match(/\{[\s\S]*\}/)?.[0] ?? ""];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return generatedMetaSchema.parse(JSON.parse(candidate));
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

// Splits the streamed Markdown into a title (first H1) and the remaining body.
// Falls back gracefully if the model omitted the leading H1.
export function splitTitleBody(markdown: string): {
  title: string;
  body: string;
} {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const idx = lines.findIndex((line) => /^#\s+\S/.test(line.trim()));
  if (idx === -1) {
    return { title: "Untitled post", body: markdown.trim() };
  }
  const title = lines[idx].trim().replace(/^#\s+/, "").trim();
  const body = lines.slice(idx + 1).join("\n").trim();
  return { title: title || "Untitled post", body };
}

// --- Agent 2: review / SEO quality check -----------------------------------
export function runReviewAgent(input: {
  title: string;
  body: string;
  metaTitle?: string | null;
  metaDescription?: string | null;
  keywords?: string | null;
}): Promise<AiRunResult<ReviewAgentOutput>> {
  return callStructured({
    system:
      "You are a meticulous blog SEO quality reviewer. Check the article " +
      "against this checklist and decide whether it may be published:\n" +
      "- Title present, 20-60 chars\n" +
      "- metaDescription present, 50-160 chars\n" +
      "- Body has exactly one H1 and at least two H2 sections\n" +
      "- Every image has alt text\n" +
      "- At least one internal or external link\n" +
      "- Keywords present and relevant\n" +
      "Set passed=true ONLY if there are no 'error'-severity issues. Give a " +
      "score 0-100. For every problem, add an issue with field, severity " +
      "(error|warning|info), a message, and a concrete fix suggestion.",
    user:
      `Title: ${input.title}\n` +
      `metaTitle: ${input.metaTitle ?? "(none)"}\n` +
      `metaDescription: ${input.metaDescription ?? "(none)"}\n` +
      `keywords: ${input.keywords ?? "(none)"}\n\n` +
      `Body (Markdown):\n${input.body}`,
    toolName: "saveReview",
    toolDescription: "Save the review verdict, score, and list of issues.",
    schema: reviewAgentSchema,
  });
}
