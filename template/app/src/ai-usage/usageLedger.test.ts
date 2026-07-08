import { describe, expect, it } from "vitest";
import { AI_PROVIDER_OPENAI } from "./usagePolicy";
import { buildAiCallSuccessUpdate } from "./usageUpdates";

describe("AI usage ledger", () => {
  it("builds auditable success updates with provider tracing and duration", () => {
    const completedAt = new Date("2026-07-08T06:00:00.000Z");

    expect(
      buildAiCallSuccessUpdate({
        model: "gpt-3.5-turbo",
        provider: AI_PROVIDER_OPENAI,
        providerRequestId: "chatcmpl_123",
        tokenUsage: {
          promptTokens: 1000,
          completionTokens: 2000,
          totalTokens: 3000,
        },
        gptResponseId: "response-1",
        completedAt,
        durationMs: 1250,
      }),
    ).toMatchObject({
      status: "succeeded",
      provider: AI_PROVIDER_OPENAI,
      providerRequestId: "chatcmpl_123",
      completedAt,
      durationMs: 1250,
      model: "gpt-3.5-turbo",
      promptTokens: 1000,
      completionTokens: 2000,
      totalTokens: 3000,
      estimatedCostCents: 0.35,
      errorMessage: null,
      gptResponse: {
        connect: {
          id: "response-1",
        },
      },
    });
  });
});
