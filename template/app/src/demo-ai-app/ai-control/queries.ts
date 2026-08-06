import { HttpError } from "wasp/server";
import type {
  GetAdminAiInvocations,
  GetAiInvocationStatus,
  GetMyAiInvocations,
} from "wasp/server/operations";
import * as z from "zod";
import type { GeneratedSchedule } from "../schedule";
import { generatedScheduleSchema } from "../schedule";
import {
  decodeInvocationCursor,
  encodeInvocationCursor,
  invocationStatusAccessWhere,
  normalizeAdminTimeRange,
  QueryAuthorizationError,
  requireAdminUser,
  requireAuthenticatedUser,
} from "./queryContracts";
import type { AiInvocationErrorCode } from "./service";

const statusSchema = z.enum([
  "RUNNING",
  "SUCCEEDED",
  "FAILED",
  "OUTCOME_UNKNOWN",
]);

export const getAiInvocationStatusInputSchema = z
  .object({ invocationId: z.string().uuid() })
  .strict();

export const getMyAiInvocationsInputSchema = z
  .object({
    cursor: z.string().max(512).optional(),
    pageSize: z.number().int().min(1).max(100).default(20),
  })
  .strict();

export const getAdminAiInvocationsInputSchema = z
  .object({
    userId: z.string().uuid().optional(),
    status: statusSchema.optional(),
    operation: z.literal("generateGptResponse").optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    cursor: z.string().max(512).optional(),
    pageSize: z.number().int().min(1).max(100).default(50),
  })
  .strict();

type InvocationStatus = z.infer<typeof statusSchema>;

export type AiInvocationStatusDto = {
  invocationId: string;
  idempotencyKey: string;
  operation: "generateGptResponse";
  status: InvocationStatus;
  errorCode: AiInvocationErrorCode | null;
  responseId: string | null;
  result: GeneratedSchedule | null;
  providerDispatchStartedAt: string;
  completedAt: string | null;
  retryAfterMs: number | null;
};

export type AiInvocationSummaryDto = {
  invocationId: string;
  idempotencyKey: string;
  operation: "generateGptResponse";
  status: InvocationStatus;
  errorCode: AiInvocationErrorCode | null;
  responseId: string | null;
  hours: number;
  startedAt: string;
  completedAt: string | null;
};

export type AdminAiInvocationSummaryDto = AiInvocationSummaryDto & {
  userId: string;
  provider: string;
  model: string;
  providerRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  creditAmount: number;
  creditStatus: "NOT_REQUIRED" | "RESERVED" | "CONSUMED" | "REFUNDED";
  taskCount: number;
  taskFieldCharacters: number;
  canonicalRequestUtf8Bytes: number;
  providerDispatchStartedAt: string;
  requestHashKeyId: string;
  configFingerprint: string;
};

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
};

export const getAiInvocationStatus: GetAiInvocationStatus<
  z.input<typeof getAiInvocationStatusInputSchema>,
  AiInvocationStatusDto
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const input = parseInput(getAiInvocationStatusInputSchema, rawArgs);
  const invocation = await context.entities.AiInvocation.findFirst({
    where: invocationStatusAccessWhere(user, input.invocationId),
    include: { response: true },
  });
  if (!invocation) {
    throw new HttpError(404, "AI_INVOCATION_NOT_FOUND", {
      code: "AI_INVOCATION_NOT_FOUND",
    });
  }
  const result = parseStoredResult(
    invocation.status,
    invocation.response?.content,
  );
  return {
    invocationId: invocation.id,
    idempotencyKey: invocation.idempotencyKey,
    operation: "generateGptResponse",
    status: invocation.status,
    errorCode: invocation.errorCode as AiInvocationErrorCode | null,
    responseId: invocation.responseId,
    result,
    providerDispatchStartedAt:
      invocation.providerDispatchStartedAt.toISOString(),
    completedAt: invocation.completedAt?.toISOString() ?? null,
    retryAfterMs: invocation.status === "RUNNING" ? 3_000 : null,
  };
};

