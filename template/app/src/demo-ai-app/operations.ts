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
import {
  acquireAiOperationLock,
  buildAiCallSuccessUpdate,
  buildAiRequestHash,
  chargeAiCreditOrThrow,
  createStartedAiCallLog,
  enforceAiRateLimit,
  findRecentReusableAiResponse,
  handleAiCallFailure,
  logReusedAiResponse,
  OPENAI_TIMEOUT_MS,
  releaseAiOperationLock,
  type AiUsage,
} from "./aiUsageControl";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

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

  const requestHash = buildAiRequestHash({
    userId: context.user.id,
    hours,
    tasks,
  });
  const recentSuccessfulCall = await findRecentReusableAiResponse({
    userId: context.user.id,
    requestHash,
  });

  if (recentSuccessfulCall?.responsePayload) {
    const reusedResponse = generatedScheduleSchema.parse(
      JSON.parse(recentSuccessfulCall.responsePayload),
    );
    await logReusedAiResponse({
      userId: context.user.id,
      requestHash,
      responsePayload: recentSuccessfulCall.responsePayload,
    });

    return reusedResponse;
  }

  await enforceAiRateLimit({
    userId: context.user.id,
    requestHash,
  });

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
      creditCharged = await chargeAiCreditOrThrow({
        userId: context.user.id,
        requestHash,
      });
    }

    startedLogId = await createStartedAiCallLog({
      userId: context.user.id,
      requestHash,
      creditsCharged: creditCharged,
      startedAt: new Date(startTime),
    });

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
      buildAiCallSuccessUpdate({
        logId: startedLogId,
        model: generatedSchedule.model,
        usage: generatedSchedule.usage,
        responsePayload,
        durationMs,
      }),
    ]);

    return generatedSchedule.schedule;
  } catch (error) {
    await handleAiCallFailure({
      userId: context.user.id,
      startedLogId,
      creditCharged,
      durationMs: Date.now() - startTime,
      error,
    });

    throw error;
  } finally {
    await releaseAiOperationLock({
      userId: context.user.id,
      requestHash,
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

  // When AI_MOCK_MODE is enabled, skip real OpenAI calls and return mock data.
  if (env.AI_MOCK_MODE) {
    console.log("[AI_MOCK_MODE] Skipping real OpenAI call, returning mock data");
    // Simulate real OpenAI API latency so concurrency lock tests work correctly
    await new Promise((resolve) => setTimeout(resolve, env.AI_MOCK_DELAY_MS));
    return buildMockScheduleResponse(tasks, hours);
  }

  const completion = await openAi.chat.completions.create(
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

function buildMockScheduleResponse(
  tasks: Task[],
  _hours: number,
): GenerateScheduleResult {
  const scheduleTasks = tasks.map((task, index) => ({
    name: task.description,
    priority: (index === 0 ? "high" : "medium") as "low" | "medium" | "high",
  }));

  const taskItems = tasks.flatMap((task) => [
    {
      description: `Plan and prepare for: ${task.description}`,
      time: 0.5,
      taskName: task.description,
    },
    {
      description: `Execute core work on: ${task.description}`,
      time: 1.0,
      taskName: task.description,
    },
    {
      description: `Review and finalize: ${task.description}`,
      time: 0.5,
      taskName: task.description,
    },
  ]);

  return {
    schedule: {
      tasks: scheduleTasks,
      taskItems,
    },
    model: "gpt-3.5-turbo-mock",
    usage: {
      promptTokens: 100,
      completionTokens: 200,
      totalTokens: 300,
    },
  };
}
