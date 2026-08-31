import { beforeEach, describe, expect, it } from "vitest";
import { SimulatedFastEngine } from "../engine";
import {
  type DatabaseDelegate,
  type DatabaseJobRecord,
  VideoRenderScheduler,
} from "../scheduler";
import { RenderJobStatus } from "../types";

// In-Memory Database Delegate Mock
class MockDatabaseDelegate implements DatabaseDelegate {
  public jobs: Map<string, DatabaseJobRecord> = new Map();

  public createJob(
    data: Partial<DatabaseJobRecord> & { id: string },
  ): DatabaseJobRecord {
    const record: DatabaseJobRecord = {
      id: data.id,
      userId: data.userId ?? "user-1",
      title: data.title ?? "Test Animation",
      htmlContent: data.htmlContent ?? "<div><canvas></canvas></div>",
      durationSeconds: data.durationSeconds ?? 5,
      fps: data.fps ?? 30,
      width: data.width ?? 1280,
      height: data.height ?? 720,
      format: data.format ?? "MP4",
      status: data.status ?? RenderJobStatus.PENDING,
      progress: data.progress ?? 0,
      currentStep: data.currentStep ?? null,
      videoUrl: data.videoUrl ?? null,
      videoSize: data.videoSize ?? null,
      mimeType: data.mimeType ?? null,
      retryCount: data.retryCount ?? 0,
      maxRetries: data.maxRetries ?? 3,
      errorMessage: data.errorMessage ?? null,
      startedAt: data.startedAt ?? null,
      completedAt: data.completedAt ?? null,
      createdAt: data.createdAt ?? new Date(),
      updatedAt: data.updatedAt ?? new Date(),
    };
    this.jobs.set(record.id, record);
    return record;
  }

  public videoRenderJob = {
    findUnique: async ({ where }: { where: { id: string } }) => {
      const job = this.jobs.get(where.id);
      return job ? { ...job } : null;
    },
    findMany: async (args?: {
      where?: Record<string, unknown>;
      orderBy?: Record<string, "asc" | "desc">;
      take?: number;
    }) => {
      let list = Array.from(this.jobs.values());
      if (args?.where?.status) {
        list = list.filter((j) => j.status === args.where!.status);
      }
      if (
        args?.where?.id &&
        typeof args.where.id === "object" &&
        "notIn" in args.where.id
      ) {
        const notIn = args.where.id.notIn as string[];
        list = list.filter((j) => !notIn.includes(j.id));
      }
      if (
        args?.where?.updatedAt &&
        typeof args.where.updatedAt === "object" &&
        "lt" in args.where.updatedAt
      ) {
        const cutoff = args.where.updatedAt.lt as Date;
        list = list.filter((j) => j.updatedAt < cutoff);
      }
      if (args?.take) {
        list = list.slice(0, args.take);
      }
      return list.map((j) => ({ ...j }));
    },
    update: async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => {
      const job = this.jobs.get(where.id);
      if (!job) throw new Error(`Job not found: ${where.id}`);
      const updated: DatabaseJobRecord = {
        ...job,
        ...(data as Record<string, unknown>),
        updatedAt: new Date(),
      };
      this.jobs.set(where.id, updated);
      return { ...updated };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      const job = this.jobs.get(where.id);
      if (!job) throw new Error(`Job not found: ${where.id}`);
      this.jobs.delete(where.id);
      return { ...job };
    },
  };
}

