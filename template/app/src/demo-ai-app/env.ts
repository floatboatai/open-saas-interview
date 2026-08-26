import * as z from "zod";

/** OpenAI's own endpoint, used when no override is configured. */
export const OPENAI_OFFICIAL_BASE_URL = "https://api.openai.com/v1";

export const demoAiAppEnvSchema = z.object({
  OPENAI_API_KEY: z.string({
    error: "OPENAI_API_KEY is required for the demo AI app",
  }),
  /**
   * Base URL of the OpenAI-compatible API to call.
   *
   * Leave it unset to talk to OpenAI directly; set it to route through a proxy,
   * a gateway, or a self-hosted compatible endpoint. The default is applied
   * here rather than left to the SDK so that the effective value is always
   * visible in one place.
   *
   * Include the version suffix (usually `/v1`): the SDK appends paths such as
   * `/chat/completions` to whatever you provide.
   */
  OPENAI_BASE_URL: z.string().url().default(OPENAI_OFFICIAL_BASE_URL),
  /**
   * Chat model to call.
   *
   * Configurable because a proxy or compatible endpoint rarely offers the same
   * model names as OpenAI, and a hardcoded name fails there with a confusing
   * 404. Prices for cost accounting come from `ai-usage/pricing.ts`; a model
   * missing from that table is billed at the most expensive known rate.
   */
  OPENAI_MODEL: z.string().nonempty().default("gpt-3.5-turbo"),
});
