import {
  AI_INPUT_PRICE_TENTHS_MICRO_USD,
  AI_INPUT_TOKEN_LIMIT,
  AI_OUTPUT_PRICE_TENTHS_MICRO_USD,
  AI_OUTPUT_TOKEN_LIMIT,
  AI_PRICING_VERSION,
  AI_QUOTE_SAFETY_PERCENT,
} from "./constants";

export type AiTokenUsage = {
  inputTokens: number;
  outputTokens: number;
};

export type AiCostQuote = {
  pricingVersion: string;
  inputTokenLimit: number;
  outputTokenLimit: number;
  reservedMicroUsd: bigint;
};

function ceilDivide(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function assertTokenCount(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative safe integer`);
  }
}

export function calculateActualCostMicroUsd({
  inputTokens,
  outputTokens,
}: AiTokenUsage): bigint {
  assertTokenCount(inputTokens, "inputTokens");
  assertTokenCount(outputTokens, "outputTokens");

  const tenthsOfMicroUsd =
    BigInt(inputTokens) * AI_INPUT_PRICE_TENTHS_MICRO_USD +
    BigInt(outputTokens) * AI_OUTPUT_PRICE_TENTHS_MICRO_USD;
  return ceilDivide(tenthsOfMicroUsd, 10n);
}

export function quoteGenerateGptResponse(): AiCostQuote {
  const hardCapCost = calculateActualCostMicroUsd({
    inputTokens: AI_INPUT_TOKEN_LIMIT,
    outputTokens: AI_OUTPUT_TOKEN_LIMIT,
  });

  return {
    pricingVersion: AI_PRICING_VERSION,
    inputTokenLimit: AI_INPUT_TOKEN_LIMIT,
    outputTokenLimit: AI_OUTPUT_TOKEN_LIMIT,
    reservedMicroUsd: ceilDivide(hardCapCost * AI_QUOTE_SAFETY_PERCENT, 100n),
  };
}
