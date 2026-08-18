import { Prisma } from "@prisma/client";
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
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";
import {
  buildIdempotencyKey,
  estimateCostUsd,
  RATE_LIMIT_MAX_CALLS_PER_WINDOW,
  RATE_LIMIT_WINDOW_MS,
} from "./usage";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

const OPENAI_MODEL = "gpt-3.5-turbo";

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
  // Optional client-provided idempotency key. When absent we derive one from
  // the user + operation + payload so repeated identical requests are still
  // deduplicated within the dedup window.
  idempotencyKey: z.string().max(128).optional(),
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

  const { hours, idempotencyKey: clientIdempotencyKey } =
    ensureArgsSchemaOrThrowHttpError(generateGptResponseInputSchema, rawArgs);

  const tasks = await context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
  });

  const idempotencyKey =
    clientIdempotencyKey ??
    buildIdempotencyKey(context.user.id, "generateGptResponse", {
      hours,
      tasks: tasks.map(({ id, description, time }) => ({
        id,
        description,
        time,
      })),
    });

  const isSubscribed = isUserSubscribed(context.user);

  // 1. Sliding-window rate limit. We count every attempt (pending, success, and
  // error records) so in-flight requests also consume budget and a burst of
  // concurrent calls can't slip past a completed-only counter.
  const recentCalls = await context.entities.AiUsageLog.count({
    where: {
      userId: context.user.id,
      createdAt: { gte: new Date(Date.now() - RATE_LIMIT_WINDOW_MS) },
    },
  });
  const rateLimit = isSubscribed
    ? RATE_LIMIT_MAX_CALLS_PER_WINDOW.subscribed
    : RATE_LIMIT_MAX_CALLS_PER_WINDOW.unsubscribed;
  if (recentCalls >= rateLimit) {
    throw new HttpError(
      429,
      `Rate limit exceeded. You can make up to ${rateLimit} AI requests per ${
        RATE_LIMIT_WINDOW_MS / 1000
      } seconds.`,
    );
  }

  // 2. Atomically reserve a credit for users without an active subscription.
  // `updateMany` with a `credits: { gt: 0 }` guard turns the check-then-decrement
  // into a single atomic statement, so concurrent requests can't both observe
  // a positive balance and drive it negative.
  let creditReserved = false;
  if (!isSubscribed) {
    const reservation = await context.entities.User.updateMany({
      where: { id: context.user.id, credits: { gt: 0 } },
      data: { credits: { decrement: 1 } },
    });
    if (reservation.count === 0) {
      throw new HttpError(
        402,
        "User has no subscription and is out of credits",
      );
    }
    creditReserved = true;
  }

  // 3. Idempotency claim: atomically create the usage record with the unique
  // key *before* calling OpenAI. A duplicate (concurrent or repeated) request
  // hits the unique constraint and replays the original result instead.
  try {
    await context.entities.AiUsageLog.create({
      data: {
        user: { connect: { id: context.user.id } },
        operation: "generateGptResponse",
        model: OPENAI_MODEL,
        status: "pending",
        idempotencyKey,
      },
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      if (creditReserved) {
        await refundCredit(context.user.id);
      }
      return replayIdempotentResponse(idempotencyKey);
    }
    throw err;
  }

  // 4. Call OpenAI now that quota, rate limit, and idempotency are satisfied.
  const startedAt = Date.now();
  let result: Awaited<ReturnType<typeof generateScheduleWithGpt>>;
  try {
    result = await generateScheduleWithGpt(tasks, hours);
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    await finalizeAiUsageError(
      idempotencyKey,
      latencyMs,
      err instanceof Error ? err.message : "Unknown OpenAI error",
    );
    if (creditReserved) {
      await refundCredit(context.user.id);
    }
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  const generatedSchedule = result.schedule;
  if (generatedSchedule === null) {
    const latencyMs = Date.now() - startedAt;
    await finalizeAiUsageError(
      idempotencyKey,
      latencyMs,
      "OpenAI returned no schedule",
    );
    if (creditReserved) {
      await refundCredit(context.user.id);
    }
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  const latencyMs = Date.now() - startedAt;
  const { promptTokens, completionTokens } = result.usage;

  // 5. Persist the domain result and finalize the usage log atomically.
  const createResponse = context.entities.GptResponse.create({
    data: {
      user: { connect: { id: context.user.id } },
      content: JSON.stringify(generatedSchedule),
    },
  });
  const finalizeLog = context.entities.AiUsageLog.update({
    where: { idempotencyKey },
    data: {
      status: "success",
      promptTokens,
      completionTokens,
      estimatedCostUsd: estimateCostUsd(
        OPENAI_MODEL,
        promptTokens,
        completionTokens,
      ),
      latencyMs,
      responseContent: JSON.stringify(generatedSchedule),
    },
  });

  try {
    await prisma.$transaction([createResponse, finalizeLog]);
  } catch (err) {
    // Persistence failed after we already spent OpenAI money. Refund so the
    // user isn't charged for a result we couldn't store.
    if (creditReserved) {
      await refundCredit(context.user.id);
    }
    throw err;
  }

  return generatedSchedule;
};

function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

async function refundCredit(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { credits: { increment: 1 } },
  });
}

async function finalizeAiUsageError(
  idempotencyKey: string,
  latencyMs: number,
  errorMessage: string,
): Promise<void> {
  await prisma.aiUsageLog.update({
    where: { idempotencyKey },
    data: {
      status: "error",
      latencyMs,
      errorMessage,
    },
  });
}

async function replayIdempotentResponse(
  idempotencyKey: string,
): Promise<GeneratedSchedule> {
  const existing = await prisma.aiUsageLog.findUnique({
    where: { idempotencyKey },
  });
  if (existing?.status === "success" && existing.responseContent) {
    return generatedScheduleSchema.parse(JSON.parse(existing.responseContent));
  }
  throw new HttpError(
    409,
    "A request with this idempotency key is already in progress",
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

type GptScheduleResult = {
  schedule: GeneratedSchedule | null;
  usage: { promptTokens: number; completionTokens: number };
};

async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<GptScheduleResult> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await openAi.chat.completions.create({
    model: OPENAI_MODEL, // you can use any model here, e.g. 'gpt-3.5-turbo', 'gpt-4', etc.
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

  return {
    schedule,
    usage: {
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
    },
  };
}
