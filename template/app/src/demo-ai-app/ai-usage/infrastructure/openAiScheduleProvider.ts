import { Buffer } from "node:buffer";
import * as z from "zod";
import { generatedScheduleSchema } from "../../schedule";
import {
  ScheduleProviderError,
  type ScheduleProvider,
  type ScheduleProviderMetadata,
} from "../application/ports";
import { AiUsageError } from "../domain/aiCall";
import {
  AI_MAX_PROMPT_TOKENS,
  AI_PROVIDER_TIMEOUT_MS,
  calculateCostMicros,
  outputTokenLimitForTaskCount,
  type ModelPricing,
} from "../domain/aiUsagePolicy";

export const OPENAI_SCHEDULE_MODEL = "gpt-4o-mini-2024-07-18";
export const OPENAI_SCHEDULE_PRICING: ModelPricing = {
  version: "openai-gpt-4o-mini-2024-07-18",
  inputMicrosPerMillionTokens: 150_000,
  cachedInputMicrosPerMillionTokens: 75_000,
  outputMicrosPerMillionTokens: 600_000,
};

type OpenAiCompletion = {
  id: string;
  _request_id?: string;
  model: string;
  choices: Array<{
    message: {
      tool_calls?: Array<{
        type: string;
        function: { name: string; arguments: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
  };
};

export type OpenAiClientLike = {
  chat: {
    completions: {
      create(input: Record<string, unknown>): Promise<OpenAiCompletion>;
    };
  };
};

export function createOpenAiScheduleProvider(
  client: OpenAiClientLike,
): ScheduleProvider {
  return {
    prepare({ tasks, hours }) {
      const parsedTasks = tasks.map(({ description, time }) => ({
        description,
        time,
      }));
      const messages = buildMessages(parsedTasks, hours);
      const tools = buildTools();
      // A UTF-8 byte count is a conservative token upper bound for BPE input.
      const estimatedPromptTokens =
        Buffer.byteLength(JSON.stringify({ messages, tools }), "utf8") + 512;
      if (estimatedPromptTokens > AI_MAX_PROMPT_TOKENS) {
        throw new AiUsageError(
          400,
          "INVALID_INPUT",
          "The generated AI prompt exceeds the configured token limit",
        );
      }

      const maxOutputTokens = outputTokenLimitForTaskCount(tasks.length);
      const quote = {
        model: OPENAI_SCHEDULE_MODEL,
        pricing: OPENAI_SCHEDULE_PRICING,
        estimatedPromptTokens,
        maxOutputTokens,
        reservedCostMicros: calculateCostMicros(
          OPENAI_SCHEDULE_PRICING,
          estimatedPromptTokens,
          maxOutputTokens,
        ),
      };

      return {
        quote,
        async execute() {
          let completion: OpenAiCompletion;
          try {
            completion = await client.chat.completions.create({
              model: OPENAI_SCHEDULE_MODEL,
              messages,
              tools,
              tool_choice: {
                type: "function",
                function: { name: "parseTodaysSchedule" },
              },
              max_tokens: maxOutputTokens,
              temperature: 1,
            });
          } catch (error) {
            throw normalizeOpenAiError(error);
          }

          const metadata = metadataFrom(completion);
          const rawSchedule = completion.choices[0]?.message.tool_calls?.find(
            (call) =>
              call.type === "function" &&
              call.function.name === "parseTodaysSchedule",
          )?.function.arguments;
          if (!rawSchedule) {
            throw new ScheduleProviderError(
              "INVALID_PROVIDER_RESPONSE",
              "CHARGE_REPORTED_USAGE",
              "The AI provider did not return a schedule",
              metadata,
            );
          }

          try {
            return {
              schedule: generatedScheduleSchema.parse(JSON.parse(rawSchedule)),
              metadata,
            };
          } catch {
            throw new ScheduleProviderError(
              "INVALID_PROVIDER_RESPONSE",
              "CHARGE_REPORTED_USAGE",
              "The AI provider returned an invalid schedule",
              metadata,
            );
          }
        },
      };
    },
  };
}

function buildMessages(
  tasks: Array<{ description: string; time: string }>,
  hours: number,
) {
  return [
    {
      role: "system",
      content:
        "You are an expert daily planner. Preserve every task name exactly, break every task into at least three actionable subtasks, keep total allocated time within the available hours, and return only the requested structured result.",
    },
    {
      role: "user",
      content: `I will work ${hours} hours today. Plan these tasks: ${JSON.stringify(
        tasks,
      )}. Assign a priority to each task and allocate time to its subtasks.`,
    },
  ];
}

function buildTools() {
  return [
    {
      type: "function",
      function: {
        name: "parseTodaysSchedule",
        description: "Returns the generated daily schedule",
        parameters: z.toJSONSchema(generatedScheduleSchema),
      },
    },
  ];
}

function metadataFrom(completion: OpenAiCompletion): ScheduleProviderMetadata {
  return {
    model: completion.model,
    providerRequestId: completion._request_id,
    providerResponseId: completion.id,
    promptTokens: completion.usage?.prompt_tokens,
    cachedPromptTokens: completion.usage?.prompt_tokens_details?.cached_tokens,
    completionTokens: completion.usage?.completion_tokens,
    totalTokens: completion.usage?.total_tokens,
  };
}

function normalizeOpenAiError(error: unknown): ScheduleProviderError {
  const metadata = metadataFromError(error);
  if (isTimeoutError(error)) {
    return new ScheduleProviderError(
      "PROVIDER_TIMEOUT",
      "OUTCOME_UNKNOWN",
      `The AI provider did not confirm an outcome within ${
        AI_PROVIDER_TIMEOUT_MS / 1_000
      } seconds`,
      metadata,
    );
  }
  if (providerStatus(error) === 429) {
    return new ScheduleProviderError(
      "PROVIDER_RATE_LIMITED",
      "SAFE_TO_REFUND",
      "The AI provider is temporarily rate limited",
      metadata,
      providerRetryAfterSeconds(error),
    );
  }
  if (isSafeProviderRejection(error)) {
    return new ScheduleProviderError(
      "PROVIDER_FAILED",
      "SAFE_TO_REFUND",
      "The AI provider rejected the request before producing a result",
      metadata,
    );
  }
  return new ScheduleProviderError(
    "PROVIDER_FAILED",
    "OUTCOME_UNKNOWN",
    "The AI provider request failed with an unknown outcome",
    metadata,
  );
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "APIConnectionTimeoutError" ||
      ("code" in error &&
        (error.code === "ETIMEDOUT" || error.code === "ECONNRESET")))
  );
}

function isSafeProviderRejection(error: unknown): boolean {
  const status = providerStatus(error);
  return (
    status !== undefined && status >= 400 && status < 500 && status !== 408
  );
}

function metadataFromError(error: unknown): ScheduleProviderMetadata {
  return {
    model: OPENAI_SCHEDULE_MODEL,
    providerRequestId:
      stringProperty(error, "request_id") ??
      stringProperty(error, "_request_id") ??
      headerValue(error, "x-request-id"),
  };
}

function providerStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined;
  return typeof error.status === "number" ? error.status : undefined;
}

