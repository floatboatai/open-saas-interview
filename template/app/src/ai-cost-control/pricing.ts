/**
 * AI 模型定价表 与 成本估算函数
 *
 * 💡 Token = LLM 调用的计费单位，约 0.75 个英文单词 / 0.5 个中文字
 * 💡 prompt tokens = 你发给 AI 的内容（输入）
 * 💡 completion tokens = AI 回复的内容（输出）
 * 💡 费用 = (prompt_tokens / 1000 * 输入单价) + (completion_tokens / 1000 * 输出单价)
 */

/** 每 1000 tokens 的美元价格 */
interface TokenPrice {
  prompt: number;
  completion: number;
}

export const MODEL_PRICING: Record<string, TokenPrice> = {
  'gpt-4':           { prompt: 0.03,  completion: 0.06 },
  'gpt-4-turbo':     { prompt: 0.01,  completion: 0.03 },
  'gpt-3.5-turbo':   { prompt: 0.0005, completion: 0.0015 },
  'claude-3-opus':   { prompt: 0.015, completion: 0.075 },
  'claude-3-sonnet': { prompt: 0.003, completion: 0.015 },
  'deepseek-chat':   { prompt: 0.00014, completion: 0.00028 },
};

/** OpenAI API 返回的 usage 对象结构 */
export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

/**
 * 根据模型和实际 Token 消耗，计算费用（美元）
 * 💡 每种模型的定价不同，gpt-4 比 deepseek 贵 200 倍以上
 */
export function calculateCost(
  model: string,
  usage: TokenUsage,
): number {
  const pricing = MODEL_PRICING[model] ?? MODEL_PRICING['gpt-3.5-turbo'];
  return (
    (usage.prompt_tokens / 1000) * pricing.prompt +
    (usage.completion_tokens / 1000) * pricing.completion
  );
}

/**
 * 预估一次 AI 调用的 credits 消耗（保守估计，往高了估）
 * 💡 预估的作用：在调 API 之前先扣额度，防止并发绕过
 * 💡 预扣多了后期退差额，预扣少了用户不受损
 */
export function estimateCost(
  model: string,
  _action: string,
): number {
  // 保守估计：假设每次调用消耗约 500 prompt + 2000 completion tokens
  // 实际消耗会在成功回调里精确计算并退差额
  const conservativePromptTokens = 500;
  const conservativeCompletionTokens = 2000;

  return calculateCost(model, {
    prompt_tokens: conservativePromptTokens,
    completion_tokens: conservativeCompletionTokens,
    total_tokens: conservativePromptTokens + conservativeCompletionTokens,
  });
}

/**
 * 将美元费用转换为 credits（1 credit ≈ $0.01）
 * 💡 现有系统 1 credit 扣 1 次调用，扩展到按成本扣 credits
 */
export function costToCredits(costUsd: number): number {
  const CENTS_PER_CREDIT = 1; // 1 cent per credit
  return Math.ceil(costUsd * 100 / CENTS_PER_CREDIT);
}
