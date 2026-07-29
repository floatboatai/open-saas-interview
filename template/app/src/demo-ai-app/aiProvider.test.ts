import { describe, expect, it } from "vitest";
import {
  AI_PROVIDER_TIMEOUT_MS,
  AI_SCHEDULE_MODEL,
  AiProviderError,
  generateScheduleWithProvider,
  type ChatCompletionsClient,
} from "./aiProvider";

function createClient(
  implementation: ChatCompletionsClient["create"],
): ChatCompletionsClient {
  return { create: implementation };
}

const tasks = [
  {
    id: "task-1",
    description: "Prepare interview",
    time: "2",
    isDone: false,
  },
];

const validSchedule = {
  tasks: [{ name: "Prepare interview", priority: "high" }],
  taskItems: [
    {
      description: "Read requirements",
      time: 1,
      taskName: "Prepare interview",
    },
    {
      description: "Implement controls",
      time: 1,
      taskName: "Prepare interview",
    },
    {
      description: "Run tests",
      time: 1,
      taskName: "Prepare interview",
    },
  ],
};

function completionWith(argumentsValue: string) {
  return {
    id: "chatcmpl_test",
    model: "gpt-4o-mini-2024-07-18",
    _request_id: "req_test",
    usage: {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
    },
    choices: [
      {
        message: {
          tool_calls: [
            {
              type: "function" as const,
              function: {
                arguments: argumentsValue,
              },
            },
          ],
        },
      },
    ],
  };
}

describe("generateScheduleWithProvider", () => {
  it("makes one bounded request and returns sanitized provider metadata", async () => {
    const calls: unknown[][] = [];
    const client = createClient(async (...args) => {
      calls.push(args);
      return completionWith(JSON.stringify(validSchedule));
    });

    const result = await generateScheduleWithProvider(client, tasks, 8, {
      now: (() => {
        let current = 100;
        return () => {
          current += 25;
          return current;
        };
      })(),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toMatchObject({ model: AI_SCHEDULE_MODEL });
    expect(calls[0]?.[1]).toEqual({
      maxRetries: 0,
      timeout: AI_PROVIDER_TIMEOUT_MS,
    });
    expect(result.schedule).toEqual(validSchedule);
    expect(result.metadata).toEqual({
      model: "gpt-4o-mini-2024-07-18",
      providerRequestId: "req_test",
      promptTokens: 10,
      completionTokens: 5,
      totalTokens: 15,
      durationMs: 25,
    });
  });

  it("classifies a missing function call without exposing response content", async () => {
    const client = createClient(async () => ({
      id: "chatcmpl_test",
      model: AI_SCHEDULE_MODEL,
      choices: [{ message: {} }],
    }));

    await expect(
      generateScheduleWithProvider(client, tasks, 8),
    ).rejects.toMatchObject({
      name: "AiProviderError",
      code: "NO_TOOL_CALL",
    });
  });

  it("separates malformed JSON from schema-invalid output", async () => {
    const malformed = createClient(async () => completionWith("{"));
    const invalid = createClient(async () =>
      completionWith(JSON.stringify({ unexpected: true })),
    );

    await expect(
      generateScheduleWithProvider(malformed, tasks, 8),
    ).rejects.toMatchObject({ code: "INVALID_JSON" });
    await expect(
      generateScheduleWithProvider(invalid, tasks, 8),
    ).rejects.toMatchObject({ code: "INVALID_PROVIDER_OUTPUT" });
  });

  it.each([
    [401, "PROVIDER_AUTH"],
    [403, "PROVIDER_AUTH"],
    [429, "PROVIDER_RATE_LIMIT"],
    [500, "PROVIDER_UNAVAILABLE"],
    [503, "PROVIDER_UNAVAILABLE"],
  ])("maps provider HTTP %i to %s", async (status, code) => {
    const client = createClient(async () => {
      throw Object.assign(new Error("sensitive provider body"), { status });
    });

    await expect(
      generateScheduleWithProvider(client, tasks, 8),
    ).rejects.toMatchObject({ code });
  });

  it("maps timeout and network errors to stable codes", async () => {
    const timeout = createClient(async () => {
      throw Object.assign(new Error("request timed out"), {
        name: "APIConnectionTimeoutError",
      });
    });
    const nestedTimeout = createClient(async () => {
      throw Object.assign(new Error("fetch failed"), {
        cause: Object.assign(new Error("socket timed out"), {
          code: "ETIMEDOUT",
        }),
      });
    });
    const network = createClient(async () => {
      throw new TypeError("fetch failed with secret URL");
    });

    await expect(
      generateScheduleWithProvider(timeout, tasks, 8),
    ).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT" });
    await expect(
      generateScheduleWithProvider(nestedTimeout, tasks, 8),
    ).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT" });
    await expect(
      generateScheduleWithProvider(network, tasks, 8),
    ).rejects.toMatchObject({ code: "PROVIDER_NETWORK" });
  });

  it("uses a sanitized public error message", () => {
    const error = new AiProviderError("PROVIDER_AUTH");

    expect(error.message).toBe("AI provider request failed");
    expect(error).not.toHaveProperty("cause");
  });
});
