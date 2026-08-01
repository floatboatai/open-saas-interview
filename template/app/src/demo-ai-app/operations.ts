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
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  AiCallOperation,
  completeAiCall,
  estimateCostUsd,
  failAiCall,
  isProviderAvailabilityFailure,
} from "./callLog";
import { checkCircuit, recordFailure, recordSuccess } from "./circuitBreaker";
import { checkCostAlert } from "./costAlert";
import { reserveAiCall } from "./credits";
import {
  MAX_AI_OUTPUT_TOKENS,
  MAX_TASK_DESCRIPTION_CHARS,
  MAX_TASK_TIME_CHARS,
  MAX_TASKS_PER_AI_CALL,
  type PlannerPromptTask,
  prepareTasksForPrompt,
} from "./promptBudget";
import { resolveAiProviderConfig } from "./providerConfig";
import { formatRetryAfter } from "./rateLimiter";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

const aiProvider = resolveAiProviderConfig({
  apiKey: env.OPENAI_API_KEY,
  baseURL: env.OPENAI_BASE_URL,
  model: env.OPENAI_MODEL,
  timeoutMs: env.OPENAI_REQUEST_TIMEOUT_MS,
});
const openAi = new OpenAI({
  apiKey: aiProvider.apiKey,
  baseURL: aiProvider.baseURL,
  timeout: aiProvider.timeoutMs,
  // 重试由账本 requestId 控制，禁止 SDK 隐藏重试，
  // 避免一次准入的请求被 provider 多次计费
  maxRetries: 0,
});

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
  hours: z.number().min(1).max(24),
  requestId: z.uuid(),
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

  // 输入校验失败时不创建可计费的预留，避免无效请求占用额度
  const tasks = await context.entities.Task.findMany({
    where: { user: { id: context.user.id } },
    take: MAX_TASKS_PER_AI_CALL + 1,
  });
  let promptTasks: PlannerPromptTask[];
  try {
    promptTasks = prepareTasksForPrompt(tasks);
  } catch (error) {
    throw new HttpError(
      400,
      error instanceof Error ? error.message : "Task input exceeds AI limits",
    );
  }

  // 准入事务：占位、限流、扣减额度、创建 pending 日志在同一事务提交。
  // 已完成的重复请求直接重放结果，不再调用 OpenAI。
  const admission = await reserveAiCall({
    userId: context.user.id,
    operation: AiCallOperation.GenerateGptResponse,
    requestId,
    leaseExpiresAt: new Date(Date.now() + aiProvider.leaseDurationMs),
  });
  if (admission.kind === "existing_success") {
    return generatedScheduleSchema.parse(JSON.parse(admission.resultContent));
  }
  if (admission.kind === "existing_pending") {
    throw new HttpError(409, "请求仍在处理中，请稍后使用同一请求重试", {
      code: "REQUEST_PENDING",
    });
  }
  if (admission.kind === "existing_failed") {
    throw new HttpError(409, "上次调用已失败，请重新发起请求", {
      code: "REQUEST_FAILED",
    });
  }
  if (admission.kind === "rate_limited") {
    const retryHint = formatRetryAfter(admission.retryAfterMs);
    throw new HttpError(429, `请求过于频繁，请 ${retryHint} 后重试`);
  }
  if (admission.kind === "insufficient_credits") {
    throw new HttpError(402, "User has no subscription and is out of credits");
  }
  if (admission.kind === "user_not_found") {
    throw new HttpError(401, "Authenticated user no longer exists");
  }

  // 熔断检查放在幂等准入之后：已完成的请求在 outage 期间仍可重放。
  // 此处被拒的新预留会通过 failAiCall 原子退款。
  const circuitState = checkCircuit();
  if (!circuitState.closed) {
    await failAiCall({
      callLogId: admission.callLogId,
      userId: context.user.id,
      durationMs: 0,
      errorMessage: "AI provider circuit breaker is open",
    });
    const retryHint = formatRetryAfter(circuitState.retryAfterMs);
    throw new HttpError(503, `AI 服务暂时不可用，请 ${retryHint} 后重试`, {
      code: "REQUEST_FAILED",
    });
  }

  // 调用 OpenAI 并计时，用于成本估算与耗时监控
  const startTime = Date.now();
  let gptCallResult: { schedule: GeneratedSchedule; usage: GptUsage } | null;
  try {
    gptCallResult = await generateScheduleWithGpt(promptTasks, hours);
  } catch (error) {
    const durationMs = Date.now() - startTime;
    const errorMessage = error instanceof Error ? error.message : String(error);
    await failAiCall({
      callLogId: admission.callLogId,
      userId: context.user.id,
      durationMs,
      errorMessage,
    });
    if (isProviderAvailabilityFailure(error)) {
      recordFailure();
    } else {
      recordSuccess();
    }
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
      { code: "REQUEST_FAILED" },
    );
  }

  if (gptCallResult === null) {
    const durationMs = Date.now() - startTime;
    await failAiCall({
      callLogId: admission.callLogId,
      userId: context.user.id,
      durationMs,
      errorMessage: "OpenAI returned no valid schedule",
    });
    recordSuccess();
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
      { code: "REQUEST_FAILED" },
    );
  }

  // 成功：存储结果并记录成功日志（含 token 用量与估算成本）
  const durationMs = Date.now() - startTime;
  const { schedule, usage } = gptCallResult;
  // 即使并发超时 worker 已关闭本地账本行，provider 可用性也已恢复
  recordSuccess();
  const costUsd = estimateCostUsd({
    model: aiProvider.model,
    // 有缓存分档时用 cacheHit/cacheMiss，无缓存时 promptTokens 全算 cacheMiss
    cacheHitTokens: usage.cacheHitTokens,
    cacheMissTokens: usage.cacheMissTokens ?? usage.promptTokens,
    completionTokens: usage.completionTokens,
  });

  const completed = await completeAiCall({
    callLogId: admission.callLogId,
    userId: context.user.id,
    resultContent: JSON.stringify(schedule),
    tokensUsed: usage.totalTokens,
    cacheHitTokens: usage.cacheHitTokens,
    cacheMissTokens: usage.cacheMissTokens,
    costUsd: costUsd ?? undefined,
    durationMs,
  });
  if (!completed) {
    throw new HttpError(409, "请求在 AI 返回前已超时并退回额度，请重新发起", {
      code: "REQUEST_FAILED",
    });
  }

  // 成本告警：检查用户当日累计成本是否超阈值
  // 尽力而为，失败不阻塞返回
  await checkCostAlert(context.user.id);

  return schedule;
};

