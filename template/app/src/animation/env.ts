import * as z from "zod";

export const animationEnvSchema = z.object({
  // Optional: point the OpenAI SDK at an OpenAI-compatible endpoint instead of
  // OpenAI. e.g. DashScope (Alibaba Cloud):
  //   OPENAI_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
  // When unset, the SDK defaults to https://api.openai.com.
  OPENAI_BASE_URL: z.string().optional(),
  // Optional: override the model. Defaults to gpt-4o-mini.
  // e.g. DashScope: qwen-plus / qwen-max
  OPENAI_MODEL: z.string().optional(),
});
