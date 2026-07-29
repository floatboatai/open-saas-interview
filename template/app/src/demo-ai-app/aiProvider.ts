import * as z from "zod";
import type { AiRequestTask } from "./aiCallRules";
import { type GeneratedSchedule, generatedScheduleSchema } from "./schedule";

export const AI_SCHEDULE_MODEL = "gpt-4o-mini";
export const AI_PROVIDER_TIMEOUT_MS = 60_000;

export type AiProviderErrorCode =
  | "PROVIDER_AUTH"
  | "PROVIDER_RATE_LIMIT"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_NETWORK"
  | "NO_TOOL_CALL"
  | "INVALID_JSON"
  | "INVALID_PROVIDER_OUTPUT";

export type AiProviderMetadata = {
  model: string | null;
  providerRequestId: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  durationMs: number;
};

export class AiProviderError extends Error {
  constructor(
    readonly code: AiProviderErrorCode,
    readonly metadata?: Partial<AiProviderMetadata>,
  ) {
    super("AI provider request failed");
    this.name = "AiProviderError";
  }
}

type ChatCompletion = {
  id?: string;
  model?: string;
  _request_id?: string | null;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  } | null;
  choices: Array<{
    message: {
      tool_calls?: Array<{
        type: string;
        function?: {
          arguments?: string;
        };
      }>;
    };
  }>;
};

export type ChatCompletionsClient = {
  create(
    body: Record<string, unknown>,
    options: {
      maxRetries: number;
      timeout: number;
    },
  ): Promise<ChatCompletion>;
};

export type AiScheduleProviderResult = {
  schedule: GeneratedSchedule;
  content: string;
  metadata: AiProviderMetadata;
};

function numericMetadata(value: number | undefined): number | null {
  return Number.isFinite(value) ? (value ?? null) : null;
}

function errorProperty(error: unknown, property: string): unknown {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  return Reflect.get(error, property);
}

function isTimeoutError(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current = error;

  for (let depth = 0; depth < 4 && current !== undefined; depth += 1) {
    if (visited.has(current)) {
      break;
    }
    visited.add(current);

    const code = errorProperty(current, "code");
    const name = errorProperty(current, "name");
    if (
      code === "ETIMEDOUT" ||
      code === "ECONNABORTED" ||
      name === "AbortError" ||
      name === "APIConnectionTimeoutError"
    ) {
      return true;
    }
    current = errorProperty(current, "cause");
  }

  return false;
}

function classifyProviderError(error: unknown): AiProviderErrorCode {
  const status = errorProperty(error, "status");
  if (status === 401 || status === 403) {
    return "PROVIDER_AUTH";
  }
  if (status === 429) {
    return "PROVIDER_RATE_LIMIT";
  }
  if (typeof status === "number" && status >= 500) {
    return "PROVIDER_UNAVAILABLE";
  }

  if (isTimeoutError(error)) {
    return "PROVIDER_TIMEOUT";
  }
  return "PROVIDER_NETWORK";
}

function providerMetadata(
  completion: ChatCompletion,
  durationMs: number,
): AiProviderMetadata {
  return {
    model: completion.model ?? null,
    providerRequestId: completion._request_id ?? completion.id ?? null,
    promptTokens: numericMetadata(completion.usage?.prompt_tokens),
    completionTokens: numericMetadata(completion.usage?.completion_tokens),
    totalTokens: numericMetadata(completion.usage?.total_tokens),
    durationMs,
  };
}

export async function generateScheduleWithProvider(
  client: ChatCompletionsClient,
  tasks: readonly AiRequestTask[],
  hours: number,
  { now = Date.now }: { now?: () => number } = {},
): Promise<AiScheduleProviderResult> {
  const startedAt = now();
  let completion: ChatCompletion;
  try {
    completion = await client.create(
      {
        model: AI_SCHEDULE_MODEL,
        messages: [
          {
            role: "system",
            content:
              "You are an expert daily planner. Break every main task into at least three actionable subtasks and return only the required tool call.",
          },
          {
            role: "user",
            content: `I will work ${hours} hours today. Here are the tasks I have to complete: ${JSON.stringify(
              tasks.map(({ description, time }) => ({
                description,
                time,
              })),
            )}. Build a prioritized schedule with actionable subtasks.`,
          },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "parseTodaysSchedule",
              description: "Return the planned tasks and their subtasks.",
              parameters: z.toJSONSchema(generatedScheduleSchema),
            },
          },
        ],
        tool_choice: {
          type: "function",
          function: {
            name: "parseTodaysSchedule",
          },
        },
        temperature: 1,
      },
      {
        maxRetries: 0,
        timeout: AI_PROVIDER_TIMEOUT_MS,
      },
    );
  } catch (error) {
    throw new AiProviderError(classifyProviderError(error), {
      durationMs: Math.max(0, now() - startedAt),
    });
  }

  const metadata = providerMetadata(completion, Math.max(0, now() - startedAt));
  const rawArguments = completion.choices[0]?.message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function?.arguments;
  if (rawArguments === undefined) {
    throw new AiProviderError("NO_TOOL_CALL", metadata);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawArguments);
  } catch {
    throw new AiProviderError("INVALID_JSON", metadata);
  }

  const parsedSchedule = generatedScheduleSchema.safeParse(parsedJson);
  if (!parsedSchedule.success) {
    throw new AiProviderError("INVALID_PROVIDER_OUTPUT", metadata);
  }

  return {
    schedule: parsedSchedule.data,
    content: JSON.stringify(parsedSchedule.data),
    metadata,
  };
}
