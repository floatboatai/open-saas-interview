import type { GptResponse, Task } from "wasp/entities";
import { HttpError } from "wasp/server";
import type {
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GetAllTasksByUser,
  GetGptResponses,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { AI_INPUT_TOKEN_LIMIT } from "../ai-spend-guard/constants";
import { quoteGenerateGptResponse } from "../ai-spend-guard/cost";
import {
  admitAiCall,
  claimAiCall,
  defaultAdmissionInput,
  settleAiCallFailure,
  settleAiCallSuccess,
} from "../ai-spend-guard/guard";
import {
  AiSettlementError,
  executeClaimedSchedule,
} from "../ai-spend-guard/orchestrate";
import { AiProviderError, OpenAiProvider } from "../ai-spend-guard/provider";
import {
  hashScheduleRequest,
  snapshotScheduleRequest,
} from "../ai-spend-guard/request";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

const openAiProvider = new OpenAiProvider();

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number().finite().positive().max(24),
  requestId: z.string().uuid(),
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
      { code: "AI_AUTH_REQUIRED" },
    );
  }

  const { hours, requestId } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );
  const tasks = await context.entities.Task.findMany({
    where: { user: { id: context.user.id } },
  });
  const request = snapshotScheduleRequest(tasks, hours);
  // UTF-8 bytes are a deliberately conservative token upper bound. Reserve room
  // for the system message and tool schema without storing task text in AiCall.
  if (
    Buffer.byteLength(JSON.stringify(request), "utf8") + 2_048 >
    AI_INPUT_TOKEN_LIMIT
  ) {
    throw new HttpError(413, "Task input is too large for AI generation", {
      code: "AI_INPUT_TOO_LARGE",
      inputTokenLimit: AI_INPUT_TOKEN_LIMIT,
    });
  }

  const quote = quoteGenerateGptResponse();
  const admission = await admitAiCall(
    defaultAdmissionInput({
      userId: context.user.id,
      idempotencyKey: requestId,
      requestHash: hashScheduleRequest(request),
      pricingVersion: quote.pricingVersion,
      reservedMicroUsd: quote.reservedMicroUsd,
    }),
  );
  if (admission.kind === "replay") {
    return generatedScheduleSchema.parse(JSON.parse(admission.responseContent));
  }

  const claim = await claimAiCall(admission.aiCallId);
  try {
    // The provider call is outside every database transaction and is never retried.
    return await executeClaimedSchedule({
      provider: openAiProvider,
      request,
      aiCallId: admission.aiCallId,
      providerAttemptId: claim.providerAttemptId,
      settleSuccess: settleAiCallSuccess,
      settleFailure: settleAiCallFailure,
    });
  } catch (error) {
    if (error instanceof AiSettlementError) {
      // If provider success could not be settled, keep PROVIDER_STARTED so stale
      // recovery conservatively charges the reservation.
      throw new HttpError(
        503,
        "AI result settlement is temporarily unavailable",
        { code: "AI_SETTLEMENT_UNAVAILABLE" },
      );
    }
    const providerError =
      error instanceof AiProviderError
        ? error
        : new AiProviderError(
            error instanceof Error ? error.message : "Unknown provider error",
            "ambiguous",
            "AI_PROVIDER_UNKNOWN",
          );
    throw new HttpError(
      providerError.kind === "ambiguous" ? 503 : 502,
      providerError.kind === "ambiguous"
        ? "The AI provider outcome is unknown"
        : "AI provider request failed",
      {
        code:
          providerError.kind === "ambiguous"
            ? "AI_OUTCOME_UNKNOWN"
            : providerError.code,
        failureKind: providerError.kind,
      },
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

  return context.entities.Task.create({
    data: {
      description,
      user: { connect: { id: context.user.id } },
    },
  });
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

  return context.entities.Task.update({
    where: { id, user: { id: context.user.id } },
    data: { isDone, time },
  });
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

  return context.entities.Task.delete({
    where: { id, user: { id: context.user.id } },
  });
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
    where: { user: { id: context.user.id } },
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
    where: { user: { id: context.user.id } },
    orderBy: { createdAt: "desc" },
  });
};
//#endregion
