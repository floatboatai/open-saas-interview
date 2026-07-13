const JOB_HANDLE_RETENTION_MS = 3 * 60 * 1_000;

// LocalJobHandleRegistry bridges a live queue handle with its persisted job id.
export class LocalJobHandleRegistry {
  private readonly jobs = new Map<string, { cancel: () => Promise<unknown> }>();

  /** Retains one live cancellation handle for a bounded period. */
  register(jobId: string, job: { cancel: () => Promise<unknown> }): void {
    this.jobs.set(jobId, job);
    const cleanupTimer = setTimeout(() => {
      this.jobs.delete(jobId);
    }, JOB_HANDLE_RETENTION_MS);
    cleanupTimer.unref();
  }

  /** Cancels and removes a known handle while treating missing handles as idempotent. */
  async cancel(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    this.jobs.delete(jobId);
    await job.cancel();
  }
}
