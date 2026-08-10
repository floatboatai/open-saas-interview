import type { OpenAI } from "openai";
import { prisma } from "wasp/server";
import type { AIAuditLog } from "wasp/entities";

// Token pricing per 1M tokens (OpenAI standard pricing)
const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  "gpt-3.5-turbo": { input: 0.5, output: 1.5 },
  "gpt-4": { input: 30.0, output: 60.0 },
  "gpt-4-turbo": { input: 10.0, output: 30.0 },
  "gpt-4o": { input: 2.5, output: 10.0 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
};

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AuditLogParams {
  userId: string;
  operation: string;
  model?: string;
  tokenUsage?: TokenUsage;
  idempotencyKey?: string;
  status?: string;
  ip?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
}

const DEFAULT_PRICING = { input: 0.5, output: 1.5 }; // fallback to gpt-3.5-turbo pricing

/**
 * Estimate cost in USD based on model and token usage.
 */
export function estimateCost(
  model: string | undefined | null,
  promptTokens: number,
  completionTokens: number,
): number {
  const pricing = MODEL_PRICING[model || ""] || DEFAULT_PRICING;
  const inputCost = (promptTokens / 1_000_000) * pricing.input;
  const outputCost = (completionTokens / 1_000_000) * pricing.output;
  return Math.round((inputCost + outputCost) * 1e6) / 1e6; // round to 6 decimal places
}

/**
 * Extract token usage from OpenAI completion response.
 * Returns null if usage data is not available.
 */
export function extractTokenUsage(
  completion: OpenAI.Chat.Completions.ChatCompletion,
): TokenUsage | null {
  const usage = completion.usage;
  if (!usage) return null;

  return {
    promptTokens: usage.prompt_tokens,
    completionTokens: usage.completion_tokens,
    totalTokens: usage.total_tokens,
  };
}

/**
 * Check if a request with the given idempotency key has already been processed.
 * Returns the existing audit log entry if found, or null.
 */
export async function checkIdempotency(
  idempotencyKey: string,
): Promise<AIAuditLog | null> {
  if (!idempotencyKey) return null;

  const existing = await prisma.aIAuditLog.findUnique({
    where: { idempotencyKey },
  });

  return existing || null;
}

/**
 * Create an AI audit log entry. Handles idempotency key conflicts (another
 * concurrent request with the same key won the race). In that case, returns
 * the existing entry silently.
 */
export async function createAuditLog(
  params: AuditLogParams,
): Promise<AIAuditLog> {
  const {
    userId,
    operation,
    model,
    tokenUsage,
    idempotencyKey,
    status = "success",
    ip,
    userAgent,
    metadata,
  } = params;

  const estimatedCostValue =
    tokenUsage && model
      ? estimateCost(model, tokenUsage.promptTokens, tokenUsage.completionTokens)
      : undefined;

  try {
    return await prisma.aIAuditLog.create({
      data: {
        userId,
        operation,
        model: model || null,
        promptTokens: tokenUsage?.promptTokens || null,
        completionTokens: tokenUsage?.completionTokens || null,
        estimatedCost: estimatedCostValue || null,
        idempotencyKey: idempotencyKey || null,
        status,
        ip: ip || null,
        userAgent: userAgent || null,
        metadata: metadata ? JSON.stringify(metadata) : null,
      },
    });
  } catch (err: unknown) {
    // If idempotency key conflict, another request already processed this.
    // Look up the existing record and return it.
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code: string }).code === "P2002" &&
      idempotencyKey
    ) {
      const existing = await prisma.aIAuditLog.findUnique({
        where: { idempotencyKey },
      });
      if (existing) return existing;
    }
    throw err;
  }
}

/**
 * Get token pricing for a model (for display purposes).
 */
export function getModelPricing(model: string): {
  input: number;
  output: number;
} {
  return MODEL_PRICING[model] || DEFAULT_PRICING;
}
