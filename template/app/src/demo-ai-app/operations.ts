import type { PrismaClient } from "@prisma/client";
import OpenAI from "openai";
import type { GptResponse, Task, User } from "wasp/entities";
import { env, HttpError } from "wasp/server";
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
  refundCredits,
  tryReserveCredits,
} from "../server/ai-cost-control/credits";
import { createDbRateLimiter } from "../server/ai-cost-control/rateLimit";
import {
  AiUsageLogWithResponse,
  completeAiUsageLog,
  failAiUsageLog,
  startAiUsageLog,
} from "../server/ai-cost-control/usageLog";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

const GPT_MODEL = "gpt-3.5-turbo";
const CREDITS_PER_GENERATION = 1;
const OUT_OF_CREDITS_MESSAGE = "User has no subscription and is out of credits";

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
  // Optional, client-supplied request identity. Sending the same key twice
  // returns the first result instead of paying for a second generation, which
  // makes a retry after a dropped connection safe.
  idempotencyKey: z.string().nonempty().max(255).optional(),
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

  await ensureWithinRateLimitOrThrowHttpError(
    userId,
    context.entities.RateLimitCounter,
  );

  // Subscribers are not metered, so they cost nothing to run.
  const creditsCost = isUserSubscribed(context.user)
    ? 0
    : CREDITS_PER_GENERATION;

  // Claiming the idempotency key comes first: if this is a replay we must not
  // spend credits on it, and if it is not, the claim has to be held for the
  // whole operation.
  const startResult = await startAiUsageLog({
    userId,
    operation: "generateGptResponse",
    model: GPT_MODEL,
    idempotencyKey: idempotencyKey ?? null,
    prismaAiUsageLogDelegate: context.entities.AiUsageLog,
  });

  if (startResult.outcome === "duplicate") {
    return replayGeneratedSchedule(startResult.existingLog);
  }

  const { log } = startResult;
  const startedAt = Date.now();

  // Charging before the call, not after, is what makes the limit hold under
  // concurrency: the balance can only be spent once, so N parallel requests
  // can only get as far as the balance allows. A request that then fails is
  // refunded below, so a user is still never charged for a failed generation.
  if (creditsCost > 0) {
    const hasReservedCredits = await tryReserveCredits({
      userId,
      amount: creditsCost,
      prismaUserDelegate: context.entities.User,
    });

    if (!hasReservedCredits) {
      await failAiUsageLog({
        logId: log.id,
        errorMessage: OUT_OF_CREDITS_MESSAGE,
        durationMs: Date.now() - startedAt,
        prismaAiUsageLogDelegate: context.entities.AiUsageLog,
      });

      throw new HttpError(402, OUT_OF_CREDITS_MESSAGE);
    }
  }

  // Only the part that can still be undone belongs in here. Once the response
  // row exists the user has their schedule, so a later bookkeeping failure must
  // not refund them or release the idempotency key: doing so would let a retry
  // generate and charge a second time while the first result sits orphaned.
  let generation: PersistedGeneration;
  try {
    generation = await generateAndPersistSchedule({
      userId,
      hours,
      prismaTaskDelegate: context.entities.Task,
      prismaGptResponseDelegate: context.entities.GptResponse,
    });
  } catch (error) {
    // Compensating action rather than a rollback: the reservation was already
    // committed, because the AI call cannot be held inside a transaction.
    if (creditsCost > 0) {
      await refundCredits({
        userId,
        amount: creditsCost,
        prismaUserDelegate: context.entities.User,
      });
    }

    await failAiUsageLog({
      logId: log.id,
      errorMessage: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAt,
      prismaAiUsageLogDelegate: context.entities.AiUsageLog,
    });

    throw error;
  }

  await completeAiUsageLog({
    logId: log.id,
    gptResponseId: generation.gptResponse.id,
    model: GPT_MODEL,
    creditsCharged: creditsCost,
    promptTokens: generation.promptTokens,
    completionTokens: generation.completionTokens,
    durationMs: Date.now() - startedAt,
    prismaAiUsageLogDelegate: context.entities.AiUsageLog,
  });

  return generation.schedule;
};

interface PersistedGeneration {
  schedule: GeneratedSchedule;
  gptResponse: GptResponse;
  promptTokens: number | null;
  completionTokens: number | null;
}

/**
 * Everything that has to succeed before the user can be considered served:
 * the AI call itself and storing its result.
 */
async function generateAndPersistSchedule({
  userId,
  hours,
  prismaTaskDelegate,
  prismaGptResponseDelegate,
}: {
  userId: User["id"];
  hours: number;
  prismaTaskDelegate: PrismaClient["task"];
  prismaGptResponseDelegate: PrismaClient["gptResponse"];
}): Promise<PersistedGeneration> {
  const tasks = await prismaTaskDelegate.findMany({
    where: {
      user: {
        id: userId,
      },
    },
  });

  console.log("Calling open AI api");
  const { schedule, promptTokens, completionTokens } =
    await generateScheduleWithGpt(tasks, hours);
  if (schedule === null) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  const gptResponse = await prismaGptResponseDelegate.create({
    data: {
      user: { connect: { id: userId } },
      content: JSON.stringify(schedule),
    },
  });

  return { schedule, gptResponse, promptTokens, completionTokens };
}

async function ensureWithinRateLimitOrThrowHttpError(
  userId: User["id"],
  prismaRateLimitCounterDelegate: PrismaClient["rateLimitCounter"],
): Promise<void> {
  const rateLimiter = createDbRateLimiter(prismaRateLimitCounterDelegate);
  const { isAllowed, retryAfterSeconds } = await rateLimiter.consume({
    subject: `user:${userId}`,
    limit: env.AI_RATE_LIMIT_PER_USER,
    windowMs: env.AI_RATE_LIMIT_WINDOW_SECONDS * 1000,
  });

  if (!isAllowed) {
    throw new HttpError(
      429,
      `Too many requests. Please try again in ${retryAfterSeconds} seconds.`,
    );
  }
}

/**
 * Returns the result the first request with this idempotency key produced.
 *
 * A log row can be found without a linked response when the original request is
 * still running, so a replay has nothing to return yet. That is reported as a
 * conflict rather than silently starting a second, billable generation.
 */
function replayGeneratedSchedule(
  existingLog: AiUsageLogWithResponse,
): GeneratedSchedule {
  if (existingLog.gptResponse === null) {
    throw new HttpError(
      409,
      "A request with this idempotency key is still in progress",
    );
  }

  return generatedScheduleSchema.parse(
    JSON.parse(existingLog.gptResponse.content),
  );
}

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

interface GeneratedScheduleResult {
  schedule: GeneratedSchedule | null;
  // Reported by OpenAI per call. Kept so spend can be attributed per user and
  // per model instead of only being visible on the monthly invoice.
  promptTokens: number | null;
  completionTokens: number | null;
}

async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<GeneratedScheduleResult> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await openAi.chat.completions.create({
    model: GPT_MODEL,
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

  return {
    schedule:
      gptResponse !== undefined
        ? generatedScheduleSchema.parse(JSON.parse(gptResponse))
        : null,
    promptTokens: completion.usage?.prompt_tokens ?? null,
    completionTokens: completion.usage?.completion_tokens ?? null,
  };
}