describe("VideoRenderScheduler", () => {
  let mockDb: MockDatabaseDelegate;
  let fastEngine: SimulatedFastEngine;
  let scheduler: VideoRenderScheduler;

  beforeEach(() => {
    mockDb = new MockDatabaseDelegate();
    fastEngine = new SimulatedFastEngine({ stepDelayMs: 0 });
    scheduler = new VideoRenderScheduler({
      maxConcurrency: 2,
      engine: fastEngine,
      db: mockDb,
      staleJobTimeoutMs: 5000,
    });
  });

  it("should successfully execute a job through Happy Path to COMPLETED", async () => {
    mockDb.createJob({ id: "happy-job-1" });

    await scheduler.executeJob("happy-job-1");

    const finishedJob = await mockDb.videoRenderJob.findUnique({
      where: { id: "happy-job-1" },
    });

    expect(finishedJob).toBeDefined();
    expect(finishedJob?.status).toBe(RenderJobStatus.COMPLETED);
    expect(finishedJob?.progress).toBe(100);
    expect(finishedJob?.videoUrl).toContain("/video-happy-job-1.mp4");
    expect(finishedJob?.videoSize).toBeGreaterThan(0);
    expect(finishedJob?.mimeType).toBe("video/mp4");
    expect(finishedJob?.completedAt).toBeDefined();
  });

  it("should respect max concurrency limit during processQueue", async () => {
    mockDb.createJob({ id: "queue-job-1" });
    mockDb.createJob({ id: "queue-job-2" });
    mockDb.createJob({ id: "queue-job-3" });

    // Custom engine with small delay to observe concurrency
    const delayedEngine = new SimulatedFastEngine({ stepDelayMs: 30 });
    scheduler.setEngine(delayedEngine);

    const queuePromise = scheduler.processQueue();

    // Max concurrency is 2, so active jobs should not exceed 2
    expect(scheduler.getActiveJobsCount()).toBeLessThanOrEqual(2);

    await queuePromise;
  });

  it("should trigger exponential backoff retry on transient crash", async () => {
    mockDb.createJob({
      id: "retry-job-1",
      htmlContent: "<div><!-- TRIGGER_TRANSIENT_CRASH --></div>",
      retryCount: 0,
      maxRetries: 3,
    });

    await scheduler.executeJob("retry-job-1");

    const retriedJob = await mockDb.videoRenderJob.findUnique({
      where: { id: "retry-job-1" },
    });

    // Should increment retryCount and reset to PENDING
    expect(retriedJob?.retryCount).toBe(1);
    expect(retriedJob?.status).toBe(RenderJobStatus.PENDING);
    expect(retriedJob?.errorMessage).toContain("TRANSIENT_OOM_CRASH");
  });

  it("should permanently transition to FAILED when max retries are exhausted", async () => {
    mockDb.createJob({
      id: "exhaust-job-1",
      htmlContent: "<div><!-- TRIGGER_TRANSIENT_CRASH --></div>",
      retryCount: 3,
      maxRetries: 3,
    });

    await scheduler.executeJob("exhaust-job-1");

    const failedJob = await mockDb.videoRenderJob.findUnique({
      where: { id: "exhaust-job-1" },
    });

    expect(failedJob?.status).toBe(RenderJobStatus.FAILED);
    expect(failedJob?.errorMessage).toContain("TRANSIENT_OOM_CRASH");
    expect(failedJob?.completedAt).toBeDefined();
  });

  it("should immediately transition to FAILED on fatal syntax errors without retrying", async () => {
    mockDb.createJob({
      id: "fatal-job-1",
      htmlContent: "<div><!-- TRIGGER_FATAL_ERROR --></div>",
      retryCount: 0,
      maxRetries: 3,
    });

    await scheduler.executeJob("fatal-job-1");

    const failedJob = await mockDb.videoRenderJob.findUnique({
      where: { id: "fatal-job-1" },
    });

    // Fatal error should not retry
    expect(failedJob?.status).toBe(RenderJobStatus.FAILED);
    expect(failedJob?.retryCount).toBe(0);
    expect(failedJob?.errorMessage).toContain("FATAL_SYNTAX_ERROR");
  });

  it("should support manual retry of failed jobs", async () => {
    mockDb.createJob({
      id: "failed-to-retry",
      status: RenderJobStatus.FAILED,
      retryCount: 3,
      errorMessage: "Some previous error",
    });

    const retried = await scheduler.retryJob("failed-to-retry");

    expect(retried.status).toBe(RenderJobStatus.PENDING);
    expect(retried.retryCount).toBe(0);
    expect(retried.errorMessage).toBeNull();
  });

  it("should support cancellation of pending jobs", async () => {
    mockDb.createJob({
      id: "cancel-me",
      status: RenderJobStatus.PENDING,
    });

    const cancelled = await scheduler.cancelJob("cancel-me");

    expect(cancelled.status).toBe(RenderJobStatus.CANCELLED);
    expect(cancelled.errorMessage).toBe("Job cancelled by user");
  });

  it("should recover stale jobs using Watchdog", async () => {
    const tenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);
    mockDb.createJob({
      id: "zombie-job-1",
      status: RenderJobStatus.PROCESSING,
      updatedAt: tenMinutesAgo,
      retryCount: 0,
      maxRetries: 2,
    });

    const recoveredCount = await scheduler.runWatchdog();

    expect(recoveredCount).toBe(1);

    const recoveredJob = await mockDb.videoRenderJob.findUnique({
      where: { id: "zombie-job-1" },
    });

    // Stale job should have been recovered and re-queued
    expect(recoveredJob?.status).toBe(RenderJobStatus.PENDING);
    expect(recoveredJob?.retryCount).toBe(1);
    expect(recoveredJob?.errorMessage).toContain("TIMEOUT_ERROR");
  });
});
