import OpenAI from "openai";
import { env } from "wasp/server";
import { AI_PROVIDER_TIMEOUT_MS } from "../domain/aiUsagePolicy";
import {
  createOpenAiScheduleProvider,
  type OpenAiClientLike,
} from "./openAiScheduleProvider";

const openAi = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  maxRetries: 0,
  timeout: AI_PROVIDER_TIMEOUT_MS,
});

export const openAiScheduleProvider = createOpenAiScheduleProvider(
  openAi as unknown as OpenAiClientLike,
);
