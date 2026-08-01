/**
 * @author fxbin
 * @description AI Provider 配置解析
 *
 * 客户端构造与成本账本共享同一份 provider 配置，
 * 集中管理 model 与 baseURL，避免将 provider 专属 model 发送到错误 endpoint。
 */

/** 默认 AI 模型名 */
export const DEFAULT_AI_MODEL = "gpt-3.5-turbo";
/** 默认单次请求超时时间（毫秒） */
export const DEFAULT_AI_REQUEST_TIMEOUT_MS = 45_000;
/** 租约宽限时间（毫秒），客户端 timeout 之外额外留出的清理缓冲 */
export const AI_CALL_LEASE_GRACE_MS = 30_000;

export interface AiProviderConfigInput {
  /** API Key */
  apiKey: string;
  /** 自定义 endpoint，省略时使用 OpenAI 默认 */
  baseURL?: string;
  /** 模型名，省略时使用默认模型 */
  model?: string;
  /** 请求超时时间（毫秒），省略时使用默认值 */
  timeoutMs?: number;
}

export interface AiProviderConfig {
  /** API Key（已 trim） */
  apiKey: string;
  /** 自定义 endpoint */
  baseURL?: string;
  /** 模型名 */
  model: string;
  /** 请求超时时间（毫秒） */
  timeoutMs: number;
  /** 租约总时长（毫秒）= timeoutMs + grace */
  leaseDurationMs: number;
}

/**
 * 解析并校验 AI provider 配置
 *
 * 校验项：
 * - apiKey 非空
 * - timeoutMs 在 5000~120000 之间
 * - baseURL 为合法绝对 URL（若提供）
 * - DeepSeek model 与 endpoint 必须成对出现，避免配置错配
 *
 * @param input 原始配置输入
 * @returns 校验后的 provider 配置
 */
export function resolveAiProviderConfig(
  input: AiProviderConfigInput,
): AiProviderConfig {
  const apiKey = input.apiKey.trim();
  const baseURL = input.baseURL?.trim().replace(/\/+$/, "") || undefined;
  const model = input.model?.trim() || DEFAULT_AI_MODEL;
  const timeoutMs = input.timeoutMs ?? DEFAULT_AI_REQUEST_TIMEOUT_MS;

  if (!apiKey) {
    throw new Error("OPENAI_API_KEY must not be empty");
  }
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 5_000 ||
    timeoutMs > 120_000
  ) {
    throw new Error(
      "OPENAI_REQUEST_TIMEOUT_MS must be an integer between 5000 and 120000",
    );
  }

  let endpointHostname: string | undefined;
  if (baseURL) {
    try {
      endpointHostname = new URL(baseURL).hostname;
    } catch {
      throw new Error("OPENAI_BASE_URL must be a valid absolute URL");
    }
  }

  const usesDeepSeekModel = model.startsWith("deepseek-");
  const usesDeepSeekEndpoint = endpointHostname === "api.deepseek.com";
  if (usesDeepSeekModel && !usesDeepSeekEndpoint) {
    throw new Error(
      "DeepSeek models require OPENAI_BASE_URL=https://api.deepseek.com",
    );
  }
  if (usesDeepSeekEndpoint && !usesDeepSeekModel) {
    throw new Error(
      "The DeepSeek endpoint requires an OPENAI_MODEL beginning with deepseek-",
    );
  }

  return {
    apiKey,
    baseURL,
    model,
    timeoutMs,
    leaseDurationMs: timeoutMs + AI_CALL_LEASE_GRACE_MS,
  };
}
