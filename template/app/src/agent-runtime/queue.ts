import { processAnimationAgentRun as processAnimationAgentRunJob } from "wasp/server/jobs";
import { LocalJobHandleRegistry } from "./queue-registry";

const activePgBossJobs = new LocalJobHandleRegistry();

export type EnqueuedAgentJob = {
  jobId: string;
};

// AgentJobQueue keeps workflow code independent from PgBoss or a future Redis queue.
export interface AgentJobQueue {
  /** Enqueues one durable Agent Run using a stable deduplication key. */
  enqueue(runId: string, key: string): Promise<EnqueuedAgentJob>;

  /** Requests cancellation when the concrete queue exposes that capability. */
  cancel(jobId: string): Promise<void>;
}

// PgBossAgentJobQueue adapts the Wasp-generated PgBoss job API.
export class PgBossAgentJobQueue implements AgentJobQueue {
  /** Submits a durable PgBoss job with a singleton key and crash retries. */
  async enqueue(runId: string, key: string): Promise<EnqueuedAgentJob> {
    const submittedJob = await processAnimationAgentRunJob.submit(
      { runId },
      {
        singletonKey: key,
        retryLimit: 2,
        retryDelay: 2,
        retryBackoff: true,
        expireInSeconds: 180,
      },
    );
    activePgBossJobs.register(submittedJob.jobId, submittedJob.pgBoss);
    return { jobId: submittedJob.jobId };
  }

  /** Cancels a locally submitted job and falls back to database cooperation after restart. */
  async cancel(jobId: string): Promise<void> {
    await activePgBossJobs.cancel(jobId);
  }
}
