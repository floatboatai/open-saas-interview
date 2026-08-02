import { prisma } from "wasp/server";
import type { RecoverStaleAiCallsJob } from "wasp/server/jobs";
import { PrismaAiUsageStore } from "./ai-usage/infrastructure/prismaAiUsageStore";
import { recordRecoveryTelemetry } from "./ai-usage/infrastructure/structuredAiTelemetry";

const aiUsageStore = new PrismaAiUsageStore(prisma);

export const recoverStaleAiCallsJob: RecoverStaleAiCallsJob<
  never,
  void
> = async () => {
  const recoveredCalls = await aiUsageStore.recoverExpiredBatch(100);

  await Promise.all(
    recoveredCalls.map((call) =>
      recordRecoveryTelemetry({
        userId: call.userId,
        requestId: call.requestId,
        callId: call.callId,
        operation: call.operation,
        errorCode: call.errorCode,
        actualCostMicros: call.actualCostMicros,
        costEstimated: call.status === "OUTCOME_UNKNOWN",
      }),
    ),
  );
};
