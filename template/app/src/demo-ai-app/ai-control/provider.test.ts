import { describe, expect, it } from "vitest";
import type { AiRuntimeConfig } from "./config";
import {
  ControllableScheduleProvider,
  OpenAiScheduleProvider,
  ProviderTransportError,
  type OpenAiChatTransport,
} from "./provider";

const config: AiRuntimeConfig = {
  operationVersion: 1,
  promptTemplateVersion: 1,
  toolSchemaVersion: 1,
  provider: "openai",
  model: "gpt-3.5-turbo",
  temperature: 1,
  maxCompletionTokens: 2_000,
  providerTimeoutMs: 45_000,
  providerMaxRetries: 0,
  maxTasks: 10,
  maxTaskDescriptionCharacters: 500,
  maxTaskTimeCharacters: 32,
  maxTotalTaskFieldCharacters: 5_320,
  maxCanonicalRequestUtf8Bytes: 16_384,
  maxAttemptsPerMinutePerUser: 30,
  maxDispatchesPerMinutePerUser: 3,
  maxDispatchesPerUtcDayPerUser: 20,
  maxInFlightPerUser: 1,
  maxGlobalInFlight: 10,
  leaseDurationMs: 120_000,
  reaperIntervalMs: 60_000,
  creditPolicyVersion: 1,
  requestHashKeyId: "test-key-v1",
  requestHashSecretBase64: Buffer.alloc(32, 7).toString("base64"),
  expectedConfigFingerprint: "",
  operationsEnabled: true,
};

const snapshot = {
  hours: 8,
  tasks: [
    {
      id: "task-1",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      description: "Ship cost controls",
      time: "4",
    },
  ],
};

function successfulCompletion() {
  return {
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          tool_calls: [
            {
              type: "function",
              function: {
                name: "parseTodaysSchedule",
                arguments: JSON.stringify({
                  tasks: [{ name: "Ship cost controls", priority: "high" }],
                  taskItems: [
                    {
                      description: "Write concurrency tests",
                      time: 1,
                      taskName: "Ship cost controls",
                    },
                  ],
                }),
              },
            },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  };
}

describe("OpenAiScheduleProvider", () => {
  it("sends one bounded request and returns nullable Provider evidence", async () => {
    const requests: unknown[] = [];
    const transport: OpenAiChatTransport = {
      async create(request) {
        requests.push(request);
        return { completion: successfulCompletion(), requestId: "req_123" };
      },
    };
    const provider = new OpenAiScheduleProvider(transport, config);

    const outcome = await provider.generate(snapshot);

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      model: "gpt-3.5-turbo",
      temperature: 1,
      max_completion_tokens: 2_000,
    });
    expect(outcome).toMatchObject({
      kind: "SUCCESS",
      providerRequestId: "req_123",
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
    });
  });

  it("classifies invalid output after preserving available usage", async () => {
    const transport: OpenAiChatTransport = {
      async create() {
        return {
          completion: {
            ...successfulCompletion(),
            choices: [
              {
                finish_reason: "length",
                message: { tool_calls: [] },
              },
            ],
          },
          requestId: null,
        };
      },
    };

    await expect(
      new OpenAiScheduleProvider(transport, config).generate(snapshot),
    ).resolves.toMatchObject({
      kind: "FAILURE",
      errorCode: "PROVIDER_OUTPUT_INVALID",
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
    });
  });

  it.each([
    ["REJECTED", "PROVIDER_REJECTED"],
    ["OUTCOME_UNKNOWN", "PROVIDER_OUTCOME_UNKNOWN"],
    ["LOCAL", "LOCAL_DISPATCH_FAILED"],
  ] as const)("maps %s transport evidence", async (certainty, errorCode) => {
    const transport: OpenAiChatTransport = {
      async create() {
        throw new ProviderTransportError(certainty, "request failed", {
          providerRequestId: "req_failed",
        });
      },
    };

    await expect(
      new OpenAiScheduleProvider(transport, config).generate(snapshot),
    ).resolves.toMatchObject({
      kind: "FAILURE",
      errorCode,
      providerRequestId: "req_failed",
    });
  });
});

describe("ControllableScheduleProvider", () => {
  it("records dispatches and can hold a worker at a barrier", async () => {
    const provider = new ControllableScheduleProvider({
      kind: "SUCCESS",
      schedule: {
        tasks: [{ name: "Ship cost controls", priority: "high" }],
        taskItems: [],
      },
      providerRequestId: null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    });
    provider.hold();

    const pending = provider.generate(snapshot);
    expect(provider.dispatchCount).toBe(1);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    provider.release();
    await expect(pending).resolves.toMatchObject({ kind: "SUCCESS" });
  });
});
