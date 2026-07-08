import crypto from "crypto";
import { Prisma } from "@prisma/client";
import OpenAI, { APIConnectionTimeoutError } from "openai";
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

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

const AI_OPERATION = "generate_schedule";
const OPENAI_TIMEOUT_MS = env.AI_OPENAI_TIMEOUT_SECONDS * 1000;
const DUPLICATE_WINDOW_MS = env.AI_DUPLICATE_WINDOW_SECONDS * 1000;
const RATE_LIMIT_WINDOW_MS = env.AI_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = env.AI_RATE_LIMIT_MAX_ATTEMPTS;
const LOCK_TTL_MS = env.AI_LOCK_TTL_SECONDS * 1000;

if (LOCK_TTL_MS <= OPENAI_TIMEOUT_MS) {
  throw new Error(
    "AI_LOCK_TTL_SECONDS must be greater than AI_OPENAI_TIMEOUT_SECONDS.",
  );
}

const AI_LOG_STATUS = {
  started: "started",
  succeeded: "succeeded",
  failed: "failed",
  reused: "reused",
  rejectedNoCredits: "rejected_no_credits",
  rejectedRateLimited: "rejected_rate_limited",
  rejectedInProgress: "rejected_in_progress",
} as const;

type AiLogStatus = (typeof AI_LOG_STATUS)[keyof typeof AI_LOG_STATUS];

type AiUsage = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
};

