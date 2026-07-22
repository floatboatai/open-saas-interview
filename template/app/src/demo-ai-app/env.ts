import * as z from "zod";

export const demoAiAppEnvSchema = z.object({
  OPENAI_API_KEY: z.string({
    error: "OPENAI_API_KEY is required for the demo AI app",
  }),
  // OpenAI 兼容网关地址；留空则使用官方默认。DeepSeek 示例：https://api.deepseek.com
  OPENAI_BASE_URL: z.string().optional(),
  // 聊天模型名；DeepSeek 当前可用 deepseek-v4-flash / deepseek-v4-pro
  OPENAI_MODEL: z.string().default("gpt-4o-mini"),
});
