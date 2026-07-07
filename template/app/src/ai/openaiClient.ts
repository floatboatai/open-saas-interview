import OpenAI from "openai";
import { env, HttpError } from "wasp/server";

const LOCAL_OPENAI_API_KEY_PLACEHOLDERS = new Set([
  "sk-local-placeholder",
  "sk-k...",
]);

export function getOpenAiClient() {
  const apiKey = env.OPENAI_API_KEY?.trim();

  if (
    !apiKey ||
    LOCAL_OPENAI_API_KEY_PLACEHOLDERS.has(apiKey) ||
    apiKey.includes("...")
  ) {
    throw new HttpError(
      503,
      "AI provider is not configured. Set OPENAI_API_KEY to enable AI generation.",
    );
  }

  return new OpenAI({ apiKey });
}
