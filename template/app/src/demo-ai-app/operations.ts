import OpenAI from "openai";
import type { GptResponse, Task } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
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
import { createPrismaAiCallDatabase } from "./aiCallDatabase";
import { generateScheduleInputSchema, type AiRequestTask } from "./aiCallRules";
import {
  AI_PROVIDER_TIMEOUT_MS,
  generateScheduleWithProvider,
  type ChatCompletionsClient,
} from "./aiProvider";
import { AiScheduleServiceError, executeAiSchedule } from "./aiScheduleService";
import type { GeneratedSchedule } from "./schedule";

const openAi = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  maxRetries: 0,
  timeout: AI_PROVIDER_TIMEOUT_MS,
});
const aiCallDatabase = createPrismaAiCallDatabase(prisma);
const aiScheduleProvider = {
  call: (tasks: readonly AiRequestTask[], hours: number) =>
    generateScheduleWithProvider(
      openAi.chat.completions as unknown as ChatCompletionsClient,
      tasks,
      hours,
    ),
};

//#region Actions
type GenerateGptResponseInput = z.infer<typeof generateScheduleInputSchema>;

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

  const { hours, idempotencyKey } = ensureArgsSchemaOrThrowHttpError(
    generateScheduleInputSchema,
    rawArgs,
  );
  const tasks = await context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
  });

  try {
    const result = await executeAiSchedule(aiCallDatabase, aiScheduleProvider, {
      userId: context.user.id,
      hours,
      idempotencyKey,
      tasks,
    });
    return result.schedule;
  } catch (error) {
    if (error instanceof AiScheduleServiceError) {
      throw new HttpError(error.statusCode, error.message, {
        code: error.code,
        retryAfterSeconds: error.retryAfterSeconds,
        terminal: error.terminal,
      });
    }
    console.error("AI schedule operation failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw new HttpError(500, "AI request failed");
  }
};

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
