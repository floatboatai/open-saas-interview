import { env } from "wasp/server";
import { type CleanupStuckPendingAiUsageLogsJob } from "wasp/server/jobs";
import { getAiEnvConfig } from "./env";
import { AI_USAGE_STATUS, failAiUsage } from "./usageControl";

export const cleanupStuckPendingAiUsageLogsJob: CleanupStuckPendingAiUsageLogsJob<
  never,
  void
> = async (_args, context) => {
  const { pendingLogTimeoutMs } = getAiEnvConfig(env);
  const cutoff = new Date(Date.now() - pendingLogTimeoutMs);

  const stuckLogs = await context.entities.AiUsageLog.findMany({
    where: {
      status: AI_USAGE_STATUS.Pending,
      createdAt: {
        lt: cutoff,
      },
    },
    select: {
      id: true,
      userId: true,
    },
  });

  if (stuckLogs.length === 0) {
    return;
  }

  for (const log of stuckLogs) {
    const user = await context.entities.User.findUnique({
      where: { id: log.userId },
      select: {
        subscriptionStatus: true,
      },
    });

    const isSubscribed =
      user?.subscriptionStatus === "active" ||
      user?.subscriptionStatus === "cancel_at_period_end";

    await failAiUsage({
      logId: log.id,
      userId: log.userId,
      shouldRefundCredit: !isSubscribed,
      errorMessage: `Request timed out after ${Math.round(pendingLogTimeoutMs / 1000)} seconds.`,
    });
  }

  await context.entities.Logs.create({
    data: {
      message: `Cleaned up ${stuckLogs.length} stuck pending AI usage logs.`,
      level: "job-info",
    },
  });
};
