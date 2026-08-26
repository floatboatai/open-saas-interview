import { describe, expect, it } from "vitest";
import {
  estimateCostInMicroUsd,
  fallbackModelPricing,
  formatMicroUsd,
  getModelPricing,
  modelPricing,
} from "./pricing";

describe("estimateCostInMicroUsd", () => {
  it("prices a call from the model's input and output rates", () => {
    // gpt-3.5-turbo: $0.50/1M input, $1.50/1M output.
    // 1M input + 1M output = $2.00 = 2_000_000 micro-USD.
    expect(
      estimateCostInMicroUsd({
        model: "gpt-3.5-turbo",
        promptTokens: 1_000_000,
        completionTokens: 1_000_000,
      }),
    ).toBe(2_000_000);
  });

  it("charges output tokens more than input tokens", () => {
    const inputHeavy = estimateCostInMicroUsd({
      model: "gpt-3.5-turbo",
      promptTokens: 1_000,
      completionTokens: 0,
    });
    const outputHeavy = estimateCostInMicroUsd({
      model: "gpt-3.5-turbo",
      promptTokens: 0,
      completionTokens: 1_000,
    });
    expect(outputHeavy).toBeGreaterThan(inputHeavy);
  });

  it("returns zero for a call that used no tokens", () => {
    expect(
      estimateCostInMicroUsd({
        model: "gpt-3.5-turbo",
        promptTokens: 0,
        completionTokens: 0,
      }),
    ).toBe(0);
  });

  it("never rounds a non-empty call down to free", () => {
    // A single token costs a fraction of a micro-USD. Flooring it to 0 would
    // let an attacker make unbounded tiny calls without moving the spend cap.
    const cost = estimateCostInMicroUsd({
      model: "gpt-3.5-turbo",
      promptTokens: 1,
      completionTokens: 0,
    });
    expect(cost).toBe(1);
  });

  it("always returns an integer, so the spend counter stays exact", () => {
    const cost = estimateCostInMicroUsd({
      model: "gpt-4o",
      promptTokens: 777,
      completionTokens: 333,
    });
    expect(Number.isInteger(cost)).toBe(true);
  });

  it("accumulates without float drift", () => {
    // 10_000 small calls summed as integers must land on an exact total; the
    // same sum in dollars-as-floats does not.
    const single = estimateCostInMicroUsd({
      model: "gpt-3.5-turbo",
      promptTokens: 3,
      completionTokens: 7,
    });
    let total = 0;
    for (let index = 0; index < 10_000; index++) {
      total += single;
    }
    expect(total).toBe(single * 10_000);
    expect(Number.isInteger(total)).toBe(true);
  });

  it("falls back to the priciest known rate for an unknown model", () => {
    const unknown = estimateCostInMicroUsd({
      model: "some-future-model",
      promptTokens: 1_000_000,
      completionTokens: 0,
    });
    expect(unknown).toBe(fallbackModelPricing.inputPerMillionTokens);

    // Over-reporting on an unpriced model is the safe direction: the spend cap
    // still bites, instead of a silent upgrade billing nothing.
    const knownCosts = Object.keys(modelPricing).map((model) =>
      estimateCostInMicroUsd({
        model,
        promptTokens: 1_000_000,
        completionTokens: 0,
      }),
    );
    expect(unknown).toBeGreaterThanOrEqual(Math.max(...knownCosts));
  });

  it("ignores negative token counts rather than crediting them", () => {
    // A provider bug reporting negative usage must not reduce the bill.
    expect(
      estimateCostInMicroUsd({
        model: "gpt-3.5-turbo",
        promptTokens: -1_000_000,
        completionTokens: 1_000_000,
      }),
    ).toBe(1_500_000);
  });
});

describe("getModelPricing", () => {
  it("flags whether the model was priced from the table", () => {
    expect(getModelPricing("gpt-3.5-turbo").isKnownModel).toBe(true);
    expect(getModelPricing("mystery-model").isKnownModel).toBe(false);
  });
});

describe("formatMicroUsd", () => {
  it("renders sub-cent amounts without collapsing them to $0.00", () => {
    expect(formatMicroUsd(1_250)).toBe("$0.0013");
    expect(formatMicroUsd(2_000_000)).toBe("$2.0000");
  });
});
