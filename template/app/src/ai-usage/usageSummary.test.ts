import { describe, expect, it } from "vitest";
import { buildAiUsageCreatedAtWhere, buildAiUsageSummary } from "./usageSummary";

describe("AI usage summary", () => {
  it("summarizes aggregate counts, cost, tokens, and duration for admin reporting", () => {
    expect(
      buildAiUsageSummary({
        totalCalls: 10,
        succeededCalls: 6,
        failedCalls: 1,
        rateLimitedCalls: 2,
        insufficientCreditCalls: 1,
        pendingCalls: 0,
        totalEstimatedCostCents: 12.3456,
        totalTokens: 9000,
        averageDurationMs: 321.9,
        byOperation: [
          {
            key: "generateGptResponse",
            totalCalls: 10,
            totalEstimatedCostCents: 12.3456,
            totalTokens: 9000,
            averageDurationMs: 321.9,
          },
        ],
        byProvider: [
          {
            key: "openai",
            totalCalls: 10,
            totalEstimatedCostCents: 12.3456,
            totalTokens: 9000,
            averageDurationMs: 321.9,
          },
        ],
        byModel: [
          {
            key: "gpt-3.5-turbo",
            totalCalls: 10,
            totalEstimatedCostCents: 12.3456,
            totalTokens: 9000,
            averageDurationMs: 321.9,
          },
        ],
      }),
    ).toEqual({
      totalCalls: 10,
      succeededCalls: 6,
      failedCalls: 1,
      rateLimitedCalls: 2,
      insufficientCreditCalls: 1,
      pendingCalls: 0,
      totalEstimatedCostCents: 12.3456,
      totalTokens: 9000,
      averageDurationMs: 321.9,
      byOperation: [
        {
          key: "generateGptResponse",
          totalCalls: 10,
          totalEstimatedCostCents: 12.3456,
          totalTokens: 9000,
          averageDurationMs: 321.9,
        },
      ],
      byProvider: [
        {
          key: "openai",
          totalCalls: 10,
          totalEstimatedCostCents: 12.3456,
          totalTokens: 9000,
          averageDurationMs: 321.9,
        },
      ],
      byModel: [
        {
          key: "gpt-3.5-turbo",
          totalCalls: 10,
          totalEstimatedCostCents: 12.3456,
          totalTokens: 9000,
          averageDurationMs: 321.9,
        },
      ],
    });
  });

  it("uses zero defaults when aggregates are empty", () => {
    expect(
      buildAiUsageSummary({
        totalCalls: 0,
        succeededCalls: 0,
        failedCalls: 0,
        rateLimitedCalls: 0,
        insufficientCreditCalls: 0,
        pendingCalls: 0,
        totalEstimatedCostCents: null,
        totalTokens: null,
        averageDurationMs: null,
        byOperation: [{ key: null, totalCalls: 1 }],
      }),
    ).toMatchObject({
      totalEstimatedCostCents: 0,
      totalTokens: 0,
      averageDurationMs: 0,
      byOperation: [
        {
          key: "unknown",
          totalEstimatedCostCents: 0,
          totalTokens: 0,
          averageDurationMs: 0,
        },
      ],
    });
  });

  it("builds optional created-at filters for time-windowed summaries", () => {
    const from = new Date("2026-07-01T00:00:00.000Z");
    const to = new Date("2026-07-08T23:59:59.000Z");

    expect(buildAiUsageCreatedAtWhere({ from, to })).toEqual({
      createdAt: {
        gte: from,
        lte: to,
      },
    });

    expect(buildAiUsageCreatedAtWhere({ from })).toEqual({
      createdAt: {
        gte: from,
      },
    });

    expect(buildAiUsageCreatedAtWhere({})).toEqual({});
  });
});
