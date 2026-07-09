import OpenAI from "openai";
import { env, HttpError } from "wasp/server";

type OpenAiClientOptions = ConstructorParameters<typeof OpenAI>[0];

export function buildOpenAiClientOptions({
  apiKey,
  baseURL,
}: {
  apiKey: string;
  baseURL?: string | null;
}): OpenAiClientOptions {
  const trimmedBaseURL = baseURL?.trim();

  return {
    apiKey,
    ...(trimmedBaseURL ? { baseURL: trimmedBaseURL } : {}),
  };
}

export function getOpenAiClient(): OpenAI {
  if (!env.OPENAI_API_KEY || env.OPENAI_API_KEY.startsWith("sk-placeholder")) {
    throw new HttpError(
      503,
      "OpenAI API key is not configured for AI generation.",
    );
  }

  return new OpenAI(
    buildOpenAiClientOptions({
      apiKey: env.OPENAI_API_KEY,
      baseURL: env.OPENAI_BASE_URL,
    }),
  );
}
