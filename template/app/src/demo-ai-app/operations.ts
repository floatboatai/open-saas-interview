import type { GptResponse, Task, User } from "wasp/entities";
import OpenAI from "openai";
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
import { withAiCostGuard } from "../ai/aiCostGuard";
import { AiCostError } from "../ai/aiErrors";
import type { AiProviderUsage } from "../ai/types";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });
const GPT_MODEL = "gpt-3.5-turbo";

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
  idempotencyKey: z.string().uuid(),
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

  const tasks = await context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
  });

  const promptText = buildSchedulePrompt(tasks, hours);
  const skipCreditDeduction = isUserSubscribed(context.user);

  try {
    const { result, requestId, fromCache } = await withAiCostGuard({
      userId: context.user.id,
      action: "generateGptResponse",
      idempotencyKey,
      provider: "openai",
      model: GPT_MODEL,
      promptText,
      skipCreditDeduction,
      execute: async () => {
        const scheduleResult = await generateScheduleWithGpt(tasks, hours);
        if (scheduleResult === null) {
          throw new Error("OpenAI returned an empty schedule");
        }

        return scheduleResult;
      },
    });

    if (!fromCache) {
      await context.entities.GptResponse.create({
        data: {
          user: { connect: { id: context.user.id } },
          content: JSON.stringify(result),
        },
      });
    }

    console.log(`AI schedule generated (requestId=${requestId})`);
    return result;
  } catch (error) {
    if (error instanceof AiCostError) {
      throw error;
    }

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

function buildSchedulePrompt(tasks: Task[], hours: number): string {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  return `I will work ${hours} hours today. Here are the tasks I have to complete: ${JSON.stringify(
    parsedTasks,
  )}. Please help me plan my day by breaking the tasks down into actionable subtasks with time and priority status.`;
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

type ScheduleGenerationResult = {
  result: GeneratedSchedule;
  usage: AiProviderUsage;
};

async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<ScheduleGenerationResult | null> {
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
        content: buildSchedulePrompt(tasks, hours),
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

  if (gptResponse === undefined) {
    return null;
  }

  const usage: AiProviderUsage = {
    promptTokens: completion.usage?.prompt_tokens ?? 0,
    completionTokens: completion.usage?.completion_tokens ?? 0,
    totalTokens: completion.usage?.total_tokens ?? 0,
  };

  return {
    result: generatedScheduleSchema.parse(JSON.parse(gptResponse)),
    usage,
  };
}