export const getMyAiInvocations: GetMyAiInvocations<
  z.input<typeof getMyAiInvocationsInputSchema>,
  CursorPage<AiInvocationSummaryDto>
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const input = parseInput(getMyAiInvocationsInputSchema, rawArgs);
  const filters = { ownerId: user.id };
  const cursor = input.cursor ? parseCursor(input.cursor, filters) : null;
  const rows = await context.entities.AiInvocation.findMany({
    where: {
      userId: user.id,
      ...(cursor ? { OR: cursorWhere(cursor) } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: input.pageSize + 1,
  });
  return pageFromRows(rows, input.pageSize, filters, toSummaryDto);
};

export const getAdminAiInvocations: GetAdminAiInvocations<
  z.input<typeof getAdminAiInvocationsInputSchema>,
  CursorPage<AdminAiInvocationSummaryDto>
> = async (rawArgs, context) => {
  requireAdmin(context.user);
  const input = parseInput(getAdminAiInvocationsInputSchema, rawArgs);
  let range: { from: Date; to: Date };
  try {
    range = normalizeAdminTimeRange(input);
  } catch {
    throw invalidInput();
  }
  const filters = {
    userId: input.userId ?? null,
    status: input.status ?? null,
    operation: input.operation ?? null,
    from: range.from.toISOString(),
    to: range.to.toISOString(),
  };
  const cursor = input.cursor ? parseCursor(input.cursor, filters) : null;
  const rows = await context.entities.AiInvocation.findMany({
    where: {
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.operation ? { operation: input.operation } : {}),
      createdAt: { gte: range.from, lt: range.to },
      ...(cursor ? { OR: cursorWhere(cursor) } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: input.pageSize + 1,
  });
  return pageFromRows(rows, input.pageSize, filters, toAdminSummaryDto);
};

function requireUser<T extends { id: string; isAdmin: boolean }>(
  user: T | null | undefined,
): T {
  return mapAuthorizationError(() => requireAuthenticatedUser(user));
}

function requireAdmin<T extends { id: string; isAdmin: boolean }>(
  user: T | null | undefined,
): T {
  return mapAuthorizationError(() => requireAdminUser(user));
}

function mapAuthorizationError<T>(authorize: () => T): T {
  try {
    return authorize();
  } catch (error) {
    if (error instanceof QueryAuthorizationError) {
      throw new HttpError(error.statusCode, error.code, { code: error.code });
    }
    throw error;
  }
}

function parseInput<T extends z.ZodType>(
  schema: T,
  value: unknown,
): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalidInput();
  return parsed.data;
}

function invalidInput(): HttpError {
  return new HttpError(400, "INVALID_INPUT", { code: "INVALID_INPUT" });
}

function parseCursor(encoded: string, filters: unknown) {
  try {
    return decodeInvocationCursor(encoded, filters);
  } catch {
    throw invalidInput();
  }
}

function cursorWhere(cursor: { createdAt: Date; id: string }) {
  return [
    { createdAt: { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: { lt: cursor.id } },
  ];
}

function pageFromRows<T extends { id: string; createdAt: Date }, Dto>(
  rows: T[],
  pageSize: number,
  filters: unknown,
  map: (row: T) => Dto,
): CursorPage<Dto> {
  const hasMore = rows.length > pageSize;
  const pageRows = rows.slice(0, pageSize);
  const last = pageRows.at(-1);
  return {
    items: pageRows.map(map),
    hasMore,
    nextCursor:
      hasMore && last
        ? encodeInvocationCursor(
            { createdAt: last.createdAt, id: last.id },
            filters,
          )
        : null,
  };
}

function toSummaryDto(invocation: {
  id: string;
  idempotencyKey: string;
  operation: string;
  status: InvocationStatus;
  errorCode: string | null;
  responseId: string | null;
  hours: number;
  startedAt: Date;
  completedAt: Date | null;
}): AiInvocationSummaryDto {
  return {
    invocationId: invocation.id,
    idempotencyKey: invocation.idempotencyKey,
    operation: "generateGptResponse",
    status: invocation.status,
    errorCode: invocation.errorCode as AiInvocationErrorCode | null,
    responseId: invocation.responseId,
    hours: invocation.hours,
    startedAt: invocation.startedAt.toISOString(),
    completedAt: invocation.completedAt?.toISOString() ?? null,
  };
}

function toAdminSummaryDto(
  invocation: Parameters<typeof toSummaryDto>[0] & {
    userId: string;
    provider: string;
    model: string;
    providerRequestId: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    creditAmount: number;
    creditStatus: AdminAiInvocationSummaryDto["creditStatus"];
    taskCount: number;
    taskFieldCharacters: number;
    canonicalRequestUtf8Bytes: number;
    providerDispatchStartedAt: Date;
    requestHashKeyId: string;
    configFingerprint: string;
  },
): AdminAiInvocationSummaryDto {
  return {
    ...toSummaryDto(invocation),
    userId: invocation.userId,
    provider: invocation.provider,
    model: invocation.model,
    providerRequestId: invocation.providerRequestId,
    inputTokens: invocation.inputTokens,
    outputTokens: invocation.outputTokens,
    totalTokens: invocation.totalTokens,
    creditAmount: invocation.creditAmount,
    creditStatus: invocation.creditStatus,
    taskCount: invocation.taskCount,
    taskFieldCharacters: invocation.taskFieldCharacters,
    canonicalRequestUtf8Bytes: invocation.canonicalRequestUtf8Bytes,
    providerDispatchStartedAt:
      invocation.providerDispatchStartedAt.toISOString(),
    requestHashKeyId: invocation.requestHashKeyId,
    configFingerprint: invocation.configFingerprint,
  };
}

function parseStoredResult(
  status: InvocationStatus,
  content: string | undefined,
): GeneratedSchedule | null {
  if (status !== "SUCCEEDED") return null;
  try {
    const parsed = generatedScheduleSchema.safeParse(JSON.parse(content ?? ""));
    if (parsed.success) return parsed.data;
  } catch {
    // Mapped to the stable stored-response contract below.
  }
  console.error("Succeeded AI invocation has an invalid stored response");
  throw new HttpError(500, "AI_STORED_RESPONSE_INVALID", {
    code: "AI_STORED_RESPONSE_INVALID",
  });
}
