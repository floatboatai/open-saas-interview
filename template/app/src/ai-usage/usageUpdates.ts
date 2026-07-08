import {
  AI_CALL_STATUS,
  type AiTokenUsage,
  estimateOpenAiChatCompletionCostCents,
} from "./usagePolicy";

export function buildAiCallSuccessUpdate({
  model,
  provider,
  providerRequestId,
  tokenUsage,
  gptResponseId,
  completedAt,
  durationMs,
}: {
  model: string;
  provider: string;
  providerRequestId?: string | null;
  tokenUsage: AiTokenUsage;
  gptResponseId: string;
  completedAt: Date;
  durationMs: number;
}) {
  return {
    status: AI_CALL_STATUS.Succeeded,
    provider,
    providerRequestId,
    model,
    promptTokens: tokenUsage.promptTokens,
    completionTokens: tokenUsage.completionTokens,
    totalTokens: tokenUsage.totalTokens,
    estimatedCostCents: estimateOpenAiChatCompletionCostCents({
      model,
      ...tokenUsage,
    }),
    completedAt,
    durationMs,
    gptResponse: {
      connect: {
        id: gptResponseId,
      },
    },
    errorMessage: null,
  };
}

export function calculateDurationMs(
  startedAt: Date | number,
  completedAt: Date,
) {
  const startedAtMs =
    typeof startedAt === "number" ? startedAt : startedAt.getTime();
  return Math.max(0, completedAt.getTime() - startedAtMs);
}
