import type { GptResponse, Task } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GetAllTasksByUser,
  GetGptResponses,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { generateSchedule } from "./ai-usage/application/generateSchedule";
import { AiUsageError } from "./ai-usage/domain/aiCall";
import { AI_MAX_TASKS_PER_REQUEST } from "./ai-usage/domain/aiUsagePolicy";
import { openAiScheduleProvider } from "./ai-usage/infrastructure/openAiScheduleProvider.server";
import { PrismaAiUsageStore } from "./ai-usage/infrastructure/prismaAiUsageStore";
import { structuredAiTelemetry } from "./ai-usage/infrastructure/structuredAiTelemetry";
import type { GeneratedSchedule } from "./schedule";

const aiUsageStore = new PrismaAiUsageStore(prisma);

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number().min(1).max(24),
  requestId: z.string().uuid(),
});

type GenerateGptResponseInput = z.infer<typeof generateGptResponseInputSchema>;

export const generateGptResponse: GenerateGptResponse<
  GenerateGptResponseInput,
  GeneratedSchedule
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
  const tasks = await context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
    select: { id: true, description: true, time: true },
    take: AI_MAX_TASKS_PER_REQUEST + 1,
  });

  try {
    return await generateSchedule(
      {
        userId: context.user.id,
        requestId,
        hours,
        tasks,
      },
      {
        store: aiUsageStore,
        provider: openAiScheduleProvider,
        telemetry: structuredAiTelemetry,
      },
    );
  } catch (error) {
    if (error instanceof AiUsageError) {
      throw new HttpError(error.statusCode, error.message, {
        code: error.code,
        retryAfterSeconds: error.retryAfterSeconds,
      });
    }
    throw error;
  }
};

const createTaskInputSchema = z.object({
  description: z.string().trim().min(1).max(500),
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
  time: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d+)?$/)
    .refine((value) => Number(value) > 0 && Number(value) <= 24)
    .optional(),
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
