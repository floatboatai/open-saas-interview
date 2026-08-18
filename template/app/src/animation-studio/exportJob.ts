import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { prisma } from "wasp/server";
import type { RenderAnimationExportJob } from "wasp/server/jobs";
import {
  AnimationExportCanceledError,
  renderAnimationVideo,
} from "./exportRenderer";
import { storeAnimationExport } from "./exportStorage";

type RenderAnimationExportArgs = {
  exportId: string;
};

export const renderAnimationExportJob: RenderAnimationExportJob<
  RenderAnimationExportArgs,
  void
> = async (args, context) => {
  const exportRecord = await context.entities.AnimationExport.findUnique({
    where: { id: args.exportId },
    include: {
      animation: true,
      user: true,
    },
  });

  if (!exportRecord || exportRecord.status === "CANCELED") {
    return;
  }

  if (exportRecord.status === "CANCELING") {
    await finalizeCanceledExport(exportRecord.id);
    return;
  }

  if (exportRecord.status !== "QUEUED") {
    return;
  }

  await context.entities.AnimationExport.update({
    where: { id: exportRecord.id },
    data: {
      status: "RENDERING",
      stage: "RENDERING",
      progress: 5,
      startedAt: new Date(),
      errorMessage: null,
    },
  });

  const workDir = await mkdtemp(path.join(tmpdir(), "animation-export-job-"));

  try {
    let lastProgress = -1;
    const rendered = await renderAnimationVideo({
      exportId: exportRecord.id,
      format: exportRecord.format as "MP4" | "WEBM",
      animation: exportRecord.animation,
      exportWidth: exportRecord.width,
      exportHeight: exportRecord.height,
      fps: exportRecord.fps,
      loops: exportRecord.loops,
      workDir,
      onProgress: async ({ stage, progress }) => {
        if (progress - lastProgress < 5) {
          return;
        }
        lastProgress = progress;
        await context.entities.AnimationExport.updateMany({
          where: {
            id: exportRecord.id,
            status: { in: ["RENDERING", "ENCODING", "CANCELING"] },
          },
          data: {
            status: stage === "ENCODING" ? "ENCODING" : "RENDERING",
            stage,
            progress,
          },
        });
      },
      shouldCancel: async () => {
        const current = await context.entities.AnimationExport.findUnique({
          where: { id: exportRecord.id },
          select: { status: true },
        });
        return current?.status === "CANCELING";
      },
    });

    const stored = await storeAnimationExport({
      sourceFilePath: rendered.filePath,
      userId: exportRecord.userId,
      exportId: exportRecord.id,
      format: exportRecord.format as "MP4" | "WEBM",
    });

    await context.entities.AnimationExport.update({
      where: { id: exportRecord.id },
      data: {
        status: "SUCCEEDED",
        stage: "COMPLETED",
        progress: 100,
        outputS3Key: stored.storageKey,
        fileSizeBytes: stored.fileSizeBytes,
        completedAt: new Date(),
        errorMessage: null,
      },
    });
  } catch (error) {
    if (error instanceof AnimationExportCanceledError) {
      await finalizeCanceledExport(exportRecord.id);
    } else {
      const message = (
        error instanceof Error ? error.message : "Unknown export error"
      ).slice(0, 500);
      await failExportAndRefund(exportRecord.id, exportRecord.userId, message);
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
};

async function finalizeCanceledExport(exportId: string) {
  const updated = await prisma.animationExport.updateMany({
    where: {
      id: exportId,
      status: "CANCELING",
    },
    data: {
      status: "CANCELED",
      stage: "CANCELED",
      completedAt: new Date(),
    },
  });

  if (updated.count === 1) {
    const exportRecord = await prisma.animationExport.findUniqueOrThrow({
      where: { id: exportId },
    });
    await refundExportCredit(exportRecord.id, exportRecord.userId);
  }
}

async function refundExportCredit(exportId: string, userId: string) {
  await prisma.$transaction(async (tx) => {
    const updated = await tx.animationExport.updateMany({
      where: {
        id: exportId,
        userId,
        creditReserved: true,
        creditRefunded: false,
      },
      data: { creditRefunded: true },
    });
    if (updated.count === 1) {
      await tx.user.updateMany({
        where: { id: userId },
        data: { credits: { increment: 1 } },
      });
    }
  });
}

async function failExportAndRefund(
  exportId: string,
  userId: string,
  errorMessage: string,
) {
  await prisma.$transaction(async (tx) => {
    await tx.animationExport.update({
      where: { id: exportId },
      data: {
        status: "FAILED",
        stage: "FAILED",
        errorMessage,
        completedAt: new Date(),
      },
    });

    const refund = await tx.animationExport.updateMany({
      where: {
        id: exportId,
        userId,
        creditReserved: true,
        creditRefunded: false,
      },
      data: { creditRefunded: true },
    });
    if (refund.count === 1) {
      await tx.user.updateMany({
        where: { id: userId },
        data: { credits: { increment: 1 } },
      });
    }
  });
}
