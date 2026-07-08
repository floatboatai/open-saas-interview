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
import { getOpenAiClient } from "../ai-usage/openAiClient";
import {
  buildAiCallSuccessUpdate,
  createAiRequestHash,
  failAiCallAndRefund,
  reserveAiCallQuota,
} from "../ai-usage/usageLedger";
import {
  AI_CALL_OPERATION,
  AI_PROVIDER_OPENAI,
  type AiTokenUsage,
  getAiGenerateScheduleModel,
  isUserSubscribedForAi,
} from "../ai-usage/usagePolicy";
import { calculateDurationMs } from "../ai-usage/usageUpdates";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { type GeneratedSchedule, generatedScheduleSchema } from "./schedule";

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number().min(1).max(24),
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

  const userId = context.user.id;
  const { hours, idempotencyKey } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );
  const tasks = await context.entities.Task.findMany({
    where: {
      user: {
        id: userId,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  const requestHash = createAiRequestHash({
    hours,
    tasks: tasks.map(({ id, description, time }) => ({
      id,
      description,
      time,
    })),
  });

  const reservation = await reserveAiCallQuota({
    user: context.user,
    operation: AI_CALL_OPERATION.GenerateSchedule,
    idempotencyKey,
    requestHash,
    isSubscribed: isUserSubscribedForAi(context.user.subscriptionStatus),
  });

  if (reservation.kind === "alreadySucceeded") {
    return generatedScheduleSchema.parse(
      JSON.parse(reservation.responseContent),
    );
  }

  const aiCallStartedAt = Date.now();
  const aiModel = getAiGenerateScheduleModel();

  try {
    const generation = await generateScheduleWithGpt(tasks, hours, aiModel);
    if (generation === null) {
      throw new Error("OpenAI did not return a valid schedule.");
    }

    await prisma.$transaction(async (tx) => {
      const completedAt = new Date();
      const gptResponse = await tx.gptResponse.create({
        data: {
          user: { connect: { id: userId } },
          content: JSON.stringify(generation.schedule),
        },
      });

      await tx.aiCallLedger.update({
        where: {
          id: reservation.ledgerId,
        },
        data: buildAiCallSuccessUpdate({
          model: aiModel,
          provider: AI_PROVIDER_OPENAI,
          providerRequestId: generation.providerRequestId,
          tokenUsage: generation.tokenUsage,
          gptResponseId: gptResponse.id,
          completedAt,
          durationMs: calculateDurationMs(aiCallStartedAt, completedAt),
        }),
      });
    });

    return generation.schedule;
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown AI generation error";

    try {
      const completedAt = new Date();
      await failAiCallAndRefund({
        ledgerId: reservation.ledgerId,
        errorMessage,
        provider: AI_PROVIDER_OPENAI,
        durationMs: calculateDurationMs(aiCallStartedAt, completedAt),
      });
    } catch (ledgerError) {
      console.error("Failed to mark AI call as failed", {
        originalError: error,
        ledgerError,
      });
    }

    if (error instanceof HttpError) {
      throw error;
    }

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
  model: string,
): Promise<{
  schedule: GeneratedSchedule;
  tokenUsage: AiTokenUsage;
  providerRequestId: string;
} | null> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));
  const openAi = getOpenAiClient();

  const completion = await openAi.chat.completions.create({
    model,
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
    ? {
        schedule: generatedScheduleSchema.parse(JSON.parse(gptResponse)),
        tokenUsage: {
          promptTokens: completion.usage?.prompt_tokens,
          completionTokens: completion.usage?.completion_tokens,
          totalTokens: completion.usage?.total_tokens,
        },
        providerRequestId: completion.id,
      }
    : null;
}
