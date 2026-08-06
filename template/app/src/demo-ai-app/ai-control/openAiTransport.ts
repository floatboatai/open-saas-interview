import OpenAI from "openai";
import type { AiRuntimeConfig } from "./config";
import {
  ProviderTransportError,
  type OpenAiChatTransport,
  type OpenAiChatTransportRequest,
} from "./provider";

export class OpenAiSdkTransport implements OpenAiChatTransport {
  private readonly client: OpenAI;

  constructor(apiKey: string, config: AiRuntimeConfig, baseURL?: string) {
    this.client = new OpenAI(buildOpenAiClientOptions(apiKey, config, baseURL));
  }

  async create(request: OpenAiChatTransportRequest) {
    try {
      const { data, response, request_id } = await this.client.chat.completions
        .create(
          request as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
        )
        .withResponse();
      return {
        completion: data,
        requestId: request_id ?? response.headers.get("x-request-id") ?? null,
      };
    } catch (error) {
      const providerRequestId = requestIdFromError(error);
      if (
        error instanceof OpenAI.APIConnectionError ||
        error instanceof OpenAI.APIConnectionTimeoutError
      ) {
        throw new ProviderTransportError("OUTCOME_UNKNOWN", error.message, {
          providerRequestId,
        });
      }
      if (error instanceof OpenAI.APIError) {
        throw new ProviderTransportError("REJECTED", error.message, {
          providerRequestId,
        });
      }
      throw new ProviderTransportError(
        "OUTCOME_UNKNOWN",
        error instanceof Error ? error.message : "Unknown OpenAI SDK error",
        { providerRequestId },
      );
    }
  }
}

export function buildOpenAiClientOptions(
  apiKey: string,
  config: Pick<AiRuntimeConfig, "providerMaxRetries" | "providerTimeoutMs">,
  baseURL?: string,
): { apiKey: string; maxRetries: number; timeout: number; baseURL?: string } {
  const options = {
    apiKey,
    maxRetries: config.providerMaxRetries,
    timeout: config.providerTimeoutMs,
  };
  return baseURL ? { ...options, baseURL } : options;
}

export function requestIdFromError(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  if ("requestID" in error && typeof error.requestID === "string") {
    return error.requestID;
  }
  if ("request_id" in error && typeof error.request_id === "string") {
    return error.request_id;
  }
  return null;
}
