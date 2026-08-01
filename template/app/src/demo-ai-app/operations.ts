import OpenAI from "openai";
import type { GptResponse, Task, User } from "wasp/entities";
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
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";
import {
  AiCallOperation,
  AiCallStatus,
  createCallLog,
  estimateCostUsd,
  updateCallLogStatus,
} from "./callLog";
import { deductCreditAtomic, refundCreditAtomic } from "./credits";
import { checkIdempotency } from "./idempotency";
import { checkRateLimit, formatRetryAfter } from "./rateLimiter";
import { checkCostAlert } from "./costAlert";
import {
  checkCircuit,
  recordFailure,
  recordSuccess,
} from "./circuitBreaker";

const openAi = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  baseURL: process.env.OPENAI_BASE_URL,
});

/**
 * 当前使用的 OpenAI 模型名
 * 集中定义为常量避免魔法值，成本估算与调用共用
 * 通过 OPENAI_BASE_URL 代理到 DeepSeek，使用 DeepSeek 自有模型名
 */
const GPT_MODEL = "deepseek-v4-flash";

/**
 * OpenAI 调用 token 用量
 * 对应 completion.usage 字段，用于成本估算与日志记录
 * cacheHitTokens / cacheMissTokens 为 DeepSeek 等兼容服务扩展字段
 */
