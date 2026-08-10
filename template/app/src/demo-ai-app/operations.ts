import OpenAI from "openai";
import type { GptResponse, Task, User } from "wasp/entities";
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
import { SubscriptionStatus } from "../payment/plans";
import {
  checkIdempotency,
  createAuditLog,
  extractTokenUsage,
} from "../server/aiAuditLog";
import { checkRateLimit, cleanupExpiredRateLimits } from "../server/rateLimiter";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
  idempotencyKey: z.string().optional(),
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

  const { hours, idempotencyKey } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );
  const userId = context.user.id;

  // ── 1. Rate limiting check ──
  await checkRateLimit(context.user);
  // Lightweight cleanup of expired rate limit windows (non-blocking)
  cleanupExpiredRateLimits().catch(() => {});

  // ── 2. Idempotency check ──
  if (idempotencyKey) {
    // Check GptResponse first (faster, and contains the actual result)
    const existingGptResponse = await context.entities.GptResponse.findUnique({
      where: { idempotencyKey },
    });
    if (existingGptResponse) {
      console.log("Idempotency key matched, returning existing result");
      return JSON.parse(existingGptResponse.content) as GeneratedSchedule;
    }
    // Also check audit log for non-success cases (rate_limited, error)
    const existingAuditLog = await checkIdempotency(idempotencyKey);
    if (existingAuditLog) {
      console.log("Idempotency key matched in audit log, status:", existingAuditLog.status);
      // For non-success statuses, throw appropriate error
      if (existingAuditLog.status === "rate_limited") {
        throw new HttpError(429, "This request was previously rate limited");
      }
    }
  }

  const tasks = await context.entities.Task.findMany({
    where: {
      user: {
        id: userId,
      },
    },
  });

  // ── 3. Credits check & decrement in a transaction (prevents race conditions) ──
  if (!isUserSubscribed(context.user)) {
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
      });
      if (user.credits <= 0) {
        throw new HttpError(
          402,
          "User has no subscription and is out of credits",
        );
      }
      await tx.user.update({
        where: { id: userId },
        data: { credits: { decrement: 1 } },
      });
    });
  }

  // ── 4. Call OpenAI ──
  console.log("Calling open AI api");
  const { schedule: generatedSchedule, completion } =
    await generateScheduleWithGpt(tasks, hours);
  if (generatedSchedule === null) {
    // Log the error
    await createAuditLog({
      userId,
      operation: "generateGptResponse",
      model: "gpt-3.5-turbo",
      idempotencyKey,
      status: "error",
      metadata: { reason: "OpenAI returned null response" },
    });
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  // ── 5. Save GptResponse ──
  const gptResponse = await context.entities.GptResponse.create({
    data: {
      user: { connect: { id: userId } },
      content: JSON.stringify(generatedSchedule),
      idempotencyKey: idempotencyKey || null,
    },
  });

  // ── 6. Log audit entry with token usage ──
  const tokenUsage = extractTokenUsage(completion);
  await createAuditLog({
    userId,
    operation: "generateGptResponse",
    model: "gpt-3.5-turbo",
    tokenUsage: tokenUsage || undefined,
    idempotencyKey,
    status: "success",
    metadata: { taskCount: tasks.length, hours, gptResponseId: gptResponse.id },
  });

  console.log("Saved response and audit log");
  return generatedSchedule;
};

function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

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

async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<{
  schedule: GeneratedSchedule | null;
  completion: OpenAI.Chat.Completions.ChatCompletion;
}> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await openAi.chat.completions.create({
    model: "gpt-3.5-turbo", // you can use any model here, e.g. 'gpt-3.5-turbo', 'gpt-4', etc.
    messages: [
      {
        role: "system",
        content:
          "you are an expert daily planner. you will be given a list of main tasks and an estimated time to complete each task. You will also receive the total amount of hours to be worked that day. Your job is to return a detailed plan of how to achieve those tasks by breaking each task down into at least 3 subtasks each. MAKE SURE TO ALWAYS CREATE AT LEAST 3 SUBTASKS FOR EACH MAIN TASK PROVIDED BY THE USER! YOU WILL BE REWARDED IF YOU DO.",
      },
      {
        role: "user",
        content: `I will work ${hours} hours today. Here are the tasks I have to complete: ${JSON.stringify(
          parsedTasks,
        )}. Please help me plan my day by breaking the tasks down into actionable subtasks with time and priority status.`,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "parseTodaysSchedule",
          description: "parses the days tasks and returns a schedule",
          parameters: z.toJSONSchema(generatedScheduleSchema),
        },
      },
    ],
    tool_choice: {
      type: "function",
      function: {
        name: "parseTodaysSchedule",
      },
    },
    temperature: 1,
  });

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  const schedule =
    gptResponse !== undefined
      ? generatedScheduleSchema.parse(JSON.parse(gptResponse))
      : null;

  return { schedule, completion };
}
