import OpenAI from "openai";
import { env } from "wasp/server";
import { ANIMATION_API_BASE_URL, ANIMATION_MODEL } from "./constants";
import { ANIMATION_SYSTEM_PROMPT } from "./prompt";

const openAi = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  baseURL: ANIMATION_API_BASE_URL,
});

export interface AnimationCompletion {
  /** The raw model output, still possibly wrapped in a markdown code fence. */
  content: string | null;
  /** Raw `finish_reason`, surfaced so callers can detect a truncated answer. */
  finishReason: string | null;
}

/**
 * The only place the app talks to the LLM for animations. Keeping the network
 * call behind this seam is what lets the rest of the feature be tested without
 * an API key.
 */
export async function requestAnimationCompletion(
  prompt: string,
): Promise<AnimationCompletion> {
  const completion = await openAi.chat.completions.create({
    model: ANIMATION_MODEL,
    messages: [
      { role: "system", content: ANIMATION_SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ],
    temperature: 1,
  });

  const choice = completion.choices[0];
  return {
    content: choice?.message.content ?? null,
    finishReason: choice?.finish_reason ?? null,
  };
}
