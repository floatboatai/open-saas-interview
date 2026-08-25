import { randomUUID } from "node:crypto";
import OpenAI from "openai";
import type { GptResponse, Task } from "wasp/entities";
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
import { AiOperationName, runAiOperation } from "../ai-usage/aiOperation";
import type { AiExecutionResult } from "../ai-usage/guard";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

// `OPENAI_BASE_URL` defaults to OpenAI's own endpoint, so this is a direct call
// unless an operator points it at a proxy or a compatible self-hosted endpoint.
const openAi = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  baseURL: env.OPENAI_BASE_URL,
});

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
  /**
   * Client-supplied retry token. Two requests carrying the same key are the same
   * logical call: the second one gets the first one's answer instead of a second
   * charge. See `src/ai-usage/README.md`.
   *
   * Bounded in length because it is attacker-controlled and lands in a unique
   * index. Optional for backwards compatibility with older clients — when it is
   * missing we mint one, and duplicate suppression falls back to hashing the
   * arguments.
   */
  idempotencyKey: z.string().min(8).max(200).optional(),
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

  const outcome = await runAiOperation({
    user: context.user,
    operation: AiOperationName.GenerateGptResponse,
    // What makes two requests "the same": the tasks and the hours. Deliberately
    // not the idempotency key or a timestamp — including either would make every
    // request unique and silently disable duplicate detection.
    args: {
      hours,
      tasks: tasks.map(({ description, time }) => ({ description, time })),
    },
    idempotencyKey: idempotencyKey ?? randomUUID(),
    // Validate on the way out of the cache too: a stored payload from an older
    // schema should fail loudly here rather than reach the client half-shaped.
    decodeResult: (json) => generatedScheduleSchema.parse(JSON.parse(json)),
    execute: () => generateScheduleWithGpt(tasks, hours),
  });

  // Only a call we actually made adds to the user's history. A replayed call is
  // the same logical response, so it must not create a second row.
  //
  // If this write fails the user has been charged for a schedule they can still
  // see (it is returned below) but which is missing from their history. That is
  // the cheaper failure: the alternative, writing history inside the guarded
  // call, would refund the credit and re-pay OpenAI on the retry.
  if (outcome.kind === "executed") {
    await context.entities.GptResponse.create({
      data: {
        user: { connect: { id: context.user.id } },
        content: JSON.stringify(outcome.result),
      },
    });
  }

  return outcome.result;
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

/**
 * The provider call, and nothing else.
 *
 * Returns token usage alongside the result so the guard can price the call.
 * Throwing from here is safe and expected: the guard refunds the reserved credit
 * and records the failure, so a malformed model response costs the user nothing.
 */
async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<AiExecutionResult<GeneratedSchedule>> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await openAi.chat.completions.create({
    model: env.OPENAI_MODEL,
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

  const gptArguments = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  if (gptArguments === undefined) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  return {
    result: generatedScheduleSchema.parse(JSON.parse(gptArguments)),
    // Report the model the API actually served, not the one we asked for: an
    // alias can resolve to something priced differently.
    model: completion.model ?? env.OPENAI_MODEL,
    promptTokens: completion.usage?.prompt_tokens ?? 0,
    completionTokens: completion.usage?.completion_tokens ?? 0,
  };
}
