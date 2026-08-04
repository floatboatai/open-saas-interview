import OpenAI from "openai";
import type { AiTokenUsage } from "./cost";

export type ProviderFailureKind = "definitive" | "billed" | "ambiguous";

export class AiProviderError extends Error {
  constructor(
    message: string,
    public readonly kind: ProviderFailureKind,
    public readonly code: string,
    public readonly providerRequestId?: string,
    public readonly usage?: AiTokenUsage,
    public readonly latencyMs?: number,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

export function classifyOpenAiError(error: unknown): ProviderFailureKind {
  if (error instanceof OpenAI.APIError) {
    // Authentication and request-validation failures are rejected before model work.
    // Rate limiting is deliberately ambiguous because billing guarantees can vary.
    if ([400, 401, 403, 404, 422].includes(error.status ?? 0)) {
      return "definitive";
    }
  }
  return "ambiguous";
}
