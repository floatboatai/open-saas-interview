import * as z from "zod";

export const demoAiAppEnvSchema = z.object({
  OPENAI_API_KEY: z.string({
    error: "OPENAI_API_KEY is required for the demo AI app",
  }),
  // Optional custom base URL (e.g. an Azure / OpenAI-compatible endpoint).
  // Leave unset to use the default OpenAI API.
  OPENAI_BASE_URL: z.string().optional(),
  // Optional model / deployment name override. Defaults to a public OpenAI
  // model; set this when pointing OPENAI_BASE_URL at a custom deployment.
  OPENAI_MODEL: z.string().optional(),
});
