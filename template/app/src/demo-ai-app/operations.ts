import type { PrismaPromise } from "@prisma/client";
import OpenAI from "openai";
import type { Animation, GptResponse, Task, User, VideoTask } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
import type {
  ConvertAnimationToVideo,
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GenerateHtmlAnimation,
  GetAllTasksByUser,
  GetGptResponses,
  GetVideoTaskStatus,
  OptimizePrompt,
  RetryVideoConversion,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";
import { executeVideoConversion } from "./videoProcessor";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

//#region Video Task Operations
const convertAnimationToVideoInputSchema = z.object({
  animationId: z.string().nonempty(),
});

type ConvertAnimationToVideoInput = z.infer<typeof convertAnimationToVideoInputSchema>;

export const convertAnimationToVideo: ConvertAnimationToVideo<
  ConvertAnimationToVideoInput,
  VideoTask
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { animationId } = ensureArgsSchemaOrThrowHttpError(
    convertAnimationToVideoInputSchema,
    rawArgs,
  );

  const animation = await context.entities.Animation.findFirst({
    where: {
      id: animationId,
      user: { id: context.user.id },
    },
  });

  if (!animation) {
    throw new HttpError(444, "Animation not found");
  }

  const videoTask = await context.entities.VideoTask.create({
    data: {
      animation: { connect: { id: animationId } },
      status: "PENDING",
      retryCount: 0,
    },
  });

  // Trigger background asynchronous processing
  setTimeout(() => {
    executeVideoConversion(videoTask.id).catch((err) => {
      console.error("Async video task execution error:", err);
    });
  }, 100);

  return videoTask;
};

const retryVideoConversionInputSchema = z.object({
  videoTaskId: z.string().nonempty(),
});

type RetryVideoConversionInput = z.infer<typeof retryVideoConversionInputSchema>;

export const retryVideoConversion: RetryVideoConversion<
  RetryVideoConversionInput,
  VideoTask
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { videoTaskId } = ensureArgsSchemaOrThrowHttpError(
    retryVideoConversionInputSchema,
    rawArgs,
  );

  const existingTask = await context.entities.VideoTask.findFirst({
    where: {
      id: videoTaskId,
      animation: { user: { id: context.user.id } },
    },
  });

  if (!existingTask) {
    throw new HttpError(444, "Video task not found");
  }

  if (existingTask.retryCount >= 3) {
    throw new HttpError(
      400,
      "Maximum retry limit of 3 attempts reached for this video conversion task",
    );
  }

  const updatedTask = await context.entities.VideoTask.update({
    where: { id: videoTaskId },
    data: {
      status: "PENDING",
      errorReason: null,
      retryCount: { increment: 1 },
    },
  });

  // Re-trigger background asynchronous processing
  setTimeout(() => {
    executeVideoConversion(updatedTask.id).catch((err) => {
      console.error("Async retry video task execution error:", err);
    });
  }, 100);

  return updatedTask;
};

const getVideoTaskStatusInputSchema = z.object({
  animationId: z.string().nonempty(),
});

type GetVideoTaskStatusInput = z.infer<typeof getVideoTaskStatusInputSchema>;

export const getVideoTaskStatus: GetVideoTaskStatus<
  GetVideoTaskStatusInput,
  VideoTask | null
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { animationId } = ensureArgsSchemaOrThrowHttpError(
    getVideoTaskStatusInputSchema,
    rawArgs,
  );

  return context.entities.VideoTask.findFirst({
    where: {
      animationId,
      animation: { user: { id: context.user.id } },
    },
    orderBy: { createdAt: "desc" },
  });
};
//#endregion

export const htmlAnimationSchema = z.object({
  title: z.string(),
  htmlContent: z.string(),
  description: z.string(),
});

export type HtmlAnimationResult = z.infer<typeof htmlAnimationSchema>;

const generateHtmlAnimationInputSchema = z.object({
  prompt: z.string().nonempty(),
});

type GenerateHtmlAnimationInput = z.infer<typeof generateHtmlAnimationInputSchema>;

