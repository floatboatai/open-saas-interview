/**
 * AI Guardian — Admin API 的 Zod 校验 Schema
 *
 * 定义管理后台查询接口的输入校验模型，
 * 通过 ensureArgsSchemaOrThrowHttpError 统一转换为 400 错误。
 */
import * as z from "zod";

/** getAiAuditLogs 查询参数 */
export const getAiAuditLogsSchema = z.object({
  userId: z.string().uuid().optional(),
  status: z
    .enum([
      "SUCCESS",
      "RATE_LIMITED",
      "QUOTA_EXCEEDED",
      "DUPLICATE",
      "CONCURRENCY_LOCK",
      "ERROR",
      "PROCESSING",
    ])
    .optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

export type GetAiAuditLogsInput = z.infer<typeof getAiAuditLogsSchema>;

/** getAiUsageStats 查询参数 */
export const getAiUsageStatsSchema = z.object({
  period: z.enum(["today", "7d", "30d", "90d"]).default("7d"),
  userId: z.string().uuid().optional(),
});

export type GetAiUsageStatsInput = z.infer<typeof getAiUsageStatsSchema>;
