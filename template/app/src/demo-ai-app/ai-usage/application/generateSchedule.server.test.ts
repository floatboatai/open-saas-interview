import { describe, expect, it, vi } from "vitest";
import { generateSchedule } from "./generateSchedule";
import {
  ScheduleProviderError,
  type AiCallAdmission,
  type AiTelemetry,
  type AiTelemetryEvent,
  type AiUsageStore,
  type ScheduleProvider,
  type ScheduleProviderQuote,
} from "./ports";

const input = {
  userId: "user-1",
  requestId: "53ab6d4e-84c4-4596-852f-b15d29a46fc9",
  hours: 8,
  tasks: [{ id: "task-1", description: "Prepare release notes", time: "1" }],
};

const schedule = {
  tasks: [{ name: "Prepare release notes", priority: "high" as const }],
  taskItems: [
    {
      description: "Collect merged changes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
    {
      description: "Draft the release notes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
    {
      description: "Review the release notes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
  ],
};

const quote: ScheduleProviderQuote = {
  model: "test-model",
  pricing: {
    version: "test-pricing",
    inputMicrosPerMillionTokens: 150_000,
    cachedInputMicrosPerMillionTokens: 75_000,
    outputMicrosPerMillionTokens: 600_000,
  },
  estimatedPromptTokens: 1_000,
  maxOutputTokens: 1_200,
  reservedCostMicros: 1_000,
};

const metadata = {
  model: "test-model-2026-01-01",
  providerRequestId: "provider-request-1",
  providerResponseId: "provider-response-1",
  promptTokens: 100,
  cachedPromptTokens: 0,
  completionTokens: 50,
  totalTokens: 150,
};

describe("generateSchedule application service", () => {
  it("orchestrates admission, provider ownership, execution, and settlement", async () => {
    const store = createStore();
    const provider = providerReturning({ schedule, metadata });
    const telemetry = collectingTelemetry();

    await expect(
      generateSchedule(input, {
        store,
        provider,
        telemetry,
        generateId: () => "attempt-1",
      }),
    ).resolves.toEqual(schedule);

    expect(store.admit).toHaveBeenCalledOnce();
    expect(store.claimProviderStart).toHaveBeenCalledWith({
      callId: "call-1",
      userId: input.userId,
      attemptId: "attempt-1",
    });
    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: "call-1",
        settlement: expect.objectContaining({
          kind: "SUCCESS",
          actualCostMicros: 45,
          costEstimated: false,
        }),
      }),
    );
    expect(telemetry.events.map(({ name }) => name)).toEqual([
      "ai.call.admitted",
      "ai.provider.started",
      "ai.call.succeeded",
    ]);
    expect(telemetry.events.at(-1)).toMatchObject({
      model: metadata.model,
      providerRequestId: metadata.providerRequestId,
      providerResponseId: metadata.providerResponseId,
      promptTokens: 100,
      cachedPromptTokens: 0,
      completionTokens: 50,
      actualCostMicros: 45,
      costOverrunMicros: 0,
    });
  });

  it("replays a settled request without claiming or calling the provider", async () => {
    const store = createStore({ kind: "replay", callId: "call-1", schedule });
    const provider = providerReturning({ schedule, metadata });

    await expect(
      generateSchedule(input, {
        store,
        provider,
        telemetry: collectingTelemetry(),
      }),
    ).resolves.toEqual(schedule);

    expect(store.claimProviderStart).not.toHaveBeenCalled();
    expect(provider.execute).not.toHaveBeenCalled();
    expect(store.settle).not.toHaveBeenCalled();
  });

  it("refunds a provider rejection known to happen before processing", async () => {
    const store = createStore();
    const provider = providerThrowing(
      new ScheduleProviderError(
        "PROVIDER_FAILED",
        "SAFE_TO_REFUND",
        "Rejected",
      ),
    );

    await expect(
      generateSchedule(input, {
        store,
        provider,
        telemetry: collectingTelemetry(),
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_FAILED", statusCode: 503 });
    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        settlement: expect.objectContaining({ kind: "SAFE_FAILURE" }),
      }),
    );
  });

  it("charges reported usage but refunds product credit for an invalid result", async () => {
    const store = createStore();
    const invalidDomainSchedule = {
      ...schedule,
      tasks: [{ name: "Invented task", priority: "high" as const }],
    };
    const provider = providerReturning({
      schedule: invalidDomainSchedule,
      metadata,
    });

    await expect(
      generateSchedule(input, {
        store,
        provider,
        telemetry: collectingTelemetry(),
      }),
    ).rejects.toMatchObject({ code: "INVALID_PROVIDER_RESPONSE" });
    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        settlement: expect.objectContaining({
          kind: "BILLED_FAILURE",
          actualCostMicros: 45,
          costEstimated: false,
        }),
      }),
    );
  });

  it("applies cached-input pricing to reported provider usage", async () => {
    const store = createStore();
    const provider = providerReturning({
      schedule,
      metadata: { ...metadata, cachedPromptTokens: 20 },
    });

    await generateSchedule(input, {
      store,
      provider,
      telemetry: collectingTelemetry(),
    });

    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        settlement: expect.objectContaining({
          kind: "SUCCESS",
          actualCostMicros: 44,
          costEstimated: false,
        }),
      }),
    );
  });

  it("marks full-price usage as estimated when cache details are absent", async () => {
    const store = createStore();
    const usageWithoutCache = {
      model: metadata.model,
      providerRequestId: metadata.providerRequestId,
      providerResponseId: metadata.providerResponseId,
      promptTokens: metadata.promptTokens,
      completionTokens: metadata.completionTokens,
      totalTokens: metadata.totalTokens,
    };
    const provider = providerReturning({
      schedule,
      metadata: usageWithoutCache,
    });

    await generateSchedule(input, {
      store,
      provider,
      telemetry: collectingTelemetry(),
    });

    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        settlement: expect.objectContaining({
          actualCostMicros: 45,
          costEstimated: true,
        }),
      }),
    );
  });

  it("falls back to the reservation for inconsistent provider usage", async () => {
    const store = createStore();
    const provider = providerReturning({
      schedule,
      metadata: { ...metadata, cachedPromptTokens: 101 },
    });

    await generateSchedule(input, {
      store,
      provider,
      telemetry: collectingTelemetry(),
    });

    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        settlement: expect.objectContaining({
          actualCostMicros: quote.reservedCostMicros,
          costEstimated: true,
        }),
      }),
    );
  });

  it("marks a timeout as outcome unknown instead of refunding it", async () => {
    const store = createStore();
    const provider = providerThrowing(
      new ScheduleProviderError(
        "PROVIDER_TIMEOUT",
        "OUTCOME_UNKNOWN",
        "Timed out",
      ),
    );

    await expect(
      generateSchedule(input, {
        store,
        provider,
        telemetry: collectingTelemetry(),
      }),
    ).rejects.toMatchObject({ code: "OUTCOME_UNKNOWN", statusCode: 409 });
    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        settlement: expect.objectContaining({ kind: "UNKNOWN" }),
      }),
    );
  });

  it("refunds provider throttling and propagates its retry delay", async () => {
    const store = createStore();
    const telemetry = collectingTelemetry();
    const provider = providerThrowing(
      new ScheduleProviderError(
        "PROVIDER_RATE_LIMITED",
        "SAFE_TO_REFUND",
        "Provider busy",
        { model: "test-model", providerRequestId: "provider-request-429" },
        7,
      ),
    );

    await expect(
      generateSchedule(input, { store, provider, telemetry }),
    ).rejects.toMatchObject({
      code: "PROVIDER_RATE_LIMITED",
      statusCode: 503,
      retryAfterSeconds: 7,
    });
    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        settlement: expect.objectContaining({ kind: "SAFE_FAILURE" }),
      }),
    );
    expect(telemetry.events.at(-1)).toMatchObject({
      name: "ai.call.failed",
      providerRequestId: "provider-request-429",
      retryAfterSeconds: 7,
    });
  });

  it("uses the reservation when provider token usage is unavailable", async () => {
    const store = createStore();
    const provider = providerReturning({
      schedule,
      metadata: { model: "test-model" },
    });

    await generateSchedule(input, {
      store,
      provider,
      telemetry: collectingTelemetry(),
    });

    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        settlement: expect.objectContaining({
          kind: "SUCCESS",
          actualCostMicros: quote.reservedCostMicros,
          costEstimated: true,
        }),
      }),
    );
  });

  it("retries a transient settlement failure without calling the provider twice", async () => {
    let settlementAttempts = 0;
    const store = createStore(undefined, {
      settle: vi.fn(async () => {
        settlementAttempts += 1;
        if (settlementAttempts < 3) throw new Error("database unavailable");
      }),
    });
    const provider = providerReturning({ schedule, metadata });

    await expect(
      generateSchedule(input, {
        store,
        provider,
        telemetry: collectingTelemetry(),
        sleep: async () => undefined,
      }),
    ).resolves.toEqual(schedule);
    expect(store.settle).toHaveBeenCalledTimes(3);
    expect(provider.execute).toHaveBeenCalledOnce();
  });

  it("does not misclassify a failed success settlement as a provider failure", async () => {
    const store = createStore(undefined, {
      settle: vi.fn(async () => {
        throw new Error("database unavailable");
      }),
    });
    const provider = providerReturning({ schedule, metadata });

    await expect(
      generateSchedule(input, {
        store,
        provider,
        telemetry: collectingTelemetry(),
        sleep: async () => undefined,
      }),
    ).rejects.toMatchObject({
      code: "SETTLEMENT_UNCERTAIN",
      statusCode: 503,
    });
    expect(store.settle).toHaveBeenCalledTimes(3);
    expect(
      vi
        .mocked(store.settle)
        .mock.calls.every(([call]) => call.settlement.kind === "SUCCESS"),
    ).toBe(true);
    expect(provider.execute).toHaveBeenCalledOnce();
  });

  it("retries an ambiguous provider-start claim with the same attempt id", async () => {
    let claimAttempts = 0;
    const store = createStore(undefined, {
      claimProviderStart: vi.fn(async () => {
        claimAttempts += 1;
        if (claimAttempts === 1) throw new Error("commit acknowledgement lost");
        return true;
      }),
    });
    const provider = providerReturning({ schedule, metadata });

    await generateSchedule(input, {
      store,
      provider,
      telemetry: collectingTelemetry(),
      generateId: () => "stable-attempt-id",
      sleep: async () => undefined,
    });

    expect(store.claimProviderStart).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(store.claimProviderStart).mock.calls[0]?.[0].attemptId,
    ).toBe("stable-attempt-id");
    expect(
      vi.mocked(store.claimProviderStart).mock.calls[1]?.[0].attemptId,
    ).toBe("stable-attempt-id");
    expect(provider.execute).toHaveBeenCalledOnce();
  });

  it("keeps telemetry failures off the business path", async () => {
    const provider = providerReturning({ schedule, metadata });
    const telemetry: AiTelemetry = {
      record: vi.fn(async () => {
        throw new Error("telemetry sink unavailable");
      }),
    };

    await expect(
      generateSchedule(input, {
        store: createStore(),
        provider,
        telemetry,
      }),
    ).resolves.toEqual(schedule);
  });
});

function createStore(
  admission: AiCallAdmission = {
    kind: "new",
    callId: "call-1",
    creditReserved: true,
    leaseExpiresAt: new Date("2026-08-01T00:01:00Z"),
  },
  overrides: Partial<AiUsageStore> = {},
): AiUsageStore {
  return {
    admit: vi.fn(async () => admission),
    claimProviderStart: vi.fn(async () => true),
    settle: vi.fn(async () => undefined),
    recoverExpiredBatch: vi.fn(async () => []),
    ...overrides,
  };
}

function providerReturning(
  result: Awaited<
    ReturnType<ReturnType<ScheduleProvider["prepare"]>["execute"]>
  >,
) {
  const execute = vi.fn(async () => result);
  return {
    prepare: vi.fn(() => ({ quote, execute })),
    execute,
  };
}

function providerThrowing(error: ScheduleProviderError) {
  const execute = vi.fn(async () => {
    throw error;
  });
  return {
    prepare: vi.fn(() => ({ quote, execute })),
    execute,
  };
}

function collectingTelemetry(): AiTelemetry & { events: AiTelemetryEvent[] } {
  const events: AiTelemetryEvent[] = [];
  return {
    events,
    record: vi.fn((event) => {
      events.push(event);
    }),
  };
}
