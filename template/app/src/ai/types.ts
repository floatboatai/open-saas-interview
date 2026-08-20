export type AiProviderUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

export type AiCostGuardOptions<T> = {
  userId: string;
  action: string;
  idempotencyKey: string;
  provider: string;
  model: string;
  promptText: string;
  skipCreditDeduction: boolean;
  estimatedCompletionTokens?: number;
  execute: () => Promise<{ result: T; usage: AiProviderUsage }>;
};

export type AiCostGuardResult<T> = {
  result: T;
  requestId: string;
  usage: AiProviderUsage & { cost: number };
  fromCache: boolean;
};

export type AiCreditStatus = {
  balance: number;
  dailyLimit: number;
  dailyUsed: number;
  pendingRequests: number;
  maxConcurrent: number;
};
