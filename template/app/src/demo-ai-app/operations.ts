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
  OptimizePrompt,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";
import {
  computeIdempotencyKey,
  claimAiCall,
  guardAiCall,
  finalizeAiCall,
  releaseAiCall,
  estimateCostCents,
} from "./aiGuard";

// DeepSeek is OpenAI-compatible: if DEEPSEEK_API_KEY is provided we point the
// same SDK at DeepSeek's base URL. Otherwise we fall back to OpenAI.
const openAiApiKey = env.DEEPSEEK_API_KEY ?? env.OPENAI_API_KEY;
const openAi = new OpenAI({
  apiKey: openAiApiKey,
  ...(env.DEEPSEEK_BASE_URL ? { baseURL: env.DEEPSEEK_BASE_URL } : {}),
});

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

  // --- AI cost & abuse control: idempotency + atomic rate/budget ---
  const kind = "schedule";
  const idempotencyKey = computeIdempotencyKey(context.user.id, kind, { hours });
  const reservedCostCents = estimateCostCents(
    env.AI_RESERVE_MAX_TOKENS,
    env.AI_COST_PER_1K_TOKENS_CENTS,
  );
  // Claim a pending row (blocks duplicate identical calls via the DB unique
  // constraint) and pre-authorize rate limit + budget in one DB transaction.
  const usageId = await claimAiCall({
    userId: context.user.id,
    idempotencyKey,
    kind,
    model: env.AI_MODEL,
  });

  let finalized = false;
  let guarded = false;
  try {
    await guardAiCall(context.user.id, {
      maxPerMinute: env.AI_RATE_LIMIT_PER_MINUTE,
      dailyBudgetCents: env.AI_DAILY_BUDGET_CENTS,
      reservedCostCents,
    });
    guarded = true;

    const tasks = await context.entities.Task.findMany({
      where: {
        user: {
          id: context.user.id,
        },
      },
    });

    console.log("Calling open AI api");
    const { schedule: generatedSchedule, usage } = await generateScheduleWithGpt(
      tasks,
      hours,
    );
    if (generatedSchedule === null) {
      throw new HttpError(
        500,
        "Encountered a problem in communication with OpenAI",
      );
    }

    // Record real token usage + cost; releases the over-reserved budget.
    if (usage) {
      await finalizeAiCall({
        usageId,
        userId: context.user.id,
        promptTokens: usage.prompt_tokens,
        completionTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
        actualCostCents: estimateCostCents(
          usage.total_tokens,
          env.AI_COST_PER_1K_TOKENS_CENTS,
        ),
        reservedCostCents,
      });
      finalized = true;
    }

    const createResponse = context.entities.GptResponse.create({
      data: {
        user: { connect: { id: context.user.id } },
        content: JSON.stringify(generatedSchedule),
      },
    });

    const transactions: PrismaPromise<GptResponse | User>[] = [createResponse];

    // We decrement the credits for users without an active subscription
    // after using up tokens to get a daily plan from Chat GPT.
    //
    // This way, users don't feel cheated if something goes wrong.
    // On the flipside, users can theoretically abuse this and spend more
    // credits than they have, but the damage should be pretty limited.
    //
    // Think about which option you prefer for your app and edit the code accordingly.
    if (!isUserSubscribed(context.user)) {
      if (context.user.credits > 0) {
        const decrementCredit = context.entities.User.update({
          where: { id: context.user.id },
          data: {
            credits: {
              decrement: 1,
            },
          },
        });
        transactions.push(decrementCredit);
      } else {
        throw new HttpError(
          402,
          "User has no subscription and is out of credits",
        );
      }
    }

    console.log("Decrementing credits and saving response");
    await prisma.$transaction(transactions);

    return generatedSchedule;
  } catch (err) {
    // Roll back the pre-authorization (and the pending row) so the user can retry.
    if (!finalized) {
      await releaseAiCall({
        usageId,
        userId: context.user.id,
        reservedCostCents,
        releaseBudget: guarded,
      });
    }
    throw err;
  }
};

const optimizePromptInputSchema = z.object({
  prompt: z.string().min(1).max(4000),
});

type OptimizePromptInput = z.infer<typeof optimizePromptInputSchema>;

export const optimizePrompt: OptimizePrompt<OptimizePromptInput, string> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { prompt } = ensureArgsSchemaOrThrowHttpError(
    optimizePromptInputSchema,
    rawArgs,
  );

  // --- AI cost & abuse control: idempotency + atomic rate/budget ---
  const kind = "optimize";
  const idempotencyKey = computeIdempotencyKey(context.user.id, kind, { prompt });
  const reservedCostCents = estimateCostCents(
    env.AI_RESERVE_MAX_TOKENS,
    env.AI_COST_PER_1K_TOKENS_CENTS,
  );
  const usageId = await claimAiCall({
    userId: context.user.id,
    idempotencyKey,
    kind,
    model: env.AI_MODEL,
  });

  let finalized = false;
  let guarded = false;
  try {
    await guardAiCall(context.user.id, {
      maxPerMinute: env.AI_RATE_LIMIT_PER_MINUTE,
      dailyBudgetCents: env.AI_DAILY_BUDGET_CENTS,
      reservedCostCents,
    });
    guarded = true;

    const completion = await openAi.chat.completions.create({
      model: env.AI_MODEL,
      temperature: 0.3,
      messages: [
        {
          role: "system",
          content:
            "You are an expert prompt engineer. Rewrite the user's raw instruction into a clear, specific, and effective prompt. Add: (1) the goal, (2) relevant context, (3) explicit constraints, and (4) the desired output format. Keep it concise and faithful to the user's intent.",
        },
        { role: "user", content: prompt },
      ],
    });

    const usage = completion.usage;
    if (usage) {
      await finalizeAiCall({
        usageId,
        userId: context.user.id,
        promptTokens: usage.prompt_tokens,
        completionTokens: usage.completion_tokens,
        totalTokens: usage.total_tokens,
        actualCostCents: estimateCostCents(
          usage.total_tokens,
          env.AI_COST_PER_1K_TOKENS_CENTS,
        ),
        reservedCostCents,
      });
      finalized = true;
    }

    const optimized = completion.choices[0]?.message?.content?.trim();
    return optimized && optimized.length > 0 ? optimized : prompt;
  } catch (err) {
    if (!finalized) {
      await releaseAiCall({
        usageId,
        userId: context.user.id,
        reservedCostCents,
        releaseBudget: guarded,
      });
    }
    throw err;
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
): Promise<{ schedule: GeneratedSchedule | null; usage: OpenAI.CompletionUsage | null }> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await openAi.chat.completions.create({
    model: env.AI_MODEL, // configurable via AI_MODEL (defaults to deepseek-chat)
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

  return { schedule, usage: completion.usage ?? null };
}
