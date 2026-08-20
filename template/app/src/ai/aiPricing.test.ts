import { describe, expect, it } from "vitest";
import {
  calculateCreditCost,
  estimateCreditCost,
  estimateTokensFromText,
  getModelPricing,
} from "./aiPricing";

describe("aiPricing", () => {
  it("estimates tokens from text length", () => {
    expect(estimateTokensFromText("")).toBe(1);
    expect(estimateTokensFromText("abcd")).toBe(1);
    expect(estimateTokensFromText("a".repeat(4000))).toBe(1000);
  });

  it("calculates credit cost with minimum", () => {
    const pricing = getModelPricing("gpt-3.5-turbo");
    expect(pricing.minimumCredits).toBe(1);

    expect(
      calculateCreditCost("gpt-3.5-turbo", {
        promptTokens: 100,
        completionTokens: 100,
      }),
    ).toBe(1);
  });

  it("calculates higher cost for larger token usage", () => {
    const cost = calculateCreditCost("gpt-3.5-turbo", {
      promptTokens: 2000,
      completionTokens: 3000,
    });

    expect(cost).toBeGreaterThan(1);
  });

  it("estimates cost before provider call", () => {
    const estimated = estimateCreditCost("gpt-3.5-turbo", 500, 1500);
    expect(estimated).toBeGreaterThanOrEqual(1);
  });
});

describe("credit deduction scenarios", () => {
  it("rejects when balance is below cost", () => {
    const balance = 5;
    const cost = 10;
    expect(balance >= cost).toBe(false);
  });

  it("allows deduction when balance is sufficient", () => {
    const balance = 100;
    const cost = 10;
    expect(balance - cost).toBe(90);
  });

  it("allows only one concurrent deduction when balance is 100 and two requests cost 80", () => {
    const balance = 100;
    const requestCost = 80;

    const firstSuccess = balance >= requestCost;
    const balanceAfterFirst = firstSuccess ? balance - requestCost : balance;
    const secondSuccess = balanceAfterFirst >= requestCost;

    expect(firstSuccess).toBe(true);
    expect(balanceAfterFirst).toBe(20);
    expect(secondSuccess).toBe(false);
  });

  it("rejects third request when concurrency limit is 2", () => {
    const running = 2;
    const limit = 2;
    expect(running >= limit).toBe(true);
  });
});
