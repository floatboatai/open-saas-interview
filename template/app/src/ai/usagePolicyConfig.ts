import { env } from "wasp/server";
import { getAiEnvConfig } from "./env";
import {
  getAiRateLimitPolicyFromConfig,
  type AiRateLimitConfig,
} from "./usagePolicy";

export function getAiRateLimitPolicy(isUserSubscribed: boolean) {
  return getAiRateLimitPolicyFromConfig(getAiEnvConfig(env), isUserSubscribed);
}

export function getAiRateLimitConfigForDisplay(): AiRateLimitConfig {
  return getAiEnvConfig(env);
}
