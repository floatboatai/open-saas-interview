export const AI_GENERATE_SCHEDULE_MODEL = "gpt-3.5-turbo";
export const AI_OPTIMIZE_PROMPT_MODEL = "gpt-3.5-turbo";
export const AI_GENERATE_HTML_ANIMATION_MODEL = "gpt-3.5-turbo";

export type AiTokenUsage = {
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
};

type ModelPricing = {
  inputUsdPerMillionTokens: number;
  outputUsdPerMillionTokens: number;
};

// Local estimate for demo accounting. Update this table when changing models
// or when provider pricing changes.
const MODEL_PRICING: Record<string, ModelPricing> = {
  "gpt-3.5-turbo": {
    inputUsdPerMillionTokens: 0.5,
    outputUsdPerMillionTokens: 1.5,
  },
};

export function estimateOpenAiChatCompletionCostCents({
  model,
  promptTokens,
  completionTokens,
}: AiTokenUsage & { model: string }): number | null {
  const pricing = MODEL_PRICING[model];
  if (
    !pricing ||
    promptTokens === undefined ||
    promptTokens === null ||
    completionTokens === undefined ||
    completionTokens === null
  ) {
    return null;
  }

  const inputCostUsd =
    (promptTokens / 1_000_000) * pricing.inputUsdPerMillionTokens;
  const outputCostUsd =
    (completionTokens / 1_000_000) * pricing.outputUsdPerMillionTokens;

  return (inputCostUsd + outputCostUsd) * 100;
}