type GenerateScheduleResult = {
  schedule: GeneratedSchedule;
  model: string;
  usage: AiUsage;
};

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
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

  const { hours } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );
  const tasks = await context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
    orderBy: {
      createdAt: "asc",
    },
  });

  const requestHash = buildRequestHash({
    userId: context.user.id,
    hours,
    tasks,
  });
  const recentSuccessWindowStart = new Date(Date.now() - DUPLICATE_WINDOW_MS);
  const recentRateLimitWindowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MS);

  const recentSuccessfulCall = await prisma.aiCallLog.findFirst({
    where: {
      userId: context.user.id,
      operation: AI_OPERATION,
      requestHash,
      status: AI_LOG_STATUS.succeeded,
      createdAt: {
        gte: recentSuccessWindowStart,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  if (recentSuccessfulCall?.responsePayload) {
    const reusedResponse = generatedScheduleSchema.parse(
      JSON.parse(recentSuccessfulCall.responsePayload),
    );
    await createAiCallLog({
      userId: context.user.id,
      operation: AI_OPERATION,
      requestHash,
      status: AI_LOG_STATUS.reused,
      responsePayload: recentSuccessfulCall.responsePayload,
    });

    return reusedResponse;
  }

  const recentAttemptCount = await prisma.aiCallLog.count({
    where: {
      userId: context.user.id,
      operation: AI_OPERATION,
      createdAt: {
        gte: recentRateLimitWindowStart,
      },
      status: {
        in: [
          AI_LOG_STATUS.started,
          AI_LOG_STATUS.succeeded,
          AI_LOG_STATUS.failed,
        ],
      },
    },
  });

  if (recentAttemptCount >= RATE_LIMIT_MAX_ATTEMPTS) {
    await createAiCallLog({
      userId: context.user.id,
      operation: AI_OPERATION,
      requestHash,
      status: AI_LOG_STATUS.rejectedRateLimited,
      errorCode: "RATE_LIMITED",
      errorMessage: "AI rate limit exceeded. Please try again later.",
    });
    throw new HttpError(429, "AI rate limit exceeded. Please try again later.");
  }

  await acquireAiOperationLock({
    userId: context.user.id,
    requestHash,
  });

  let creditCharged = 0;
  let startedLogId: string | null = null;
  const startTime = Date.now();
  const subscribedUser = isUserSubscribed(context.user);

  try {
    if (!subscribedUser) {
      const updateResult = await prisma.user.updateMany({
        where: {
          id: context.user.id,
          credits: {
            gte: 1,
          },
        },
        data: {
          credits: {
            decrement: 1,
          },
        },
      });

      if (updateResult.count === 0) {
        await createAiCallLog({
          userId: context.user.id,
          operation: AI_OPERATION,
          requestHash,
          status: AI_LOG_STATUS.rejectedNoCredits,
          errorCode: "NO_CREDITS",
          errorMessage: "User has no subscription and is out of credits",
        });
        throw new HttpError(
          402,
          "User has no subscription and is out of credits",
        );
      }

      creditCharged = 1;
    }

    const startedLog = await createAiCallLog({
      userId: context.user.id,
      operation: AI_OPERATION,
      requestHash,
      status: AI_LOG_STATUS.started,
      creditsCharged: creditCharged,
      startedAt: new Date(startTime),
    });
    startedLogId = startedLog.id;

    console.log("Calling open AI api");
    const generatedSchedule = await generateScheduleWithGpt(tasks, hours);
    if (generatedSchedule === null) {
      throw new HttpError(
        500,
        "Encountered a problem in communication with OpenAI",
      );
    }

    const durationMs = Date.now() - startTime;
    const responsePayload = JSON.stringify(generatedSchedule.schedule);
    await prisma.$transaction([
      prisma.gptResponse.create({
        data: {
          userId: context.user.id,
          content: responsePayload,
        },
      }),
      prisma.aiCallLog.update({
        where: {
          id: startedLogId,
        },
        data: {
          status: AI_LOG_STATUS.succeeded,
          model: generatedSchedule.model,
          promptTokens: generatedSchedule.usage.promptTokens,
          completionTokens: generatedSchedule.usage.completionTokens,
          totalTokens: generatedSchedule.usage.totalTokens,
          estimatedCostUsd: estimateCostUsd(
            generatedSchedule.model,
            generatedSchedule.usage,
          ),
          responsePayload,
          completedAt: new Date(),
          durationMs,
        },
      }),
    ]);

    return generatedSchedule.schedule;
  } catch (error) {
    const durationMs = Date.now() - startTime;

    if (startedLogId && creditCharged > 0) {
      await prisma.$transaction([
        prisma.user.update({
          where: {
            id: context.user.id,
          },
          data: {
            credits: {
              increment: creditCharged,
            },
          },
        }),
        prisma.aiCallLog.update({
          where: {
            id: startedLogId,
          },
          data: {
            status: AI_LOG_STATUS.failed,
            errorCode: getErrorCode(error),
            errorMessage: getErrorMessage(error),
            completedAt: new Date(),
            durationMs,
          },
        }),
      ]);
    } else if (startedLogId) {
      await prisma.aiCallLog.update({
        where: {
          id: startedLogId,
        },
        data: {
          status: AI_LOG_STATUS.failed,
          errorCode: getErrorCode(error),
          errorMessage: getErrorMessage(error),
          completedAt: new Date(),
          durationMs,
        },
      });
    } else if (creditCharged > 0) {
      await prisma.user.update({
        where: {
          id: context.user.id,
        },
        data: {
          credits: {
            increment: creditCharged,
          },
        },
      });
    }

    throw error;
  } finally {
    await prisma.aiOperationLock.deleteMany({
      where: {
        userId: context.user.id,
        operation: AI_OPERATION,
        requestHash,
      },
    });
  }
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
): Promise<GenerateScheduleResult | null> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await openAi.chat.completions.create({
    {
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
    },
    {
      maxRetries: 0,
      timeout: OPENAI_TIMEOUT_MS,
    },
  );

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  if (gptResponse === undefined) {
    return null;
  }

  return {
    schedule: generatedScheduleSchema.parse(JSON.parse(gptResponse)),
    model: completion.model,
    usage: {
      promptTokens: completion.usage?.prompt_tokens ?? null,
      completionTokens: completion.usage?.completion_tokens ?? null,
      totalTokens: completion.usage?.total_tokens ?? null,
    },
  };
}

function buildRequestHash({
  userId,
  hours,
  tasks,
}: {
  userId: string;
  hours: number;
  tasks: Task[];
}): string {
  const normalizedTasks = tasks
    .map(({ description, time, isDone }) => ({
      description,
      time,
      isDone,
    }))
    .sort((left, right) => {
      if (left.description !== right.description) {
        return left.description.localeCompare(right.description);
      }
      if (left.time !== right.time) {
        return left.time.localeCompare(right.time);
      }
      if (left.isDone !== right.isDone) {
        return Number(left.isDone) - Number(right.isDone);
      }
      return 0;
    });

  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        userId,
        hours,
        tasks: normalizedTasks,
      }),
    )
    .digest("hex");
}

