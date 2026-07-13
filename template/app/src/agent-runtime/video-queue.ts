import { processAnimationVideo as processAnimationVideoJob } from "wasp/server/jobs";
import { LocalJobHandleRegistry } from "./queue-registry";

const activeVideoJobs = new LocalJobHandleRegistry();

/** Keeps video delivery independent from PgBoss or a future queue adapter. */
export interface AnimationVideoQueue {
  enqueue(jobId: string, key: string): Promise<{ jobId: string }>;
  cancel(jobId: string): Promise<void>;
}

/** Adapts the Wasp PgBoss job API to the video runtime boundary. */
export class PgBossAnimationVideoQueue implements AnimationVideoQueue {
  /** Enqueues one video with a stable singleton key and one crash retry. */
  async enqueue(jobId: string, key: string): Promise<{ jobId: string }> {
    const submitted = await processAnimationVideoJob.submit(
      { jobId },
      {
        singletonKey: key,
        retryLimit: 1,
        retryDelay: 5,
        retryBackoff: true,
        expireInSeconds: 360,
      },
    );
    activeVideoJobs.register(submitted.jobId, submitted.pgBoss);
    return { jobId: submitted.jobId };
  }

  /** Cancels the live local delivery handle when it remains available. */
  async cancel(jobId: string): Promise<void> {
    await activeVideoJobs.cancel(jobId);
  }
}