export const generateHtmlAnimation: GenerateHtmlAnimation<
  GenerateHtmlAnimationInput,
  Animation
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { prompt } = ensureArgsSchemaOrThrowHttpError(
    generateHtmlAnimationInputSchema,
    rawArgs,
  );

  console.log("Calling OpenAI API to generate HTML animation");
  const aiResult = await generateHtmlAnimationWithGpt(prompt);
  if (aiResult === null) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  const animation = await context.entities.Animation.create({
    data: {
      user: { connect: { id: context.user.id } },
      prompt,
      title: aiResult.title,
      htmlContent: aiResult.htmlContent,
      description: aiResult.description,
    },
  });

  return animation;
};

export const optimizedPromptSchema = z.object({
  originalPrompt: z.string(),
  originalScore: z.number(),
  optimizedPrompt: z.string(),
  optimizedScore: z.number(),
  improvements: z.array(z.string()),
});

export type OptimizedPromptResult = z.infer<typeof optimizedPromptSchema>;

const optimizePromptInputSchema = z.object({
  prompt: z.string().nonempty(),
});

type OptimizePromptInput = z.infer<typeof optimizePromptInputSchema>;

export const optimizePrompt: OptimizePrompt<
  OptimizePromptInput,
  OptimizedPromptResult
> = async (rawArgs, context) => {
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

  console.log("Calling OpenAI API to optimize prompt");
  const result = await optimizePromptWithGpt(prompt);
  if (result === null) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  return result;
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
  });

  console.log("Calling open AI api");
  const generatedSchedule = await generateScheduleWithGpt(tasks, hours);
  if (generatedSchedule === null) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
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
): Promise<GeneratedSchedule | null> {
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

  return gptResponse !== undefined
    ? generatedScheduleSchema.parse(JSON.parse(gptResponse))
    : null;
}

async function optimizePromptWithGpt(
  prompt: string,
): Promise<OptimizedPromptResult | null> {
  const completion = await openAi.chat.completions.create({
    model: "gpt-3.5-turbo",
    messages: [
      {
        role: "system",
        content:
          "You are an expert prompt engineer. Your job is to evaluate a user's prompt or task description, give it an initial score (0-100), rewrite it to be clearer, more specific, detailed, and actionable, give the rewritten prompt a score (0-100), and list key improvements made.",
      },
      {
        role: "user",
        content: `Please evaluate and optimize this prompt/task description: "${prompt}"`,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "parseOptimizedPrompt",
          description: "Parses the optimized prompt details and evaluation scores",
          parameters: z.toJSONSchema(optimizedPromptSchema),
        },
      },
    ],
    tool_choice: {
      type: "function",
      function: {
        name: "parseOptimizedPrompt",
      },
    },
    temperature: 0.7,
  });

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  return gptResponse !== undefined
    ? optimizedPromptSchema.parse(JSON.parse(gptResponse))
    : null;
}

async function generateHtmlAnimationWithGpt(
  prompt: string,
): Promise<HtmlAnimationResult | null> {
  const completion = await openAi.chat.completions.create({
    model: "gpt-3.5-turbo",
    messages: [
      {
        role: "system",
        content:
          "You are an expert web animator and frontend developer. Given a user prompt, create a beautiful, self-contained, interactive or continuous HTML/CSS/JS animation. Return a title, description, and htmlContent. The htmlContent MUST be complete HTML with inline CSS and JS inside <style> and <script> tags.",
      },
      {
        role: "user",
        content: `Create a standalone HTML animation based on this prompt: "${prompt}"`,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "parseHtmlAnimation",
          description: "Parses the generated HTML animation title, htmlContent, and description",
          parameters: z.toJSONSchema(htmlAnimationSchema),
        },
      },
    ],
    tool_choice: {
      type: "function",
      function: {
        name: "parseHtmlAnimation",
      },
    },
    temperature: 0.7,
  });

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  return gptResponse !== undefined
    ? htmlAnimationSchema.parse(JSON.parse(gptResponse))
    : null;
}
