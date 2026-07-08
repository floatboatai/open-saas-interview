import {
  getPendingCallTimeoutMs,
  getPendingCleanupBatchSize,
} from "./usagePolicy";
import { failAiCallAndRefund, listExpiredPendingAiCalls } from "./usageLedger";

export const cleanupPendingAiCallsJob = async (): Promise<void> => {
  const timeoutMs = getPendingCallTimeoutMs(process.env);
  const batchSize = getPendingCleanupBatchSize(process.env);
  const cutoff = new Date(Date.now() - timeoutMs);
  const pendingCalls = await listExpiredPendingAiCalls(cutoff, batchSize);

  for (const call of pendingCalls) {
    await failAiCallAndRefund({
      ledgerId: call.id,
      errorMessage: `AI call timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
    });
  }

  if (pendingCalls.length > 0) {
    console.info(
      `Cleaned up ${pendingCalls.length} expired pending AI calls.`,
    );
  }
};