function providerRetryAfterSeconds(error: unknown): number | undefined {
  const retryAfterMilliseconds = numericHeader(error, "retry-after-ms");
  if (retryAfterMilliseconds !== undefined) {
    return Math.max(1, Math.ceil(retryAfterMilliseconds / 1_000));
  }

  const retryAfter = headerValue(error, "retry-after");
  if (!retryAfter) return undefined;

  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.max(1, Math.ceil(seconds));
  }

  const retryAt = Date.parse(retryAfter);
  return Number.isNaN(retryAt)
    ? undefined
    : Math.max(1, Math.ceil((retryAt - Date.now()) / 1_000));
}

function numericHeader(error: unknown, name: string): number | undefined {
  const value = headerValue(error, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function headerValue(error: unknown, name: string): string | undefined {
  if (!isRecord(error) || !("headers" in error)) return undefined;
  const headers = error.headers;
  if (
    typeof headers === "object" &&
    headers !== null &&
    "get" in headers &&
    typeof headers.get === "function"
  ) {
    const value = headers.get(name);
    return typeof value === "string" ? value : undefined;
  }
  if (isRecord(headers)) {
    const directValue = Object.entries(headers).find(
      ([key]) => key.toLocaleLowerCase("en-US") === name,
    )?.[1];
    return typeof directValue === "string" ? directValue : undefined;
  }
  return undefined;
}

function stringProperty(error: unknown, property: string): string | undefined {
  if (!isRecord(error)) return undefined;
  const value = error[property];
  return typeof value === "string" ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
