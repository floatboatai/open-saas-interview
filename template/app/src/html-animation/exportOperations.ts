import type { ExportJob } from "wasp/entities";
import { HttpError } from "wasp/server";
import { processAnimationExportJob } from "wasp/server/jobs";
import type {
  CreateExportJob,
  DeleteExportJob,
  GetExportJobsForAnimation,
  RetryExportJob,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  DEFAULT_EXPORT_DURATION,
  DEFAULT_EXPORT_FORMAT,
  DEFAULT_EXPORT_RESOLUTION,
  EXPORT_DURATIONS,
  EXPORT_FORMATS,
  EXPORT_FPS,
  EXPORT_RESOLUTIONS,
  findExportResolution,
} from "./exportConstants";
import {
  deleteExportVideoFile,
  getExportJobOutputPath,
} from "./exportStorage";

const createExportJobInputSchema = z.object({
  animationRecordId: z.string().min(1),
  format: z.enum(EXPORT_FORMATS).default(DEFAULT_EXPORT_FORMAT),
  durationSeconds: z
    .number()
    .int()
    .refine(
      (v): v is (typeof EXPORT_DURATIONS)[number] =>
        (EXPORT_DURATIONS as readonly number[]).includes(v),
      { message: "时长仅支持 5 / 10 / 15 秒" },
    )
    .default(DEFAULT_EXPORT_DURATION),
  width: z
    .number()
    .int()
    .default(DEFAULT_EXPORT_RESOLUTION.width),
  height: z
    .number()
    .int()
    .default(DEFAULT_EXPORT_RESOLUTION.height),
});

type CreateExportJobInput = z.infer<typeof createExportJobInputSchema>;

/**
 * 为指定动画记录创建导出任务并提交后台 Job。不扣 AI credit。
 */
export const createExportJob: CreateExportJob<
  CreateExportJobInput,
  ExportJob
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const args = ensureArgsSchemaOrThrowHttpError(
    createExportJobInputSchema,
    rawArgs,
  );

  if (!findExportResolution(args.width, args.height)) {
    throw new HttpError(
      400,
      `分辨率仅支持 ${EXPORT_RESOLUTIONS.map((r) => r.label).join(" / ")}`,
    );
  }

  const record = await context.entities.AnimationRecord.findFirst({
    where: { id: args.animationRecordId, userId: context.user.id },
  });
  if (!record) {
    throw new HttpError(404, "动画记录不存在或无权导出");
  }

  return enqueueExportJob(
    context,
    context.user.id,
    record.id,
    args.format,
    args.durationSeconds,
    args.width,
    args.height,
  );
};

const getExportJobsInputSchema = z.object({
  animationRecordId: z.string().min(1),
});

type GetExportJobsInput = z.infer<typeof getExportJobsInputSchema>;

/**
 * 列出当前用户某条动画记录下的导出任务（新到旧）。
 */
export const getExportJobsForAnimation: GetExportJobsForAnimation<
  GetExportJobsInput,
  ExportJob[]
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { animationRecordId } = ensureArgsSchemaOrThrowHttpError(
    getExportJobsInputSchema,
    rawArgs,
  );

  const record = await context.entities.AnimationRecord.findFirst({
    where: { id: animationRecordId, userId: context.user.id },
    select: { id: true },
  });
  if (!record) {
    throw new HttpError(404, "动画记录不存在或无权查看");
  }

  return context.entities.ExportJob.findMany({
    where: {
      animationRecordId,
      userId: context.user.id,
    },
    orderBy: { createdAt: "desc" },
  });
};

const retryExportJobInputSchema = z.object({
  exportJobId: z.string().min(1),
});

type RetryExportJobInput = z.infer<typeof retryExportJobInputSchema>;

/**
 * 对 failed 导出任务重试：沿用参数新建任务，旧失败任务保留。
 */
export const retryExportJob: RetryExportJob<
  RetryExportJobInput,
  ExportJob
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { exportJobId } = ensureArgsSchemaOrThrowHttpError(
    retryExportJobInputSchema,
    rawArgs,
  );

  const failedJob = await context.entities.ExportJob.findFirst({
    where: { id: exportJobId, userId: context.user.id },
  });
  if (!failedJob) {
    throw new HttpError(404, "导出任务不存在或无权操作");
  }
  if (failedJob.status !== "failed") {
    throw new HttpError(409, "仅失败的导出任务可以重试");
  }

  return enqueueExportJob(
    context,
    context.user.id,
    failedJob.animationRecordId,
    failedJob.format,
    failedJob.durationSeconds,
    failedJob.width,
    failedJob.height,
  );
};

const deleteExportJobInputSchema = z.object({
  exportJobId: z.string().min(1),
});

type DeleteExportJobInput = z.infer<typeof deleteExportJobInputSchema>;

/**
 * 删除 succeeded / failed 导出任务；成功时删除本地视频文件。
 */
export const deleteExportJob: DeleteExportJob<
  DeleteExportJobInput,
  ExportJob
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { exportJobId } = ensureArgsSchemaOrThrowHttpError(
    deleteExportJobInputSchema,
    rawArgs,
  );

  const job = await context.entities.ExportJob.findFirst({
    where: { id: exportJobId, userId: context.user.id },
  });
  if (!job) {
    throw new HttpError(404, "导出任务不存在或无权删除");
  }
  if (job.status === "queued" || job.status === "processing") {
    throw new HttpError(409, "进行中的导出任务不可删除");
  }

  const filePath =
    job.filePath ??
    getExportJobOutputPath(job.userId, job.id, job.format);
  await deleteExportVideoFile(filePath);

  return context.entities.ExportJob.delete({
    where: { id: job.id },
  });
};

type ExportJobEntities = {
  entities: {
    ExportJob: {
      create: (args: {
        data: {
          user: { connect: { id: string } };
          animationRecord: { connect: { id: string } };
          format: string;
          durationSeconds: number;
          width: number;
          height: number;
          fps: number;
          status: string;
        };
      }) => Promise<ExportJob>;
      update: (args: {
        where: { id: string };
        data: { status: string; errorMessage: string };
      }) => Promise<ExportJob>;
    };
  };
};

/**
 * 创建 queued 导出任务并提交 PgBoss Job。
 */
async function enqueueExportJob(
  context: ExportJobEntities,
  userId: string,
  animationRecordId: string,
  format: string,
  durationSeconds: number,
  width: number,
  height: number,
): Promise<ExportJob> {
  const job = await context.entities.ExportJob.create({
    data: {
      user: { connect: { id: userId } },
      animationRecord: { connect: { id: animationRecordId } },
      format,
      durationSeconds,
      width,
      height,
      fps: EXPORT_FPS,
      status: "queued",
    },
  });

  try {
    await processAnimationExportJob.submit({ exportJobId: job.id });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "无法提交导出任务";
    await context.entities.ExportJob.update({
      where: { id: job.id },
      data: { status: "failed", errorMessage: message },
    });
    throw new HttpError(500, `导出任务入队失败：${message}`);
  }

  return job;
}