async function createAiCallLog({
  userId,
  operation,
  requestHash,
  status,
  creditsCharged = 0,
  model,
  promptTokens,
  completionTokens,
  totalTokens,
  estimatedCostUsd,
  errorCode,
  errorMessage,
  responsePayload,
  startedAt,
  completedAt,
  durationMs,
}: {
  userId: string;
  operation: string;
  requestHash: string;
  status: AiLogStatus;
  creditsCharged?: number;
  model?: string;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  estimatedCostUsd?: number | null;
  errorCode?: string;
  errorMessage?: string;
  responsePayload?: string;
  startedAt?: Date;
  completedAt?: Date;
  durationMs?: number;
}) {
  return prisma.aiCallLog.create({
    data: {
      userId,
      operation,
      requestHash,
      status,
      creditsCharged,
      model,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd,
      errorCode,
      errorMessage,
      responsePayload,
      startedAt,
      completedAt,
      durationMs,
    },
  });
}

async function acquireAiOperationLock({
  userId,
  requestHash,
}: {
  userId: string;
  requestHash: string;
}) {
  const lockCreated = await tryCreateAiOperationLock({ userId, requestHash });
  if (lockCreated) {
    return;
  }

  const existingLock = await prisma.aiOperationLock.findUnique({
    where: {
      userId_operation: {
        userId,
        operation: AI_OPERATION,
      },
    },
  });

  if (existingLock && isLockExpired(existingLock.createdAt)) {
    await prisma.aiOperationLock.deleteMany({
      where: {
        id: existingLock.id,
        createdAt: existingLock.createdAt,
      },
    });

    const lockCreatedAfterCleanup = await tryCreateAiOperationLock({
      userId,
      requestHash,
    });
    if (lockCreatedAfterCleanup) {
      return;
    }
  }

  await createAiCallLog({
    userId,
    operation: AI_OPERATION,
    requestHash,
    status: AI_LOG_STATUS.rejectedInProgress,
    errorCode: "IN_PROGRESS",
    errorMessage: "An AI request is already in progress for this user.",
  });
  throw new HttpError(
    409,
    "An AI request is already in progress. Please wait for it to finish.",
  );
}

async function tryCreateAiOperationLock({
  userId,
  requestHash,
}: {
  userId: string;
  requestHash: string;
}) {
  try {
    await prisma.aiOperationLock.create({
      data: {
        userId,
        operation: AI_OPERATION,
        requestHash,
      },
    });
    return true;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return false;
    }

    throw error;
  }
}

function isLockExpired(createdAt: Date) {
  return createdAt.getTime() < Date.now() - LOCK_TTL_MS;
}

function estimateCostUsd(model: string, usage: AiUsage): number | null {
  if (
    usage.promptTokens === null ||
    usage.completionTokens === null ||
    usage.totalTokens === null
  ) {
    return null;
  }

  // Demo pricing estimate for observability only.
  const modelRates: Record<string, { inputPer1K: number; outputPer1K: number }> =
    {
      "gpt-3.5-turbo": {
        inputPer1K: 0.0005,
        outputPer1K: 0.0015,
      },
    };
  const fallbackRates = modelRates["gpt-3.5-turbo"];
  const rates = modelRates[model] ?? fallbackRates;
  const estimatedCost =
    (usage.promptTokens / 1000) * rates.inputPer1K +
    (usage.completionTokens / 1000) * rates.outputPer1K;

  return Number(estimatedCost.toFixed(8));
}

function getErrorCode(error: unknown): string {
  if (error instanceof APIConnectionTimeoutError) {
    return "OPENAI_TIMEOUT";
  }

  if (error instanceof HttpError) {
    return `HTTP_${error.statusCode}`;
  }

  return "OPENAI_CALL_FAILED";
}

function getErrorMessage(error: unknown): string {
  if (error instanceof APIConnectionTimeoutError) {
    return "OpenAI request timed out. Please try again.";
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Unknown AI operation error";
}
