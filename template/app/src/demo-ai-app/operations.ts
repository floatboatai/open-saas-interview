import type { GptResponse, Task, User } from "wasp/entities";
import { HttpError } from "wasp/server";
import type {
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GetAllTasksByUser,
  GetGptResponses,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { AiGuardian } from "../ai-guardian/guardian";
import { DistributedLock } from "../ai-guardian/distributed-lock";
import { guardDeniedToHttpError } from "../ai-guardian/errors";
import type { AiGuardMeta, AuditLogDelegate, UserDelegate } from "../ai-guardian/types";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { generateScheduleWithGpt } from "./ai-client";
import { GeneratedSchedule } from "./schedule";

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
  requestId: z.string().uuid(),
});

type GenerateGptResponseInput = z.infer<typeof generateGptResponseInputSchema>;

/**
 * AI 日程规划 Action（改造后）。
 *
 * 评审修复点：
 * 1. 前端传入 requestId（UUID v4）用于幂等保护
 * 2. 消除了双重 exit()：null schedule 不再单独 exit + throw，统一在 catch 中处理
 * 3. 返回 _meta（traceId + usage + quota），与技术方案 API 契约一致
 * 4. 使用 GuardResult.lockHandle/isPaidUser 而非静态 Map
 */
export const generateGptResponse: GenerateGptResponse<
  GenerateGptResponseInput,
  GeneratedSchedule & { _meta?: AiGuardMeta }
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { hours, requestId } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );

  const userId = context.user.id;
  const isPaid =
    context.user.subscriptionStatus === SubscriptionStatus.Active ||
    context.user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd;

  // AI Guardian: 前置多道拦截守卫（分布式锁 + 幂等 + 限流 + 额度）
  const guardResult = await AiGuardian.enter(
    {
      userId,
      action: "generate_schedule",
      requestId,
      isPaidUser: isPaid,
    },
    context.entities.User as unknown as UserDelegate,
    context.entities.AiAuditLog as unknown as AuditLogDelegate,
  );

  if (!guardResult.allowed) {
    throw guardDeniedToHttpError(guardResult);
  }

  // guardResult.allowed === true，提取锁句柄和配额信息
  const { traceId, lockHandle, quota, isPaidUser: dbIsPaidUser } = guardResult;
  const startTime = Date.now();
  let exitInvoked = false;
  let lastAiUsage = {
    promptTokens: 0,
    completionTokens: 0,
    model: "gpt-3.5-turbo" as string,
  };

  const ensureErrorExit = async (errorMessage: string) => {
    if (exitInvoked) {
      return;
    }
    exitInvoked = true;
    try {
      await AiGuardian.exit(
        {
          userId,
          action: "generate_schedule",
          traceId,
          requestId,
          lockHandle,
          isPaidUser: dbIsPaidUser,
          promptTokens: lastAiUsage.promptTokens,
          completionTokens: lastAiUsage.completionTokens,
          model: lastAiUsage.model,
          durationMs: Date.now() - startTime,
          status: "ERROR",
          errorMessage,
        },
        context.entities.User as unknown as UserDelegate,
        context.entities.AiAuditLog as unknown as AuditLogDelegate,
      );
    } catch (exitErr) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "ERROR",
          module: "ai-guardian",
          action: "error_path_exit_failed",
          traceId,
          error: exitErr instanceof Error ? exitErr.message : String(exitErr),
        }),
      );
    }
  };

  const requireLockExtend = async () => {
    try {
      await DistributedLock.requireExtend(lockHandle);
    } catch {
      throw new HttpError(
        429,
        "Unable to maintain request lock. Please retry in a moment.",
        { code: "CONCURRENCY_LOCK", retryAfterSeconds: 2 },
      );
    }
  };

  try {
    await requireLockExtend();

    const tasks = await context.entities.Task.findMany({
      where: { user: { id: userId } },
    });

    const aiResult = await generateScheduleWithGpt(tasks, hours);
    lastAiUsage = {
      promptTokens: aiResult.usage.promptTokens,
      completionTokens: aiResult.usage.completionTokens,
      model: aiResult.model,
    };

    await requireLockExtend();

    if (aiResult.schedule === null) {
      throw new HttpError(
        500,
        "Encountered a problem in communication with OpenAI",
      );
    }

    const durationMs = Date.now() - startTime;
    const scheduleContent = JSON.stringify(aiResult.schedule);

    try {
      await AiGuardian.exit(
        {
          userId,
          action: "generate_schedule",
          traceId,
          requestId,
          lockHandle,
          isPaidUser: dbIsPaidUser,
          promptTokens: aiResult.usage.promptTokens,
          completionTokens: aiResult.usage.completionTokens,
          model: aiResult.model,
          durationMs,
          status: "SUCCESS",
        },
        context.entities.User as unknown as UserDelegate,
        context.entities.AiAuditLog as unknown as AuditLogDelegate,
        async (prisma) => {
          await prisma.gptResponse.create({
            data: {
              user: { connect: { id: userId } },
              content: scheduleContent,
            },
          });
        },
      );
      exitInvoked = true;
    } catch (settleErr) {
      exitInvoked = true;
      const settleMessage =
        settleErr instanceof Error
          ? `Settlement failed: ${settleErr.message}`
          : "Settlement failed.";
      throw new HttpError(500, settleMessage);
    }

    return {
      ...aiResult.schedule,
      _meta: {
        traceId,
        usage: aiResult.usage,
        quota,
      },
    };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    await ensureErrorExit(errorMessage);

    if (error instanceof HttpError) {
      throw error;
    }
    throw new HttpError(500, "AI service processing failed.");
  }
};

// isUserSubscribed 已迁移到 QuotaService 中统一判断

const createTaskInputSchema = z.object({
  description: z.string().nonempty(),
});

type CreateTaskInput = z.infer<typeof createTaskInputSchema>;

export const createTask: CreateTask<CreateTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { description } = ensureArgsSchemaOrThrowHttpError(
    createTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.create({
    data: {
      description,
      user: { connect: { id: context.user.id } },
    },
  });

  return task;
};

const updateTaskInputSchema = z.object({
  id: z.string().nonempty(),
  isDone: z.boolean().optional(),
  time: z.string().optional(),
});

type UpdateTaskInput = z.infer<typeof updateTaskInputSchema>;

export const updateTask: UpdateTask<UpdateTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id, isDone, time } = ensureArgsSchemaOrThrowHttpError(
    updateTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.update({
    where: {
      id,
      user: {
        id: context.user.id,
      },
    },
    data: {
      isDone,
      time,
    },
  });

  return task;
};

const deleteTaskInputSchema = z.object({
  id: z.string().nonempty(),
});

type DeleteTaskInput = z.infer<typeof deleteTaskInputSchema>;

export const deleteTask: DeleteTask<DeleteTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    deleteTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.delete({
    where: {
      id,
      user: {
        id: context.user.id,
      },
    },
  });

  return task;
};
//#endregion

//#region Queries
export const getGptResponses: GetGptResponses<void, GptResponse[]> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }
  return context.entities.GptResponse.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
  });
};

export const getAllTasksByUser: GetAllTasksByUser<void, Task[]> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }
  return context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};
//#endregion
