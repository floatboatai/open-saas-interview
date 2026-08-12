import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { computeSettlement, maxHold, priceUsage } from "./pricing";

const D = (n: number | string) => new Prisma.Decimal(n);

describe("priceUsage", () => {
  it("returns 0 for missing usage", () => {
    expect(priceUsage(undefined).toString()).toBe("0");
  });

  it("bills all input at the cache-miss rate when no cache info is given", () => {
    // 1,000,000 input tokens * ¥1 / 1M = ¥1
    const cost = priceUsage({ promptTokens: 1_000_000, completionTokens: 0 });
    expect(cost.toString()).toBe("1");
  });

  it("prices output tokens separately", () => {
    // 1,000,000 output tokens * ¥2 / 1M = ¥2
    const cost = priceUsage({ promptTokens: 0, completionTokens: 1_000_000 });
    expect(cost.toString()).toBe("2");
  });

  it("bills cached input at the cheap cache-hit rate", () => {
    const cost = priceUsage({
      promptTokens: 1_000_000,
      completionTokens: 0,
      cachedInputTokens: 1_000_000,
    });
    expect(cost.toString()).toBe("0.02");
  });

  it("splits input into cache-hit and cache-miss and adds output", () => {
    // missed 600k*¥1 =0.6 ; cached 400k*¥0.02 =0.008 ; output 500k*¥2 =1.0
    const cost = priceUsage({
      promptTokens: 1_000_000,
      completionTokens: 500_000,
      cachedInputTokens: 400_000,
    });
    expect(cost.toString()).toBe("1.608");
  });

  it("clamps a cached count larger than promptTokens (no negative miss)", () => {
    const cost = priceUsage({
      promptTokens: 1_000,
      completionTokens: 0,
      cachedInputTokens: 999_999, // absurd; clamped to 1000 -> all cache-hit
    });
    expect(cost.toString()).toBe("0.00002");
  });

  it("treats negative token counts as zero", () => {
    const cost = priceUsage({ promptTokens: -5, completionTokens: -9 });
    expect(cost.toString()).toBe("0");
  });
});

describe("maxHold", () => {
  it("reserves all input at cache-miss plus max output", () => {
    // 24000*¥1/1M =0.024 ; 4096*¥2/1M =0.008192 -> 0.032192
    const hold = maxHold({ promptTokens: 24_000, completionTokens: 4_096 });
    expect(hold.toString()).toBe("0.032192");
  });
});

describe("computeSettlement", () => {
  it("charges the actual and refunds the remainder when actual < hold", () => {
    const { charge, refund } = computeSettlement(D("0.03"), D("0.01"));
    expect(charge.toString()).toBe("0.01");
    expect(refund.toString()).toBe("0.02");
  });

  it("never charges more than the hold when actual exceeds it", () => {
    const { charge, refund } = computeSettlement(D("0.03"), D("0.05"));
    expect(charge.toString()).toBe("0.03");
    expect(refund.toString()).toBe("0");
  });

  it("refunds nothing when actual equals the hold", () => {
    const { charge, refund } = computeSettlement(D("0.03"), D("0.03"));
    expect(charge.toString()).toBe("0.03");
    expect(refund.toString()).toBe("0");
  });
});
