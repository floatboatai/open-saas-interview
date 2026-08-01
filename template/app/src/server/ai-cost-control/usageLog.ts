import { PrismaClient } from "@prisma/client";
import { AiUsageLog, GptResponse, User } from "wasp/entities";
import { estimateCostUsd } from "./modelPricing";

export type AiUsageLogWithResponse = AiUsageLog & {
  gptResponse: GptResponse | null;
};

export type StartAiUsageLogResult =
  | { outcome: "started"; log: AiUsageLog }
  | { outcome: "duplicate"; existingLog: AiUsageLogWithResponse };

export interface StartAiUsageLogArgs {
  userId: User["id"];
  operation: string;
  model: string;
  idempotencyKey: string | null;
  prismaAiUsageLogDelegate: PrismaClient["aiUsageLog"];
}

export interface CompleteAiUsageLogArgs {
  logId: AiUsageLog["id"];
  gptResponseId: GptResponse["id"];
  model: string;
  /**
   * Recorded on completion rather than on start, because a failed call is
   * refunded and must end up reported as having cost nothing.
   */
  creditsCharged: number;
  promptTokens: number | null;
  completionTokens: number | null;
  durationMs: number;
  prismaAiUsageLogDelegate: PrismaClient["aiUsageLog"];
}

export interface FailAiUsageLogArgs {
  logId: AiUsageLog["id"];
  errorMessage: string;
  durationMs: number;
  prismaAiUsageLogDelegate: PrismaClient["aiUsageLog"];
}

/**
 * Opens a log row for an operation that is about to run, and in doing so claims
 * its idempotency key.
 *
 * The claim is the INSERT itself: `idempotencyKey` is unique, so when two
 * concurrent requests carry the same key exactly one of them can create the
 * row. The loser gets `outcome: "duplicate"` and must replay the winner's
 * result rather than run the operation a second time.
 *
 * Requests without a key are always started; idempotency is opt-in.
 */
export async function startAiUsageLog({
  userId,
  operation,
  model,
  idempotencyKey,
  prismaAiUsageLogDelegate,
}: StartAiUsageLogArgs): Promise<StartAiUsageLogResult> {
  try {
    const log = await prismaAiUsageLogDelegate.create({
      data: {
        user: { connect: { id: userId } },
        operation,
        model,
        idempotencyKey,
      },
    });

    return { outcome: "started", log };
  } catch (error) {
    if (!isUniqueConstraintViolation(error) || idempotencyKey === null) {
      throw error;
    }

    const existingLog = await prismaAiUsageLogDelegate.findUniqueOrThrow({
      where: { idempotencyKey },
      include: { gptResponse: true },
    });

    return { outcome: "duplicate", existingLog };
  }
}

/**
 * Records a successful call: links the result so a replayed request can return
 * it, and stores the token counts OpenAI reported so spend can be attributed
 * per user and per model.
 */
export async function completeAiUsageLog({
  logId,
  gptResponseId,
  model,
  creditsCharged,
  promptTokens,
  completionTokens,
  durationMs,
  prismaAiUsageLogDelegate,
}: CompleteAiUsageLogArgs): Promise<void> {
  await prismaAiUsageLogDelegate.update({
    where: { id: logId },
    data: {
      status: "Succeeded",
      gptResponse: { connect: { id: gptResponseId } },
      creditsCharged,
      promptTokens,
      completionTokens,
      estimatedCostUsd: estimateCostUsd({
        model,
        promptTokens,
        completionTokens,
      }),
      durationMs,
    },
  });
}

/**
 * Records a failed call and releases the idempotency key.
 *
 * The row is kept, because a failed call may still have cost money upstream and
 * belongs in the audit trail. Clearing the key lets the client retry with the
 * same one, which is what a caller retrying a transient failure expects. A
 * unique index ignores NULLs in Postgres, so released keys never collide.
 */
export async function failAiUsageLog({
  logId,
  errorMessage,
  durationMs,
  prismaAiUsageLogDelegate,
}: FailAiUsageLogArgs): Promise<void> {
  await prismaAiUsageLogDelegate.update({
    where: { id: logId },
    data: {
      status: "Failed",
      idempotencyKey: null,
      errorMessage,
      durationMs,
    },
  });
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}
