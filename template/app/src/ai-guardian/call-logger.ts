/**
 * AI Guardian — 调用审计日志服务
 */
import { getTokenPrices } from "./config";
import { MODULE_NAME } from "./constants";
import { runInTransaction } from "./transaction";
import type { AuditLogDelegate, GuardExitInput } from "./types";

function calculateCost(
  promptTokens: number,
  completionTokens: number,
): number {
  const { promptPer1k, completionPer1k } = getTokenPrices();
  return (promptTokens / 1000) * promptPer1k + (completionTokens / 1000) * completionPer1k;
}

function maskUserId(userId: string): string {
  return `usr_***${userId.slice(-4)}`;
}

function sanitizeErrorMessage(message: string): string {
  return message
    .replace(/sk-[a-zA-Z0-9]{20,}/g, "sk-***REDACTED***")
    .replace(/key-[a-zA-Z0-9]{20,}/g, "key-***REDACTED***")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "***EMAIL_REDACTED***");
}

export class CallLogger {
  public static async record(
    input: GuardExitInput,
    auditDelegate: AuditLogDelegate,
  ): Promise<void> {
    const totalTokens = input.promptTokens + input.completionTokens;
    const estimatedCostUsd = calculateCost(
      input.promptTokens,
      input.completionTokens,
    );
    const sanitizedError = input.errorMessage
      ? sanitizeErrorMessage(input.errorMessage)
      : null;

    try {
      await runInTransaction(async (prisma) => {
        try {
          await prisma.aiAuditLog.delete({ where: { requestId: input.requestId } });
        } catch {
          // 占位记录可能不存在（Redis 模式下无占位写入），忽略
        }

        await prisma.aiAuditLog.create({
          data: {
            userId: input.userId,
            traceId: input.traceId,
            requestId: input.requestId,
            action: input.action,
            status: input.status,
            promptTokens: input.promptTokens,
            completionTokens: input.completionTokens,
            totalTokens,
            model: input.model,
            estimatedCostUsd,
            durationMs: input.durationMs,
            errorMessage: sanitizedError,
          },
        });
      });
    } catch (err) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "ERROR",
          module: MODULE_NAME,
          action: "audit_write_failed",
          traceId: input.traceId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }

    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: input.status === "SUCCESS" ? "INFO" : "ERROR",
        module: MODULE_NAME,
        action: "call_completed",
        traceId: input.traceId,
        userId: maskUserId(input.userId),
        aiAction: input.action,
        status: input.status,
        model: input.model,
        promptTokens: input.promptTokens,
        completionTokens: input.completionTokens,
        totalTokens,
        estimatedCostUsd,
        durationMs: input.durationMs,
      }),
    );
  }
}
