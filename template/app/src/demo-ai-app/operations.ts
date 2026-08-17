import type { AiUsageLog, GptResponse, Task } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
import type {
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GetAllTasksByUser,
  GetGptResponses,
  GetRecentAiUsageLogs,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  AI_MODEL_GENERATE_SCHEDULE,
  AI_OPERATION_GENERATE_SCHEDULE,
  assertAiUsageAllowed,
  buildGenerateScheduleRequestHash,
  getErrorMessage,
  isUserSubscribed,
  logAiUsage,
} from "./aiUsage";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

type OpenAiToolCall = {
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

type OpenAiChatCompletionResponse = {
  choices: Array<{
    message: {
      tool_calls?: OpenAiToolCall[];
    };
  }>;
};

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number().min(1).max(24),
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
  });

  const requestHash = buildGenerateScheduleRequestHash({
    userId: context.user.id,
    hours,
    tasks,
  });

  await assertAiUsageAllowed({
    context,
    user: context.user,
    operation: AI_OPERATION_GENERATE_SCHEDULE,
    requestHash,
  });

  const shouldChargeCredit = !isUserSubscribed(context.user);
  if (shouldChargeCredit) {
    const creditReservation = await prisma.user.updateMany({
      where: {
        id: context.user.id,
        credits: { gt: 0 },
      },
      data: {
        credits: {
          decrement: 1,
        },
      },
    });

    if (creditReservation.count !== 1) {
      await logAiUsage({
        context,
        userId: context.user.id,
        operation: AI_OPERATION_GENERATE_SCHEDULE,
        requestHash,
        status: "REJECTED",
        errorCode: "OUT_OF_CREDITS",
        errorMessage: "User has no subscription and is out of credits",
      });
      throw new HttpError(
        402,
        "User has no subscription and is out of credits",
      );
    }
  }

  const startedAt = Date.now();

  try {
    console.log("Calling open AI api");
    const generatedSchedule = await generateScheduleWithGpt(tasks, hours);
    const latencyMs = Date.now() - startedAt;

    if (generatedSchedule === null) {
      await logAiUsage({
        context,
        userId: context.user.id,
        operation: AI_OPERATION_GENERATE_SCHEDULE,
        requestHash,
        status: "FAILED",
        model: AI_MODEL_GENERATE_SCHEDULE,
        errorCode: "EMPTY_AI_RESPONSE",
        errorMessage: "OpenAI returned no tool-call payload",
        latencyMs,
      });

      throw new HttpError(
        500,
        "Encountered a problem in communication with OpenAI",
      );
    }

    console.log("Saving generated response");
    const savedResponse = await context.entities.GptResponse.create({
      data: {
        user: { connect: { id: context.user.id } },
        content: JSON.stringify(generatedSchedule),
      },
    });

    await logAiUsage({
      context,
      userId: context.user.id,
      operation: AI_OPERATION_GENERATE_SCHEDULE,
      requestHash,
      status: "SUCCESS",
      model: AI_MODEL_GENERATE_SCHEDULE,
      responseId: savedResponse.id,
      latencyMs,
    });

    return generatedSchedule;
  } catch (error) {
    if (shouldChargeCredit) {
      await prisma.user.update({
        where: { id: context.user.id },
        data: {
          credits: {
            increment: 1,
          },
        },
      });
    }

    if (error instanceof HttpError) {
      throw error;
    }

    await logAiUsage({
      context,
      userId: context.user.id,
      operation: AI_OPERATION_GENERATE_SCHEDULE,
      requestHash,
      status: "FAILED",
      model: AI_MODEL_GENERATE_SCHEDULE,
      errorCode: "AI_OPERATION_FAILED",
      errorMessage: getErrorMessage(error),
      latencyMs: Date.now() - startedAt,
    });

    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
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

export const getRecentAiUsageLogs: GetRecentAiUsageLogs<
  void,
  AiUsageLog[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  return context.entities.AiUsageLog.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
    take: 8,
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
): Promise<GeneratedSchedule | null> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await createChatCompletion({
    model: AI_MODEL_GENERATE_SCHEDULE,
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

  return gptResponse !== undefined
    ? generatedScheduleSchema.parse(JSON.parse(gptResponse))
    : null;
}
async function createChatCompletion(
  body: Record<string, unknown>,
): Promise<OpenAiChatCompletionResponse> {
  const response = await fetch(
    `${env.OPENAI_BASE_URL.replace(/\/$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `OpenAI-compatible provider returned ${response.status}: ${errorBody}`,
    );
  }

  return (await response.json()) as OpenAiChatCompletionResponse;
}
