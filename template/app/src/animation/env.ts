import * as z from "zod";

export const animationEnvSchema = z.object({
  AI_PROVIDER: z.enum(["openai", "aliyun"]).default("openai"),
  AI_ANIMATION_MODEL: z.string().min(1).default("gpt-5.6-terra"),
  DASHSCOPE_API_KEY: z.string().default(""),
  DASHSCOPE_CONFIG_CSV: z.string().default(""),
  DASHSCOPE_BASE_URL: z
    .url()
    .default("https://dashscope.aliyuncs.com/compatible-mode/v1"),
  AI_ANIMATION_MAX_DURATION_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(10000)
    .default(10000),
  AI_ANIMATION_MAX_HTML_BYTES: z.coerce
    .number()
    .int()
    .min(16384)
    .max(1048576)
    .default(262144),
  AI_ANIMATION_MOCK_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});
