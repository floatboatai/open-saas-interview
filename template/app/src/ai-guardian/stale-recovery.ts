/**
 * AI Guardian — 僵死请求恢复
 *
 * 进程在 enter() 与 exit() 之间崩溃时，PROCESSING 占位记录和预扣配额可能残留。
 * 在下一次 enter() 前扫描并回滚超时占位，防止配额泄漏。
 */
import { getStaleReservationMs, getQuotaDateStringsForDate } from "./config";
import { MODULE_NAME } from "./constants";
import { runInTransaction } from "./transaction";
import type { AuditLogDelegate, UserDelegate } from "./types";

export async function recoverStaleReservations(
  userId: string,
  userDelegate: UserDelegate,
  auditDelegate: AuditLogDelegate,
): Promise<void> {
  const staleBefore = new Date(Date.now() - getStaleReservationMs());

  try {
    const staleRecords = await auditDelegate.findMany({
      where: {
        userId,
        status: "PROCESSING",
        createdAt: { lt: staleBefore },
      },
      take: 20,
    });

    if (staleRecords.length === 0) {
      return;
    }

    for (const record of staleRecords) {
      // 使用占位记录创建时刻的日期标记，避免跨日/跨月恢复时 WHERE 不匹配导致配额泄漏
      const { todayStr, currentMonth } = getQuotaDateStringsForDate(record.createdAt);

      try {
        await runInTransaction(async (prisma) => {
          await prisma.user.updateMany({
            where: {
              id: userId,
              AND: [
                { aiDailyCallDate: todayStr },
                { aiDailyCallCount: { gt: 0 } },
              ],
            },
            data: { aiDailyCallCount: { decrement: 1 } },
          });

          await prisma.user.updateMany({
            where: {
              id: userId,
              AND: [
                { aiMonthlyCallMonth: currentMonth },
                { aiMonthlyCallCount: { gt: 0 } },
              ],
            },
            data: { aiMonthlyCallCount: { decrement: 1 } },
          });

          await prisma.aiAuditLog.delete({
            where: { requestId: record.requestId },
          });
        });
      } catch (err) {
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "WARN",
            module: MODULE_NAME,
            action: "stale_reservation_recovery_failed",
            userId: `usr_***${userId.slice(-4)}`,
            requestId: record.requestId,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    }

    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "INFO",
        module: MODULE_NAME,
        action: "stale_reservations_recovered",
        userId: `usr_***${userId.slice(-4)}`,
        count: staleRecords.length,
      }),
    );
  } catch (err) {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "WARN",
        module: MODULE_NAME,
        action: "stale_reservation_scan_failed",
        userId: `usr_***${userId.slice(-4)}`,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}