const createTaskInputSchema = z.object({
  description: z.string().trim().min(1).max(MAX_TASK_DESCRIPTION_CHARS),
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
  time: z.string().max(MAX_TASK_TIME_CHARS).optional(),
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
  tasks: PlannerPromptTask[],
  hours: number,
): Promise<{ schedule: GeneratedSchedule; usage: GptUsage } | null> {
  const request: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
    thinking?: { type: "disabled" };
  } = {
    model: aiProvider.model,
    messages: [
      {
        role: "system",
        content:
          "you are an expert daily planner. you will be given a list of main tasks and an estimated time to complete each task. You will also receive the total amount of hours to be worked that day. Your job is to return a detailed plan of how to achieve those tasks by breaking each task down into at least 3 subtasks each. MAKE SURE TO ALWAYS CREATE AT LEAST 3 SUBTASKS FOR EACH MAIN TASK PROVIDED BY THE USER! YOU WILL BE REWARDED IF YOU DO.",
      },
      {
        role: "user",
        content: `I will work ${hours} hours today. Here are the tasks I have to complete: ${JSON.stringify(
          tasks,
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
    max_tokens: MAX_AI_OUTPUT_TOKENS,
  };
  if (aiProvider.model.startsWith("deepseek-")) {
    // DeepSeek thinking mode 与 tool_choice 互斥，function calling 场景必须关闭
    request.thinking = { type: "disabled" };
  }
  const completion = await openAi.chat.completions.create(request);

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  if (gptResponse === undefined) {
    return null;
  }

  const schedule = generatedScheduleSchema.parse(JSON.parse(gptResponse));
  // DeepSeek 扩展字段不在 OpenAI SDK 类型中，用类型断言安全访问
  const rawUsage = completion.usage as
    | Record<string, number | undefined>
    | undefined;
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
