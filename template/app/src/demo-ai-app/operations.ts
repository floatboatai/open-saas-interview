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

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

// --- 新增：风控防刷配置 ---
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1分钟限流时间窗口
const MAX_REQUESTS_PER_WINDOW = 3;      // 每分钟最多允许调用3次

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

  const userId = context.user.id;

  // ==========================================
  // 1. 新增：限流防刷 (Rate Limiting)
  // ==========================================
  const windowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MS);
  const recentUsages = await context.entities.AiUsage.count({
    where: { userId: userId, createdAt: { gte: windowStart } }
  });

  if (recentUsages >= MAX_REQUESTS_PER_WINDOW) {
    // 异步记录恶意触发限流的日志，不阻塞主流程抛出异常
    await context.entities.AiUsage.create({
      data: { userId, action: 'generate_schedule', cost: 0, status: 'RATE_LIMITED' }
    }).catch(console.error);
    
    throw new HttpError(429, "Too many requests. Please try again later.");
  }

  // 2. 参数校验与前置数据查询 (保留原有逻辑)
  const { hours } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );
  
  const tasks = await context.entities.Task.findMany({
    where: {
      user: { id: userId },
    },
  });

  // 3. 调用外部 AI 接口 (耗时操作，必须放在数据库事务之外)
  console.log("Calling open AI api");
  const generatedSchedule = await generateScheduleWithGpt(tasks, hours);
  if (generatedSchedule === null) {
    await context.entities.AiUsage.create({
      data: { userId, action: 'generate_schedule', cost: 0, status: 'ERROR' }
    }).catch(console.error);
    
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  // ==========================================
  // 4. 核心重构：防并发超卖的交互式事务 (Interactive Transaction)
  // ==========================================
  const isSubscribed = isUserSubscribed(context.user);
  const cost = isSubscribed ? 0 : 1; // 订阅用户不扣费，但留审计流水

  console.log("Executing transaction for credits and saving response");
  
  try {
    // 使用 $transaction(async (tx) => {}) 替代原有的 PrismaPromise 数组并发执行
    // 确保查询余额和扣费在同一个数据库事务中原子化完成
    await prisma.$transaction(async (tx) => {
      // 如果未订阅，检查额度并扣费
      if (!isSubscribed) {
        // 事务内实时查询余额，杜绝高并发超卖
        const currentUser = await tx.user.findUnique({
          where: { id: userId },
          select: { credits: true }
        });

        if (!currentUser || currentUser.credits < cost) {
          throw new Error("INSUFFICIENT_CREDITS");
        }

        // 执行扣费
        await tx.user.update({
          where: { id: userId },
          data: { credits: { decrement: cost } }
        });
      }

      // 保存生成的响应结果
      await tx.gptResponse.create({
        data: {
          user: { connect: { id: userId } },
          content: JSON.stringify(generatedSchedule),
        },
      });

      // 无论是否订阅，都记录 AI 调用流水账 (审计用)
      await tx.aiUsage.create({
        data: {
          userId,
          action: 'generate_schedule',
          cost,
          status: 'SUCCESS'
        }
      });
    });
  } catch (error: any) {
    if (error.message === "INSUFFICIENT_CREDITS") {
      // 如果是因为余额不足回滚，补记一条失败流水
      await context.entities.AiUsage.create({
        data: { userId, action: 'generate_schedule', cost: 0, status: 'INSUFFICIENT_CREDITS' }
      }).catch(console.error);
      throw new HttpError(402, "User has no subscription and is out of credits");
    }
    console.error("Transaction failed:", error);
    throw new HttpError(500, "Failed to save data and deduct credits");
  }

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