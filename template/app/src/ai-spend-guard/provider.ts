import OpenAI from "openai";
import { env } from "wasp/server";
import * as z from "zod";
import { generatedScheduleSchema } from "../demo-ai-app/schedule";
import { AI_MODEL, AI_OUTPUT_TOKEN_LIMIT } from "./constants";
import type { AiTokenUsage } from "./cost";
import { AiProviderError, classifyOpenAiError } from "./provider-error";
import type { GenerateScheduleRequest } from "./request";

export {
  AiProviderError,
  classifyOpenAiError,
  type ProviderFailureKind,
} from "./provider-error";

export type AiProviderResult<T> = {
  value: T;
  usage: AiTokenUsage;
  providerRequestId?: string;
  latencyMs: number;
};

export interface AiProvider {
  generateSchedule(
    request: GenerateScheduleRequest,
    idempotencyKey: string,
  ): Promise<AiProviderResult<z.infer<typeof generatedScheduleSchema>>>;
}

export class OpenAiProvider implements AiProvider {
  private readonly client: OpenAI;

  constructor() {
    this.client = new OpenAI({
      apiKey: env.OPENAI_API_KEY,
      maxRetries: 0,
      timeout: env.AI_SPEND_PROVIDER_TIMEOUT_MS,
    });
  }

  async generateSchedule(
    request: GenerateScheduleRequest,
    idempotencyKey: string,
  ): Promise<AiProviderResult<z.infer<typeof generatedScheduleSchema>>> {
    const startedAt = Date.now();
    try {
      const response = await this.client.chat.completions
        .create(
          {
            model: AI_MODEL,
            messages: [
              {
                role: "system",
                content:
                  "You are an expert daily planner. Return a detailed plan that breaks every provided main task into at least three actionable subtasks.",
              },
              {
                role: "user",
                content: JSON.stringify({
                  hours: request.hours,
                  tasks: request.tasks.map(({ description, time, isDone }) => ({
                    description,
                    time,
                    isDone,
                  })),
                }),
              },
            ],
            tools: [
              {
                type: "function",
                function: {
                  name: "parseTodaysSchedule",
                  description: "Parses the day's tasks and returns a schedule",
                  parameters: z.toJSONSchema(generatedScheduleSchema),
                },
              },
            ],
            tool_choice: {
              type: "function",
              function: { name: "parseTodaysSchedule" },
            },
            max_tokens: AI_OUTPUT_TOKEN_LIMIT,
            temperature: 1,
          },
          { idempotencyKey },
        )
        .withResponse();

      const toolArguments = response.data.choices[0]?.message.tool_calls?.find(
        (call) => call.type === "function",
      )?.function.arguments;
      const usage = response.data.usage
        ? {
            inputTokens: response.data.usage.prompt_tokens,
            outputTokens: response.data.usage.completion_tokens,
          }
        : undefined;
      const latencyMs = Date.now() - startedAt;
      if (toolArguments === undefined || usage === undefined) {
        throw new AiProviderError(
          "OpenAI returned an incomplete schedule response",
          "billed",
          "PROVIDER_INVALID_RESPONSE",
          response.request_id ?? undefined,
          usage,
          latencyMs,
        );
      }

      try {
        return {
          value: generatedScheduleSchema.parse(JSON.parse(toolArguments)),
          usage,
          providerRequestId: response.request_id ?? undefined,
          latencyMs,
        };
      } catch (error) {
        throw new AiProviderError(
          error instanceof Error
            ? error.message
            : "OpenAI returned invalid schedule JSON",
          "billed",
          "PROVIDER_INVALID_RESPONSE",
          response.request_id ?? undefined,
          usage,
          latencyMs,
        );
      }
    } catch (error) {
      if (error instanceof AiProviderError) {
        throw error;
      }
      const providerRequestId =
        error instanceof OpenAI.APIError
          ? (error.requestID ?? undefined)
          : undefined;
      throw new AiProviderError(
        error instanceof Error ? error.message : "Unknown OpenAI error",
        classifyOpenAiError(error),
        error instanceof OpenAI.APIError
          ? `OPENAI_${error.status ?? "UNKNOWN"}`
          : "OPENAI_UNKNOWN",
        providerRequestId,
      );
    }
  }
}
