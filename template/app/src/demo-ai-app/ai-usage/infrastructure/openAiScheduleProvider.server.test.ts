import { describe, expect, it, vi } from "vitest";
import { calculateCostMicros } from "../domain/aiUsagePolicy";
import {
  createOpenAiScheduleProvider,
  OPENAI_SCHEDULE_MODEL,
  OPENAI_SCHEDULE_PRICING,
  type OpenAiClientLike,
} from "./openAiScheduleProvider";

const schedule = {
  tasks: [{ name: "Prepare release notes", priority: "high" as const }],
  taskItems: [
    {
      description: "Collect changes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
    {
      description: "Draft notes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
    {
      description: "Review notes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
  ],
};

describe("OpenAI schedule provider adapter", () => {
  it("pins model pricing and reserves the quoted maximum output cost", () => {
    const { provider } = providerWithCompletion(validCompletion());
    const prepared = provider.prepare({
      hours: 8,
      tasks: [
        {
          id: "task-1",
          description: "Prepare release notes",
          time: "1",
        },
      ],
    });

    expect(prepared.quote.model).toBe(OPENAI_SCHEDULE_MODEL);
    expect(prepared.quote.pricing).toEqual(OPENAI_SCHEDULE_PRICING);
    expect(prepared.quote.reservedCostMicros).toBe(
      calculateCostMicros(
        OPENAI_SCHEDULE_PRICING,
        prepared.quote.estimatedPromptTokens,
        prepared.quote.maxOutputTokens,
      ),
    );
  });

  it("requests a forced tool result and returns usage metadata", async () => {
    const { provider, create } = providerWithCompletion(validCompletion());

    await expect(
      provider
        .prepare({
          hours: 8,
          tasks: [
            {
              id: "task-1",
              description: "Prepare release notes",
              time: "1",
            },
          ],
        })
        .execute(),
    ).resolves.toEqual({
      schedule,
      metadata: {
        model: OPENAI_SCHEDULE_MODEL,
        providerRequestId: "request-1",
        providerResponseId: "completion-1",
        promptTokens: 100,
        cachedPromptTokens: 20,
        completionTokens: 50,
        totalTokens: 150,
      },
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: OPENAI_SCHEDULE_MODEL,
        max_tokens: 1_200,
        tool_choice: {
          type: "function",
          function: { name: "parseTodaysSchedule" },
        },
      }),
    );
  });

  it("scales the output allowance for the maximum supported task count", async () => {
    const { provider, create } = providerWithCompletion(validCompletion());
    const tasks = Array.from({ length: 25 }, (_, index) => ({
      id: `task-${index}`,
      description: `Task ${index}`,
      time: "1",
    }));

    const prepared = provider.prepare({ hours: 24, tasks });

    expect(prepared.quote.maxOutputTokens).toBe(7_400);
    expect(prepared.quote.maxOutputTokens).toBeGreaterThan(1_200);
    await prepared.execute();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ max_tokens: 7_400 }),
    );
  });

  it.each([
    {
      name: "missing tool call",
      completion: validCompletion({ toolArguments: undefined }),
    },
    {
      name: "malformed JSON",
      completion: validCompletion({ toolArguments: "{" }),
    },
  ])(
    "marks a billed $name as invalid provider output",
    async ({ completion }) => {
      const { provider } = providerWithCompletion(completion);

      await expect(execute(provider)).rejects.toMatchObject({
        code: "INVALID_PROVIDER_RESPONSE",
        disposition: "CHARGE_REPORTED_USAGE",
        metadata: expect.objectContaining({ totalTokens: 150 }),
      });
    },
  );

  it("refunds an explicit client rejection", async () => {
    const provider = providerThrowing({
      status: 400,
      request_id: "request-rejected",
    });

    await expect(execute(provider)).rejects.toMatchObject({
      code: "PROVIDER_FAILED",
      disposition: "SAFE_TO_REFUND",
      metadata: {
        model: OPENAI_SCHEDULE_MODEL,
        providerRequestId: "request-rejected",
      },
    });
  });

  it("propagates provider rate-limit correlation and retry metadata", async () => {
    const provider = providerThrowing({
      status: 429,
      request_id: "request-rate-limited",
      headers: { "retry-after": "7" },
    });

    await expect(execute(provider)).rejects.toMatchObject({
      code: "PROVIDER_RATE_LIMITED",
      disposition: "SAFE_TO_REFUND",
      retryAfterSeconds: 7,
      metadata: {
        model: OPENAI_SCHEDULE_MODEL,
        providerRequestId: "request-rate-limited",
      },
    });
  });

  it("keeps timeout and ambiguous transport failures charged as unknown", async () => {
    const timeout = new Error("timed out");
    timeout.name = "APIConnectionTimeoutError";

    await expect(execute(providerThrowing(timeout))).rejects.toMatchObject({
      code: "PROVIDER_TIMEOUT",
      disposition: "OUTCOME_UNKNOWN",
    });
    await expect(
      execute(providerThrowing({ status: 408 })),
    ).rejects.toMatchObject({
      code: "PROVIDER_FAILED",
      disposition: "OUTCOME_UNKNOWN",
    });
  });
});

function validCompletion(options?: { toolArguments?: string }) {
  const hasOverride = options && "toolArguments" in options;
  const toolArguments = hasOverride
    ? options.toolArguments
    : JSON.stringify(schedule);
  return {
    id: "completion-1",
    _request_id: "request-1",
    model: OPENAI_SCHEDULE_MODEL,
    choices: [
      {
        message: {
          tool_calls:
            toolArguments === undefined
              ? []
              : [
                  {
                    type: "function",
                    function: {
                      name: "parseTodaysSchedule",
                      arguments: toolArguments,
                    },
                  },
                ],
        },
      },
    ],
    usage: {
      prompt_tokens: 100,
      prompt_tokens_details: { cached_tokens: 20 },
      completion_tokens: 50,
      total_tokens: 150,
    },
  };
}

function providerWithCompletion(
  completion: ReturnType<typeof validCompletion>,
) {
  const create = vi.fn(async () => completion);
  const client = {
    chat: { completions: { create } },
  } as OpenAiClientLike;
  return { provider: createOpenAiScheduleProvider(client), create };
}

function providerThrowing(error: unknown) {
  const client = {
    chat: {
      completions: {
        create: vi.fn(async () => {
          throw error;
        }),
      },
    },
  } as OpenAiClientLike;
  return createOpenAiScheduleProvider(client);
}

function execute(provider: ReturnType<typeof createOpenAiScheduleProvider>) {
  return provider
    .prepare({
      hours: 8,
      tasks: [
        {
          id: "task-1",
          description: "Prepare release notes",
          time: "1",
        },
      ],
    })
    .execute();
}