interface GptUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** 缓存命中输入 token 数（DeepSeek 扩展字段，OpenAI 不返回） */
  cacheHitTokens?: number;
  /** 缓存未命中输入 token 数（DeepSeek 扩展字段） */
  cacheMissTokens?: number;
}

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
  requestId: z.string().nonempty(),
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

  const { hours, requestId } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );

  // 幂等检查：同一 requestId 只处理一次
  // 防止重复点击、网络重试导致重复扣费与重复调用 OpenAI
  const idempotencyCheck = await checkIdempotency(requestId);
  if (idempotencyCheck.exists) {
    if (idempotencyCheck.status === AiCallStatus.Pending) {
      throw new HttpError(409, "上次请求仍在处理中，请稍后重试");
    }
    if (idempotencyCheck.status === AiCallStatus.Success) {
      throw new HttpError(409, "该请求已处理完成，请勿重复提交");
    }
    throw new HttpError(409, "上次调用失败，请生成新请求后重试");
  }

  const tasks = await context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
  });

  // 订阅用户不扣额度，非订阅用户原子预扣 1 credit
  // 预扣而非后扣：先扣再调 OpenAI，失败时回滚，彻底消除并发窗口
  const userIsSubscribed = isUserSubscribed(context.user);

  // 限流检查：基于近期成功调用次数，订阅用户与免费用户差异化阈值
  // 放在扣减前，避免无效请求消耗额度；失败调用不计入配额
  const rateLimitResult = await checkRateLimit(
    context.user.id,
    userIsSubscribed,
  );
  if (!rateLimitResult.allowed) {
    const retryHint = formatRetryAfter(rateLimitResult.retryAfterMs);
    throw new HttpError(
      429,
      `请求过于频繁，请 ${retryHint} 后重试`,
    );
  }

  // 熔断检查：OpenAI 连续失败时直接拒绝，避免无效调用消耗额度
  // 熔断是全局维度，因为 OpenAI 故障对所有用户生效
  const circuitState = checkCircuit();
  if (!circuitState.closed) {
    const retryHint = formatRetryAfter(circuitState.retryAfterMs);
    throw new HttpError(
      503,
      `AI 服务暂时不可用，请 ${retryHint} 后重试`,
    );
  }

  if (!userIsSubscribed) {
    const deductResult = await deductCreditAtomic(context.user.id);
    if (!deductResult.success) {
      throw new HttpError(
        402,
        "User has no subscription and is out of credits",
      );
    }
  }

  // 创建 pending 日志：标记请求已进入处理中状态
  // 若进程在此之后崩溃，超时回滚 Job 会发现 pending 记录并回滚额度
  await createCallLog({
    userId: context.user.id,
    operation: AiCallOperation.GenerateGptResponse,
    requestId,
    status: AiCallStatus.Pending,
  });

  // 调用 OpenAI 并计时，用于成本估算与耗时监控
  const startTime = Date.now();
  let gptCallResult: { schedule: GeneratedSchedule; usage: GptUsage } | null;
  try {
    gptCallResult = await generateScheduleWithGpt(tasks, hours);
  } catch (error) {
    // 调用异常：回滚额度并记失败日志，避免用户为失败调用买单
    const durationMs = Date.now() - startTime;
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    if (!userIsSubscribed) {
      await refundCreditAtomic(context.user.id);
    }
    await updateCallLogStatus(requestId, {
      status: AiCallStatus.Failed,
      durationMs,
      errorMessage,
    });
    recordFailure();
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  if (gptCallResult === null) {
    // OpenAI 未返回有效结果：同样回滚额度并记失败日志
    const durationMs = Date.now() - startTime;
    if (!userIsSubscribed) {
      await refundCreditAtomic(context.user.id);
    }
    await updateCallLogStatus(requestId, {
      status: AiCallStatus.Failed,
      durationMs,
      errorMessage: "OpenAI returned no valid schedule",
    });
    recordFailure();
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  // 成功：存储结果并记录成功日志（含 token 用量与估算成本）
  const durationMs = Date.now() - startTime;
  const { schedule, usage } = gptCallResult;
  const costUsd = estimateCostUsd({
    model: GPT_MODEL,
    // 有缓存分档时用 cacheHit/cacheMiss，无缓存时 promptTokens 全算 cacheMiss
    cacheHitTokens: usage.cacheHitTokens,
    cacheMissTokens: usage.cacheMissTokens ?? usage.promptTokens,
    completionTokens: usage.completionTokens,
  });

  await context.entities.GptResponse.create({
    data: {
      user: { connect: { id: context.user.id } },
      content: JSON.stringify(schedule),
    },
  });

  await updateCallLogStatus(requestId, {
    status: AiCallStatus.Success,
    tokensUsed: usage.totalTokens,
    cacheHitTokens: usage.cacheHitTokens,
    cacheMissTokens: usage.cacheMissTokens,
    costUsd: costUsd ?? undefined,
    durationMs,
  });

  // 熔断器记录成功，重置连续失败计数
  recordSuccess();

  // 成本告警：检查用户当日累计成本是否超阈值
  // 尽力而为，失败不阻塞返回
  await checkCostAlert(context.user.id);

  return schedule;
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
): Promise<{ schedule: GeneratedSchedule; usage: GptUsage } | null> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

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
    // DeepSeek 适配：显式禁用 thinking mode，否则 tool_choice 会失效
    // thinking mode 与 tool_choice 互斥，function calling 场景必须关闭
    // thinking 是 DeepSeek 扩展字段，as any 绕过 OpenAI SDK 严格类型
    thinking: { type: "disabled" },
  } as any);

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  if (gptResponse === undefined) {
    return null;
  }

  const schedule = generatedScheduleSchema.parse(JSON.parse(gptResponse));
  // DeepSeek 扩展字段不在 OpenAI SDK 类型中，用类型断言安全访问
  const rawUsage = completion.usage as Record<string, number | undefined> | undefined;
  const usage: GptUsage = {
    promptTokens: completion.usage?.prompt_tokens ?? 0,
    completionTokens: completion.usage?.completion_tokens ?? 0,
    totalTokens: completion.usage?.total_tokens ?? 0,
    // DeepSeek 缓存字段：prompt_cache_hit_tokens / prompt_cache_miss_tokens
    cacheHitTokens: rawUsage?.prompt_cache_hit_tokens,
    cacheMissTokens: rawUsage?.prompt_cache_miss_tokens,
  };
  return { schedule, usage };
}
