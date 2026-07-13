import OpenAI from "openai";
import { env } from "wasp/server";
import {
  OpenAiProvider,
  createDeterministicFakeProvider,
  type AiProvider,
} from "./provider";

/** Selects the server-controlled provider implementation for this environment. */
export function createConfiguredAiProvider(): AiProvider {
  if (env.AI_AGENT_PROVIDER_MODE === "fake") {
    return createDeterministicFakeProvider();
  }
  return new OpenAiProvider(new OpenAI({ apiKey: env.OPENAI_API_KEY }));
}
