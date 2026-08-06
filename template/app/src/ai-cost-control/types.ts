import * as z from 'zod';

/** AI 调用状态枚举 */
export const aiCallStatusSchema = z.enum([
  'success',
  'error',
  'rate_limited',
  'insufficient_credits',
]);

export type AiCallStatus = z.infer<typeof aiCallStatusSchema>;

/** 调用日志查询筛选条件 */
export const getAICallLogsInputSchema = z.object({
  userId: z.string().optional(),
  status: aiCallStatusSchema.optional(),
  action: z.string().optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

export type GetAICallLogsInput = z.infer<typeof getAICallLogsInputSchema>;

/** 调用日志单条记录 */
export type AICallLogItem = {
  id: string;
  createdAt: Date;
  userId: string;
  userEmail?: string;
  action: string;
  model: string;
  provider: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
  status: string;
  errorMessage?: string;
};

/** 成本统计 */
export type CostStats = {
  todayCalls: number;
  todaySuccessCalls: number;
  todayErrorCalls: number;
  todayRateLimitedCalls: number;
  todayCostUsd: number;
  monthCostUsd: number;
  totalCostUsd: number;
  totalCalls: number;
};
