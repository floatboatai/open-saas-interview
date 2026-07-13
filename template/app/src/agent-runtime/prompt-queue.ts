import { processPromptOptimization as processPromptOptimizationJob } from "wasp/server/jobs";
import { LocalJobHandleRegistry } from "./queue-registry";

const activePromptJobs = new LocalJobHandleRegistry();

/** Isolates prompt optimization delivery from the current PgBoss adapter. */
export interface PromptOptimizationQueue {
  enqueue(jobId: string, key: string): Promise<{ jobId: string }>;
  cancel(jobId: string): Promise<void>;
}

/** Adapts the Wasp PgBoss prompt optimization job API. */
export class PgBossPromptOptimizationQueue implements PromptOptimizationQueue {
  /** Enqueues one optimization with a stable singleton key. */
  async enqueue(jobId: string, key: string): Promise<{ jobId: string }> {
    const submitted = await processPromptOptimizationJob.submit(
      { jobId },
      {
        singletonKey: key,
        retryLimit: 2,
        retryDelay: 2,
        retryBackoff: true,
        expireInSeconds: 90,
      },
    );
    activePromptJobs.register(submitted.jobId, submitted.pgBoss);
    return { jobId: submitted.jobId };
  }

  /** Cancels a locally retained PgBoss handle when available. */
  async cancel(jobId: string): Promise<void> {
    await activePromptJobs.cancel(jobId);
  }
}
