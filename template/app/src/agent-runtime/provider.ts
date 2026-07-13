import OpenAI from "openai";
import * as z from "zod";
import { AgentRuntimeError } from "./types";

export type AiProviderRequest<T> = {
  model: string;
  schemaName: string;
  schema: z.ZodType<T>;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs: number;
  signal?: AbortSignal;
};

export type AiProviderResult<T> = {
  data: T;
  rawResponse: string;
  providerRequestId?: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
};

// AiProvider isolates the workflow from a specific model SDK.
export interface AiProvider {
  /** Invokes a model and validates its structured response. */
  invokeStructured<T>(
    request: AiProviderRequest<T>,
  ): Promise<AiProviderResult<T>>;
}

// OpenAiProvider implements structured generation with the OpenAI SDK.
export class OpenAiProvider implements AiProvider {
  /** Creates a provider backed by one configured OpenAI client. */
  constructor(private readonly client: OpenAI) {}

  /** Calls OpenAI with JSON Schema output and maps provider failures. */
  async invokeStructured<T>(
    request: AiProviderRequest<T>,
  ): Promise<AiProviderResult<T>> {
    const signal = request.signal
      ? AbortSignal.any([
          request.signal,
          AbortSignal.timeout(request.timeoutMs),
        ])
      : AbortSignal.timeout(request.timeoutMs);

    try {
      const completion = await this.client.chat.completions.create(
        {
          model: request.model,
          messages: [
            { role: "system", content: request.systemPrompt },
            { role: "user", content: request.userPrompt },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: request.schemaName,
              strict: true,
              schema: z.toJSONSchema(request.schema),
            },
          },
          temperature: 0.4,
        },
        { signal },
      );
      const rawResponse = completion.choices[0]?.message.content;
      if (!rawResponse) {
        throw new AgentRuntimeError(
          "The model returned an empty structured response",
          "STRUCTURE",
          false,
          "EMPTY_RESPONSE",
        );
      }
      const parsed = request.schema.safeParse(JSON.parse(rawResponse));
      if (!parsed.success) {
        throw new AgentRuntimeError(
          parsed.error.issues.map((issue) => issue.message).join("; "),
          "STRUCTURE",
          false,
          "SCHEMA_VALIDATION_FAILED",
        );
      }

      return {
        data: parsed.data,
        rawResponse,
        providerRequestId: completion._request_id ?? undefined,
        usage: {
          inputTokens: completion.usage?.prompt_tokens ?? 0,
          outputTokens: completion.usage?.completion_tokens ?? 0,
        },
      };
    } catch (error) {
      throw mapOpenAiError(error, signal.aborted);
    }
  }
}

// FakeAiProvider provides deterministic responses for unit and CI tests.
export class FakeAiProvider implements AiProvider {
  private invocationCount = 0;

  /** Creates a fake provider whose handler controls every invocation. */
  constructor(
    private readonly handler: <T>(
      request: AiProviderRequest<T>,
      invocation: number,
    ) => Promise<AiProviderResult<T>>,
  ) {}

  /** Delegates to the injected deterministic test handler. */
  async invokeStructured<T>(
    request: AiProviderRequest<T>,
  ): Promise<AiProviderResult<T>> {
    this.invocationCount += 1;
    return this.handler(request, this.invocationCount);
  }
}

/** Creates deterministic structured responses for CI and local end-to-end tests. */
export function createDeterministicFakeProvider(): AiProvider {
  return new FakeAiProvider(async (request, invocation) => {
    const payload = buildDeterministicPayload(
      request.schemaName,
      request.userPrompt,
    );
    const data = request.schema.parse(payload);
    return {
      data,
      rawResponse: JSON.stringify(data),
      providerRequestId: `fake-${request.schemaName}-${invocation}`,
      usage: { inputTokens: 120, outputTokens: 240 },
    };
  });
}

/** Builds one safe payload for each fixed workflow schema. */
function buildDeterministicPayload(
  schemaName: string,
  userPrompt: string,
): unknown {
  if (schemaName === "prompt_optimization") {
    return {
      score: 88,
      rewrittenPrompt: `${userPrompt.slice(
        0,
        7_500,
      )} Use a calm loop, responsive sizing, and reduced-motion support.`,
      missingConstraints: ["Responsive sizing", "Reduced-motion behavior"],
      rationale:
        "Added explicit motion, accessibility, and self-contained output constraints.",
    };
  }
  if (schemaName === "animation_revision") {
    return {
      title: "Blue Slow Pulse Loader",
      html: '<main class="stage" role="img" aria-label="Animated blue loading indicator"><div class="pulse"></div><p>Refining animation</p></main>',
      css: ".stage{min-height:100vh;display:grid;place-content:center;gap:18px;text-align:center;background:#f8fafc;color:#172554;font-family:system-ui}.pulse{width:96px;height:96px;margin:auto;border:8px solid #2563eb;border-radius:50%;box-shadow:0 0 24px #60a5fa;animation:pulse 2.8s ease-in-out infinite}@keyframes pulse{50%{transform:scale(.72);opacity:.45}}@media(prefers-reduced-motion:reduce){.pulse{animation:none}}",
      javascript: "",
      explanation:
        "A slower blue revision that preserves the original loader structure and accessibility fallback.",
      warnings: [],
    };
  }
  return {
    title: "Neon Pulse Loader",
    html: '<main class="stage" role="img" aria-label="Animated neon loading indicator"><div class="pulse"></div><p>Generating animation</p></main>',
    css: ".stage{min-height:100vh;display:grid;place-content:center;gap:18px;text-align:center;background:#07111f;color:#e8f7ff;font-family:system-ui}.pulse{width:96px;height:96px;margin:auto;border:8px solid #22d3ee;border-radius:50%;box-shadow:0 0 32px #22d3ee;animation:pulse 1.4s ease-in-out infinite}@keyframes pulse{50%{transform:scale(.72);opacity:.45}}@media(prefers-reduced-motion:reduce){.pulse{animation:none}}",
    javascript: "",
    explanation:
      "A self-contained neon pulse loader with a reduced-motion fallback.",
    warnings: [],
  };
}

/** Converts SDK and abort errors into the runtime's stable error taxonomy. */
function mapOpenAiError(error: unknown, signalAborted: boolean): Error {
  if (error instanceof AgentRuntimeError) return error;
  if (
    signalAborted ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    return new AgentRuntimeError(
      "The model request timed out or was cancelled",
      "TIMEOUT",
      true,
      "PROVIDER_TIMEOUT",
    );
  }
  if (error instanceof OpenAI.RateLimitError) {
    return new AgentRuntimeError(
      "The model provider rate limited the request",
      "RATE_LIMIT",
      true,
      String(error.status),
    );
  }
  if (
    error instanceof OpenAI.APIConnectionError ||
    (error instanceof OpenAI.APIError && (error.status ?? 0) >= 500)
  ) {
    return new AgentRuntimeError(
      "The model provider is temporarily unavailable",
      "PROVIDER_TRANSIENT",
      true,
      error instanceof OpenAI.APIError ? String(error.status) : undefined,
    );
  }
  return new AgentRuntimeError(
    error instanceof Error ? error.message : "Unknown model provider error",
    "UNKNOWN",
    false,
  );
}
