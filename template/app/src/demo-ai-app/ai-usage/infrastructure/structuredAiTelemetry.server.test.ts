import { afterEach, describe, expect, it, vi } from "vitest";
import {
  recordRecoveryTelemetry,
  structuredAiTelemetry,
} from "./structuredAiTelemetry";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("structured AI telemetry", () => {
  it("correlates calls without logging a raw user id or prompt content", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    await structuredAiTelemetry.record({
      name: "ai.call.succeeded",
      level: "info",
      userId: "private-user-id",
      requestId: "request-1",
      callId: "call-1",
      operation: "GENERATE_SCHEDULE",
      model: "test-model",
      providerRequestId: "provider-1",
      providerResponseId: "completion-1",
      promptTokens: 100,
      cachedPromptTokens: 20,
      completionTokens: 50,
      actualCostMicros: 44,
    });

    const payload = JSON.parse(String(info.mock.calls[0]?.[0]));
    expect(payload).toMatchObject({
      component: "ai-usage-control",
      traceId: "call-1",
      operation: "GENERATE_SCHEDULE",
      providerRequestId: "provider-1",
      providerResponseId: "completion-1",
      cachedPromptTokens: 20,
      actualCostMicros: 44,
    });
    expect(payload.userKey).toMatch(/^[a-f0-9]{16}$/);
    expect(payload).not.toHaveProperty("userId");
    expect(JSON.stringify(payload)).not.toContain("private-user-id");
  });

  it("raises post-provider recovery events at error level", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    await recordRecoveryTelemetry({
      userId: "user-1",
      callId: "call-1",
      operation: "GENERATE_SCHEDULE",
      errorCode: "LEASE_EXPIRED_AFTER_PROVIDER",
    });

    expect(JSON.parse(String(error.mock.calls[0]?.[0]))).toMatchObject({
      name: "ai.call.recovered",
      level: "error",
      errorCode: "LEASE_EXPIRED_AFTER_PROVIDER",
    });
  });
});
