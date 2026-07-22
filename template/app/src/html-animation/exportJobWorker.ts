import { unlink } from "node:fs/promises";
import { prisma } from "wasp/server";
import type { ProcessAnimationExportJob } from "wasp/server/jobs";
import { getExportJobOutputPath } from "./exportStorage";
import { recordHtmlToVideo } from "./recordHtmlToVideo";

type ProcessArgs = {
  /** 导出任务 ID */
  exportJobId: string;
};

const CLAIM_POLL_MS = 3000;
const CLAIM_MAX_WAIT_MS = 30 * 60 * 1000;
/** 导出串行认领用的 advisory lock key（与业务表无关的固定整数） */
const EXPORT_CLAIM_LOCK_KEY = 0x48544d4c; // 'HTML'

/**
 * 后台处理单条导出任务：串行认领 → Playwright 录制 → FFmpeg 封装 → 回写状态。
 * 若另有 processing，则在本 worker 内轮询等待（配合全局少并发，落实串行）。
 */
export const processAnimationExportJob: ProcessAnimationExportJob<
  ProcessArgs,
  void
> = async (args, context) => {
  const exportJobId = args.exportJobId;
  if (!exportJobId) {
    return;
  }

  const claimed = await waitToClaimExportJob(exportJobId);
  if (!claimed) {
    return;
  }

  const job = await context.entities.ExportJob.findUnique({
    where: { id: exportJobId },
    include: { animationRecord: true },
  });

  if (!job || job.status !== "processing") {
    return;
  }

  const outputPath = getExportJobOutputPath(job.userId, job.id, job.format);

  try {
    await recordHtmlToVideo({
      html: job.animationRecord.html,
      width: job.width,
      height: job.height,
      durationSeconds: job.durationSeconds,
      format: job.format as "mp4" | "webm",
      outputPath,
    });

    await context.entities.ExportJob.update({
      where: { id: job.id },
      data: {
        status: "succeeded",
        filePath: outputPath,
        errorMessage: null,
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "导出失败，请稍后重试";
    console.error("processAnimationExportJob failed:", message);
    await rmQuietly(outputPath);
    await context.entities.ExportJob.update({
      where: { id: job.id },
      data: {
        status: "failed",
        errorMessage: message,
        filePath: null,
      },
    });
  }
};

async function rmQuietly(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch {
    // 半成品可能尚未写出，忽略
  }
}

/**
 * 轮询直到认领成功，或任务已不再是 queued。
 */
async function waitToClaimExportJob(exportJobId: string): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < CLAIM_MAX_WAIT_MS) {
    const result = await tryClaimExportJob(exportJobId);
    if (result === "claimed") {
      return true;
    }
    if (result === "skip") {
      return false;
    }
    await sleep(CLAIM_POLL_MS);
  }

  await prisma.exportJob.updateMany({
    where: { id: exportJobId, status: "queued" },
    data: {
      status: "failed",
      errorMessage: "导出排队超时，请重试",
    },
  });
  return false;
}

/**
 * 尝试将 queued 任务认领为 processing（带 advisory lock，保证全局串行）。
 */
async function tryClaimExportJob(
  exportJobId: string,
): Promise<"claimed" | "busy" | "skip"> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${EXPORT_CLAIM_LOCK_KEY})`;

    const current = await tx.exportJob.findUnique({
      where: { id: exportJobId },
    });
    if (!current || current.status !== "queued") {
      return "skip";
    }

    const busy = await tx.exportJob.findFirst({
      where: {
        status: "processing",
        id: { not: exportJobId },
      },
      select: { id: true, updatedAt: true },
    });

    if (busy) {
      // 超过 20 分钟仍 processing 视为卡死，释放以便后续任务继续
      const ageMs = Date.now() - busy.updatedAt.getTime();
      if (ageMs > 20 * 60 * 1000) {
        await tx.exportJob.update({
          where: { id: busy.id },
          data: {
            status: "failed",
            errorMessage: "导出超时（可能进程中断），请重试",
          },
        });
      } else {
        return "busy";
      }
    }

    await tx.exportJob.update({
      where: { id: exportJobId },
      data: { status: "processing", errorMessage: null },
    });
    return "claimed";
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
