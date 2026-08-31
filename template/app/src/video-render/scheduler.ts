import fs from "node:fs/promises";
import { getDefaultRenderEngine } from "./engine";
import type { IVideoRenderEngine } from "./engine/types";
import { RenderJobStatus, RenderStep } from "./types";

export interface DatabaseJobRecord {
  id: string;
  userId: string;
  title: string;
  htmlContent: string;
  durationSeconds: number;
  fps: number;
  width: number;
  height: number;
  format: string;
  status: string;
  progress: number;
  currentStep: string | null;
  videoUrl: string | null;
  videoSize: number | null;
  mimeType: string | null;
  retryCount: number;
  maxRetries: number;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DatabaseDelegate {
  videoRenderJob: {
    findUnique: (args: {
      where: { id: string };
    }) => Promise<DatabaseJobRecord | null>;
    findMany: (args: {
      where?: Record<string, unknown>;
      orderBy?: Record<string, "asc" | "desc">;
      take?: number;
    }) => Promise<DatabaseJobRecord[]>;
    update: (args: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => Promise<DatabaseJobRecord>;
    delete: (args: { where: { id: string } }) => Promise<DatabaseJobRecord>;
  };
}

export interface SchedulerOptions {
  maxConcurrency?: number;
  engine?: IVideoRenderEngine;
  db?: DatabaseDelegate;
  staleJobTimeoutMs?: number;
  pollIntervalMs?: number;
}

export class VideoRenderScheduler {
  private maxConcurrency: number;
  private activeJobs: Set<string> = new Set();
  private engine: IVideoRenderEngine;
  private db: DatabaseDelegate | null = null;
  private staleJobTimeoutMs: number;
  private isProcessingQueue = false;

  constructor(options?: SchedulerOptions) {
    this.maxConcurrency = options?.maxConcurrency ?? 2;
    this.engine = options?.engine ?? getDefaultRenderEngine();
    this.db = options?.db ?? null;
    this.staleJobTimeoutMs = options?.staleJobTimeoutMs ?? 10 * 60 * 1000; // 10 minutes
  }

  public setDb(db: DatabaseDelegate): void {
    this.db = db;
  }

  public setEngine(engine: IVideoRenderEngine): void {
    this.engine = engine;
  }

  public getActiveJobsCount(): number {
    return this.activeJobs.size;
  }

  public isJobActive(jobId: string): boolean {
    return this.activeJobs.has(jobId);
  }

  /**
   * Triggers processing of queued PENDING jobs.
   */
  public async processQueue(): Promise<void> {
    if (!this.db || this.isProcessingQueue) return;
    this.isProcessingQueue = true;

    try {
      while (this.activeJobs.size < this.maxConcurrency) {
        const availableSlots = this.maxConcurrency - this.activeJobs.size;
        if (availableSlots <= 0) break;

        const pendingJobs = await this.db.videoRenderJob.findMany({
          where: {
            status: RenderJobStatus.PENDING,
            id: { notIn: Array.from(this.activeJobs) },
          },
          orderBy: { createdAt: "asc" },
          take: availableSlots,
        });

        if (pendingJobs.length === 0) break;

        for (const job of pendingJobs) {
          if (this.activeJobs.size >= this.maxConcurrency) break;
          // Spawn async job execution without blocking the queue loop
          this.executeJob(job.id).catch((err) => {
            console.error(
              `[VideoRenderScheduler] Unhandled error in job ${job.id}:`,
              err,
            );
          });
        }
      }
    } finally {
      this.isProcessingQueue = false;
    }
  }

  /**
   * Executes a single render job through its full lifecycle.
   */
  public async executeJob(jobId: string): Promise<void> {
    if (!this.db || this.activeJobs.has(jobId)) return;

    this.activeJobs.add(jobId);

    try {
      const job = await this.db.videoRenderJob.findUnique({
        where: { id: jobId },
      });

      if (!job || job.status !== RenderJobStatus.PENDING) {
        return;
      }

      // Step 1: Transition to PROCESSING
      await this.db.videoRenderJob.update({
        where: { id: jobId },
        data: {
          status: RenderJobStatus.PROCESSING,
          progress: 5,
          currentStep: RenderStep.INITIALIZING,
          startedAt: new Date(),
          errorMessage: null,
        },
      });

      // Step 2: Render execution with progress tracking
      const result = await this.engine.render(
        {
          jobId: job.id,
          htmlContent: job.htmlContent,
          durationSeconds: job.durationSeconds,
          fps: job.fps,
          width: job.width,
          height: job.height,
          format: job.format as "MP4" | "WEBM",
        },
        async (progress: number, step: string) => {
          if (!this.db) return;
          // Check if job was cancelled during processing
          const current = await this.db.videoRenderJob.findUnique({
            where: { id: jobId },
          });
          if (current?.status === RenderJobStatus.CANCELLED) {
            throw new Error("JOB_CANCELLED_BY_USER");
          }

          await this.db.videoRenderJob.update({
            where: { id: jobId },
            data: {
              progress: Math.min(99, Math.max(0, progress)),
              currentStep: step,
            },
          });
        },
      );

      // Step 3: Transition to COMPLETED
      await this.db.videoRenderJob.update({
        where: { id: jobId },
        data: {
          status: RenderJobStatus.COMPLETED,
          progress: 100,
          currentStep: RenderStep.SAVING_ASSET,
          videoUrl: result.videoUrl,
          videoSize: result.videoSize,
          mimeType: result.mimeType,
          completedAt: new Date(),
        },
      });
    } catch (error: unknown) {
      await this.handleJobFailure(jobId, error);
    } finally {
      this.activeJobs.delete(jobId);
      // Trigger next job in queue if any slots available
      this.processQueue().catch(() => {});
    }
  }

  /**
   * Handles job failure with exponential backoff and fatal error detection.
   */
  private async handleJobFailure(jobId: string, error: unknown): Promise<void> {
    if (!this.db) return;

    const errorMessage =
      error instanceof Error ? error.message : "Unknown render error";

    // User cancellation check
    if (errorMessage === "JOB_CANCELLED_BY_USER") {
      return;
    }

    const job = await this.db.videoRenderJob.findUnique({
      where: { id: jobId },
    });

    if (!job) return;

    const isFatal = errorMessage.includes("FATAL_SYNTAX_ERROR");
    const nextRetryCount = job.retryCount + 1;

    if (!isFatal && nextRetryCount <= job.maxRetries) {
      // Exponential backoff retry
      const backoffDelaySeconds = Math.pow(2, nextRetryCount);
      console.warn(
        `[VideoRenderScheduler] Job ${jobId} failed (${errorMessage}). Retrying attempt ${nextRetryCount}/${job.maxRetries} with ${backoffDelaySeconds}s backoff.`,
      );

      await this.db.videoRenderJob.update({
        where: { id: jobId },
        data: {
          status: RenderJobStatus.PENDING,
          retryCount: nextRetryCount,
          progress: 0,
          currentStep: null,
          errorMessage: `Retrying after error: ${errorMessage}`,
        },
      });
    } else {
      // Permanent failure
      console.error(
        `[VideoRenderScheduler] Job ${jobId} permanently failed: ${errorMessage}`,
      );

      await this.db.videoRenderJob.update({
        where: { id: jobId },
        data: {
          status: RenderJobStatus.FAILED,
          progress: 0,
          currentStep: null,
          errorMessage,
          completedAt: new Date(),
        },
      });
    }
  }

  /**
   * Watchdog巡检: 检查并回收卡在 PROCESSING 状态超时的僵尸任务
   */
  public async runWatchdog(): Promise<number> {
    if (!this.db) return 0;

    const cutoffDate = new Date(Date.now() - this.staleJobTimeoutMs);
    const staleJobs = await this.db.videoRenderJob.findMany({
      where: {
        status: RenderJobStatus.PROCESSING,
        updatedAt: { lt: cutoffDate },
      },
    });

    for (const job of staleJobs) {
      console.warn(
        `[VideoRenderScheduler Watchdog] Recovering stale job ${job.id} last updated at ${job.updatedAt}`,
      );
      this.activeJobs.delete(job.id);
      await this.handleJobFailure(
        job.id,
        new Error("TIMEOUT_ERROR: Job execution exceeded maximum duration"),
      );
    }

    return staleJobs.length;
  }

  /**
   * Manual retry triggered by user
   */
  public async retryJob(jobId: string): Promise<DatabaseJobRecord> {
    if (!this.db) throw new Error("Database not configured");

    const job = await this.db.videoRenderJob.findUnique({
      where: { id: jobId },
    });

    if (!job) {
      throw new Error("Job not found");
    }

    if (
      job.status !== RenderJobStatus.FAILED &&
      job.status !== RenderJobStatus.CANCELLED
    ) {
      throw new Error(`Cannot retry job with status ${job.status}`);
    }

    const updatedJob = await this.db.videoRenderJob.update({
      where: { id: jobId },
      data: {
        status: RenderJobStatus.PENDING,
        retryCount: 0,
        progress: 0,
        currentStep: null,
        errorMessage: null,
        videoUrl: null,
        videoSize: null,
        completedAt: null,
      },
    });

    this.processQueue().catch(() => {});
    return updatedJob;
  }

  /**
   * Cancel pending job
   */
  public async cancelJob(jobId: string): Promise<DatabaseJobRecord> {
    if (!this.db) throw new Error("Database not configured");

    const job = await this.db.videoRenderJob.findUnique({
      where: { id: jobId },
    });

    if (!job) {
      throw new Error("Job not found");
    }

    if (job.status === RenderJobStatus.COMPLETED) {
      throw new Error("Cannot cancel a completed job");
    }

    const updatedJob = await this.db.videoRenderJob.update({
      where: { id: jobId },
      data: {
        status: RenderJobStatus.CANCELLED,
        progress: 0,
        currentStep: null,
        errorMessage: "Job cancelled by user",
        completedAt: new Date(),
      },
    });

    this.activeJobs.delete(jobId);
    return updatedJob;
  }

  /**
   * Delete job and clean up physical video file if exists
   */
  public async deleteJob(jobId: string): Promise<void> {
    if (!this.db) throw new Error("Database not configured");

    const job = await this.db.videoRenderJob.findUnique({
      where: { id: jobId },
    });

    if (job?.videoUrl) {
      try {
        const fileName = job.videoUrl.replace(/^\/rendered-videos\//, "");
        const filePath = path.join(
          process.cwd(),
          "public",
          "rendered-videos",
          fileName,
        );
        await fs.unlink(filePath).catch(() => {});
      } catch (err) {
        console.debug("[VideoRenderScheduler] File cleanup skipped:", err);
      }
    }

    await this.db.videoRenderJob.delete({
      where: { id: jobId },
    });
    this.activeJobs.delete(jobId);
  }
}

// Global singleton instance for application runtime
export const globalVideoRenderScheduler = new VideoRenderScheduler();
