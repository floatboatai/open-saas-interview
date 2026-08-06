import type {
  CleanupAiInvocationAttemptsJob,
  ReapExpiredAiInvocationsJob,
} from "wasp/server/jobs";
import { getAiControlRepository } from "./runtime";

export const reapExpiredAiInvocationsJob: ReapExpiredAiInvocationsJob<
  never,
  void
> = async () => {
  await getAiControlRepository().reapExpired(100);
};

export const cleanupAiInvocationAttemptsJob: CleanupAiInvocationAttemptsJob<
  never,
  void
> = async () => {
  await getAiControlRepository().cleanupAttempts(30, 1_000);
};
