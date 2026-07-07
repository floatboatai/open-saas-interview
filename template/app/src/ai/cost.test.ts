import { describe, expect, it } from "vitest";
import {
  AI_GENERATE_SCHEDULE_MODEL,
  estimateOpenAiChatCompletionCostCents,
} from "./cost";

describe("estimateOpenAiChatCompletionCostCents", () => {
  it("estimates known model costs in cents", () => {
    expect(
      estimateOpenAiChatCompletionCostCents({
        model: AI_GENERATE_SCHEDULE_MODEL,
        promptTokens: 1_000_000,
        completionTokens: 1_000_000,
      }),
    ).toBe(200);
  });

  it("returns null when usage is missing", () => {
    expect(
      estimateOpenAiChatCompletionCostCents({
        model: AI_GENERATE_SCHEDULE_MODEL,
        promptTokens: undefined,
        completionTokens: 1_000,
      }),
    ).toBeNull();
  });

  it("returns null for unknown models", () => {
    expect(
      estimateOpenAiChatCompletionCostCents({
        model: "unknown-model",
        promptTokens: 1_000,
        completionTokens: 1_000,
      }),
    ).toBeNull();
  });
});
