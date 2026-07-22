import OpenAI from "openai";
import { env } from "wasp/server";

/**
 * 创建 OpenAI 兼容客户端。
 * 可通过 OPENAI_BASE_URL 指向 DeepSeek 等兼容网关；未设置时走官方默认地址。
 */
export function createOpenAiClient() {
  return new OpenAI({
    apiKey: env.OPENAI_API_KEY,
    ...(env.OPENAI_BASE_URL ? { baseURL: env.OPENAI_BASE_URL } : {}),
  });
}

/** 当前配置的聊天模型名（DeepSeek 示例：deepseek-chat） */
export function getOpenAiChatModel() {
  return env.OPENAI_MODEL;
}
