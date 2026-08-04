import { describe, expect, it } from "vitest";
import {
  AI_INPUT_PRICE_TENTHS_MICRO_USD,
  AI_INPUT_TOKEN_LIMIT,
  AI_OUTPUT_PRICE_TENTHS_MICRO_USD,
  AI_OUTPUT_TOKEN_LIMIT,
  AI_QUOTE_SAFETY_PERCENT,
} from "./constants";
import { calculateActualCostMicroUsd, quoteGenerateGptResponse } from "./cost";

describe("calculateActualCostMicroUsd", () => {
  it("rounds fractional micro-dollars upward", () => {
    expect(
      calculateActualCostMicroUsd({ inputTokens: 1, outputTokens: 0 }),
    ).toBe(1n);
    expect(
      calculateActualCostMicroUsd({ inputTokens: 1, outputTokens: 1 }),
    ).toBe(2n);
    expect(
      calculateActualCostMicroUsd({ inputTokens: 2, outputTokens: 0 }),
    ).toBe(1n);
  });

  it("rejects negative, fractional, non-finite, and unsafe token counts", () => {
    for (const invalid of [
      -1,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() =>
        calculateActualCostMicroUsd({ inputTokens: invalid, outputTokens: 0 }),
      ).toThrow("inputTokens must be a non-negative safe integer");
      expect(() =>
        calculateActualCostMicroUsd({ inputTokens: 0, outputTokens: invalid }),
      ).toThrow("outputTokens must be a non-negative safe integer");
    }
  });
});

describe("quoteGenerateGptResponse", () => {
  it("reserves the safety-adjusted upper bound at the hard token limits", () => {
    const quote = quoteGenerateGptResponse();
    const hardCapTenths =
      BigInt(AI_INPUT_TOKEN_LIMIT) * AI_INPUT_PRICE_TENTHS_MICRO_USD +
      BigInt(AI_OUTPUT_TOKEN_LIMIT) * AI_OUTPUT_PRICE_TENTHS_MICRO_USD;
    const hardCapMicroUsd = (hardCapTenths + 9n) / 10n;
    const expectedReservation =
      (hardCapMicroUsd * AI_QUOTE_SAFETY_PERCENT + 99n) / 100n;

    expect(quote).toMatchObject({
      inputTokenLimit: AI_INPUT_TOKEN_LIMIT,
      outputTokenLimit: AI_OUTPUT_TOKEN_LIMIT,
      reservedMicroUsd: expectedReservation,
    });
    expect(
      calculateActualCostMicroUsd({
        inputTokens: quote.inputTokenLimit,
        outputTokens: quote.outputTokenLimit,
      }),
    ).toBeLessThanOrEqual(quote.reservedMicroUsd);
  });
});
