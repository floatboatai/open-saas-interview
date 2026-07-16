import type { PrismaPromise } from "@prisma/client";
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
import { isRateLimited } from "./rateLimiter";
import { buildCallLogData, type CallLogInput } from "./callLogger";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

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

  // ── Rate limiting ────────────────────────────────────────────
  const subscribed = isUserSubscribed(context.user);
  if (isRateLimited(context.user.id, subscribed)) {
    // Log the rate-limited attempt
    const logData = buildCallLogData({
      userId: context.user.id,
      model: "gpt-3.5-turbo",
      status: "rate_limited",
      ip: (rawArgs as any)?.ip,
    });
    await prisma.aICallLog.create({ data: logData });

    const retryAfterSec = 60;
    throw new HttpError(
      429,
      `Rate limit exceeded. Retry after ${retryAfterSec} seconds.`,
    );
  }

  // ── Quota check (non-subscribed users) ───────────────────────
  if (!subscribed && context.user.credits <= 0) {
    const logData = buildCallLogData({
      userId: context.user.id,
      model: "gpt-3.5-turbo",
      status: "quota_exhausted",
      ip: (rawArgs as any)?.ip,
    });
    await prisma.aICallLog.create({ data: logData });

    throw new HttpError(
      402,
      "User has no subscription and is out of credits",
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
  });

  const startTime = Date.now();
  let completion: Awaited<ReturnType<typeof openAi.chat.completions.create>> | null = null;

  try {
    console.log("Calling open AI api");
    const result = await generateScheduleWithGpt(tasks, hours);
    if (result === null) {
      // Log the failed attempt
      await prisma.aICallLog.create({
        data: buildCallLogData({
          userId: context.user.id,
          model: "gpt-3.5-turbo",
          status: "error",
          duration: Date.now() - startTime,
          ip: (rawArgs as any)?.ip,
          errorMessage: "OpenAI returned null response",
        }),
      });
      throw new HttpError(
        500,
        "Encountered a problem in communication with OpenAI",
      );
    }

    const generatedSchedule = result.schedule;
    completion = result.completion;

    const createResponse = context.entities.GptResponse.create({
      data: {
        user: { connect: { id: context.user.id } },
        content: JSON.stringify(generatedSchedule),
      },
    });

    const transactions: PrismaPromise<GptResponse | User>[] = [createResponse];

    if (!subscribed) {
      const decrementCredit = context.entities.User.update({
        where: { id: context.user.id },
        data: {
          credits: {
            decrement: 1,
          },
        },
      });
      transactions.push(decrementCredit);
    }

    // Log the successful call (inside transaction for atomicity)
    const callLog = buildCallLogData({
      userId: context.user.id,
      model: "gpt-3.5-turbo",
      status: "success",
      duration: Date.now() - startTime,
      ip: (rawArgs as any)?.ip,
      openAiResponse: completion,
    });
    transactions.push(
      context.entities.aICallLog.create({ data: callLog }) as any,
    );

    console.log("Decrementing credits and saving response");
    await prisma.$transaction(transactions);

    return generatedSchedule;
  } catch (error) {
    // Log unhandled errors (not HttpError — those are intentional)
    if (error instanceof HttpError) throw error;

    await prisma.aICallLog.create({
      data: buildCallLogData({
        userId: context.user.id,
        model: "gpt-3.5-turbo",
        status: "error",
        duration: Date.now() - startTime,
        ip: (rawArgs as any)?.ip,
        errorMessage: error instanceof Error ? error.message : "Unknown error",
      }),
    });

    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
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
): Promise<{ schedule: GeneratedSchedule; completion: Awaited<ReturnType<typeof openAi.chat.completions.create>> } | null> {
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

  if (gptResponse === undefined) return null;

  return {
    schedule: generatedScheduleSchema.parse(JSON.parse(gptResponse)),
    completion,
  };
}
