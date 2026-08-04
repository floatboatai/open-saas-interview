import { describe, expect, it, vi } from "vitest";
import { AiSettlementError, executeClaimedSchedule } from "./orchestrate";
import { AiProviderError } from "./provider-error";

const request = { hours: 8, tasks: [] };
const providerResult = {
  value: { tasks: [], taskItems: [] },
  usage: { inputTokens: 10, outputTokens: 5 },
  providerRequestId: "provider-request",
  latencyMs: 42,
};

describe("executeClaimedSchedule", () => {
  it("calls the provider exactly once and settles a successful result", async () => {
    const provider = {
      generateSchedule: vi.fn().mockResolvedValue(providerResult),
    };
    const settleSuccess = vi.fn().mockResolvedValue(undefined);
    const settleFailure = vi.fn();

    await expect(
      executeClaimedSchedule({
        provider,
        request,
        aiCallId: "call-id",
        providerAttemptId: "attempt-id",
        settleSuccess,
        settleFailure,
      }),
    ).resolves.toEqual(providerResult.value);

    expect(provider.generateSchedule).toHaveBeenCalledOnce();
    expect(provider.generateSchedule).toHaveBeenCalledWith(
      request,
      "attempt-id",
    );
    expect(settleSuccess).toHaveBeenCalledOnce();
    expect(settleSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        aiCallId: "call-id",
        responseContent: JSON.stringify(providerResult.value),
        providerRequestId: "provider-request",
        actualMicroUsd: 13n,
      }),
    );
    expect(settleFailure).not.toHaveBeenCalled();
  });

  it("never retries the provider when success settlement fails", async () => {
    const provider = {
      generateSchedule: vi.fn().mockResolvedValue(providerResult),
    };
    const settleSuccess = vi.fn().mockRejectedValue(new Error("database down"));

    await expect(
      executeClaimedSchedule({
        provider,
        request,
        aiCallId: "call-id",
        providerAttemptId: "attempt-id",
        settleSuccess,
        settleFailure: vi.fn(),
      }),
    ).rejects.toMatchObject<Partial<AiSettlementError>>({
      name: "AiSettlementError",
      phase: "success",
    });
    expect(provider.generateSchedule).toHaveBeenCalledOnce();
  });

  it("settles a definitive provider failure without another provider call", async () => {
    const error = new AiProviderError(
      "invalid request",
      "definitive",
      "OPENAI_400",
    );
    const provider = { generateSchedule: vi.fn().mockRejectedValue(error) };
    const settleFailure = vi.fn().mockResolvedValue(undefined);

    await expect(
      executeClaimedSchedule({
        provider,
        request,
        aiCallId: "call-id",
        providerAttemptId: "attempt-id",
        settleSuccess: vi.fn(),
        settleFailure,
      }),
    ).rejects.toBe(error);
    expect(provider.generateSchedule).toHaveBeenCalledOnce();
    expect(settleFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        aiCallId: "call-id",
        kind: "definitive",
        errorCode: "OPENAI_400",
      }),
    );
  });
});
