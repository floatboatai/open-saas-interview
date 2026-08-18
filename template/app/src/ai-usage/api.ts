import type { Task } from "wasp/entities";
import type {
  AdminSetAiQuota,
  GetAiCallLogs,
  GetAiQuota,
  GenerateProtectedSchedule,
} from "wasp/server/api";
import { env, HttpError, prisma } from "wasp/server";
import * as z from "zod";
import { callLogWhere, requireAdmin, requireUser } from "./access";
import { generateScheduleWithGpt } from "./generateSchedule";
import { AiUsageRedisError } from "./errors";
import {
  checkRateLimit,
  claimIdempotency,
  completeIdempotency,
  consumeQuota,
  getRemainingQuota,
  releaseIdempotency,
  restoreQuota,
  setRemainingQuota,
} from "./redis";

const generateInputSchema = z.object({
  hours: z.coerce.number().min(1).max(24),
  requestId: z.string().uuid(),
});

const quotaInputSchema = z.object({ remaining: z.number().int().min(0) });
const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function requireUserOrThrow(user: { id: string; isAdmin: boolean } | undefined) {
  const result = requireUser(user);
  if (!result.ok) throw new HttpError(result.status, result.message);
  return result.user;
}

function requireAdminOrThrow(user: { id: string; isAdmin: boolean } | undefined) {
  const result = requireAdmin(user);
  if (!result.ok) throw new HttpError(result.status, result.message);
  return result.user;
}

function clientIp(request: {
  ip?: string;
  socket?: { remoteAddress?: string };
}) {
  return request.ip ?? request.socket?.remoteAddress ?? null;
}

function sendError(
  response: {
    status: (status: number) => { json: (body: unknown) => unknown };
    set: (name: string, value: string) => unknown;
  },
  error: unknown,
) {
  if (error instanceof HttpError) {
    response.status(error.statusCode).json({ message: error.message });
    return;
  }
  if (error instanceof z.ZodError) {
    response.status(400).json({ message: "请求参数无效。" });
    return;
  }
  if (error instanceof AiUsageRedisError) {
    response
      .status(503)
      .json({ message: "AI 服务保护组件暂不可用，请稍后重试。" });
    return;
  }
  console.error("AI usage API failed", error);
  response.status(500).json({ message: "AI 服务暂时不可用，请稍后重试。" });
}

export const generateProtectedSchedule: GenerateProtectedSchedule<
  never,
  unknown,
  z.infer<typeof generateInputSchema>
> = async (req, res, context) => {
  try {
    const user = requireUserOrThrow(context.user);
    const { hours, requestId } = generateInputSchema.parse(req.body);
    const idempotency = await claimIdempotency(user.id, requestId);
    if (idempotency.state === "completed") {
      res.json(JSON.parse(idempotency.result));
      return;
    }
    if (idempotency.state === "processing") {
      throw new HttpError(
        409,
        "该请求正在处理中，请稍后使用相同 requestId 重试。",
      );
    }

    // 先占用幂等键，再限流和扣额度，重复 requestId 不会进入 OpenAI 调用。
    let quotaConsumed = false;
    try {
      const rate = await checkRateLimit(user.id);
      if (!rate.allowed) {
        res.set("Retry-After", String(rate.retryAfterSeconds));
        throw new HttpError(429, "请求过于频繁，请在一分钟后重试。");
      }

      const remainingQuota = await consumeQuota(user.id);
      if (remainingQuota < 0)
        throw new HttpError(429, "今日免费 AI 调用额度已用完，请明天再试。");
      quotaConsumed = true;

      const tasks: Task[] = await context.entities.Task.findMany({
        where: { userId: user.id },
      });
      const schedule = await generateScheduleWithGpt(tasks, hours);
      if (!schedule)
        throw new HttpError(502, "OpenAI 未返回有效结果，请稍后重试。");

      const serializedSchedule = JSON.stringify(schedule);
      await prisma.$transaction([
        context.entities.GptResponse.create({
          data: { userId: user.id, content: serializedSchedule },
        }),
        context.entities.AiCallLog.create({
          data: {
            userId: user.id,
            requestId,
            action: "generate_schedule",
            input: JSON.stringify({ hours, taskCount: tasks.length }),
            output: serializedSchedule,
            cost: env.AI_COST_PER_CALL,
            ip: clientIp(req),
            userAgent: req.get("user-agent") ?? null,
          },
        }),
      ]);
      await completeIdempotency(user.id, requestId, serializedSchedule);
      res.json(schedule);
    } catch (error) {
      if (quotaConsumed) {
        try {
          await restoreQuota(user.id);
        } catch (restoreError) {
          console.error(
            "Failed to restore AI quota after a failed request",
            restoreError,
          );
        }
      }
      await releaseIdempotency(user.id, requestId).catch((releaseError) =>
        console.error("Failed to release AI idempotency key", releaseError),
      );
      throw error;
    }
  } catch (error) {
    sendError(res, error);
  }
};

export const getAiQuota: GetAiQuota = async (_req, res, context) => {
  try {
    const user = requireUserOrThrow(context.user);
    res.json({
      remaining: await getRemainingQuota(user.id),
      dailyLimit: env.AI_DAILY_FREE_QUOTA,
    });
  } catch (error) {
    sendError(res, error);
  }
};

export const getAiCallLogs: GetAiCallLogs = async (req, res, context) => {
  try {
    const user = requireUserOrThrow(context.user);
    const { page, pageSize } = paginationSchema.parse(req.query);
    const where = callLogWhere(user);
    const [logs, total] = await prisma.$transaction([
      prisma.aiCallLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          user: { select: { email: true, username: true } },
        },
      }),
      prisma.aiCallLog.count({ where }),
    ]);
    res.json({ logs, total });
  } catch (error) {
    sendError(res, error);
  }
};

export const adminSetAiQuota: AdminSetAiQuota<
  { userId: string },
  unknown,
  z.infer<typeof quotaInputSchema>
> = async (req, res, context) => {
  try {
    requireAdminOrThrow(context.user);
    const { remaining } = quotaInputSchema.parse(req.body);
    const target = await context.entities.User.findUnique({
      where: { id: req.params.userId },
    });
    if (!target) throw new HttpError(404, "目标用户不存在。");
    await setRemainingQuota(target.id, remaining);
    res.json({ userId: target.id, remaining });
  } catch (error) {
    sendError(res, error);
  }
};
