import { aiCallAuditLogger, type AiCallAuditLogger } from "./aiCallAudit";
import {
  admitAiCall,
  claimAiCallProviderStart,
  finalizeAiCallFailure,
  finalizeAiCallSuccess,
  type AiCallDatabase,
} from "./aiCallControl";
import {
  hashAiRequest,
  parseGenerateScheduleInput,
  type AiRequestTask,
} from "./aiCallRules";
import {
  AI_SCHEDULE_MODEL,
  AiProviderError,
  type AiProviderErrorCode,
  type AiScheduleProviderResult,
} from "./aiProvider";
import { generatedScheduleSchema, type GeneratedSchedule } from "./schedule";

const OPERATION = "generateGptResponse";

export type AiScheduleProvider = {
  call(
    tasks: readonly AiRequestTask[],
    hours: number,
  ): Promise<AiScheduleProviderResult>;
};

export type ExecuteAiScheduleInput = {
  userId: string;
  hours: number;
  idempotencyKey: string;
  tasks: readonly AiRequestTask[];
};

export class AiScheduleServiceError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number,
    readonly terminal = true,
  ) {
    super(message);
    this.name = "AiScheduleServiceError";
  }
}

function parsePersistedSchedule(content: string): GeneratedSchedule {
  try {
    return generatedScheduleSchema.parse(JSON.parse(content));
  } catch {
    throw new AiScheduleServiceError(
      500,
      "AI_REPLAY_DATA_INVALID",
      "Stored AI response is invalid",
    );
  }
}

function providerHttpError(code: AiProviderErrorCode): AiScheduleServiceError {
  if (code === "PROVIDER_TIMEOUT") {
    return new AiScheduleServiceError(
      504,
      "AI_PROVIDER_TIMEOUT",
      "AI request timed out",
    );
  }
  if (
    code === "NO_TOOL_CALL" ||
    code === "INVALID_JSON" ||
    code === "INVALID_PROVIDER_OUTPUT"
  ) {
    return new AiScheduleServiceError(
      502,
      `AI_${code}`,
      "AI provider returned an invalid response",
    );
  }
  return new AiScheduleServiceError(
    503,
    "AI_PROVIDER_UNAVAILABLE",
    "AI provider is temporarily unavailable",
  );
}

export async function executeAiSchedule(
  database: AiCallDatabase,
  provider: AiScheduleProvider,
  input: ExecuteAiScheduleInput,
  { auditLogger = aiCallAuditLogger }: { auditLogger?: AiCallAuditLogger } = {},
): Promise<{ schedule: GeneratedSchedule; replayed: boolean }> {
  const { hours, idempotencyKey } = parseGenerateScheduleInput({
    hours: input.hours,
    idempotencyKey: input.idempotencyKey,
  });
  const requestHash = hashAiRequest({ hours, tasks: input.tasks });
  const admission = await admitAiCall(database, {
    userId: input.userId,
    operation: OPERATION,
    idempotencyKey,
    requestHash,
    model: AI_SCHEDULE_MODEL,
  });

  if (admission.kind === "REPLAY") {
    return {
      schedule: parsePersistedSchedule(admission.content),
      replayed: true,
    };
  }
  if (admission.kind === "IDEMPOTENCY_CONFLICT") {
    auditLogger.log({
      event: "AI_CALL_IDEMPOTENCY_CONFLICT",
      userId: input.userId,
      operation: OPERATION,
      callId: admission.callId,
      code: admission.code,
      retryAfterSeconds: admission.retryAfterSeconds,
    });
    throw new AiScheduleServiceError(
      409,
      admission.code,
      "This AI request key cannot start another call",
      admission.retryAfterSeconds,
      admission.code !== "AI_IDEMPOTENCY_IN_PROGRESS",
    );
  }
  if (admission.kind === "REJECTED") {
    auditLogger.log({
      event: admission.persisted
        ? "AI_CALL_REJECTED"
        : "AI_CALL_REJECTION_SUPPRESSED",
      userId: input.userId,
      operation: OPERATION,
      callId: admission.callId,
      reason: admission.reason,
      persisted: admission.persisted,
      retryAfterSeconds: admission.retryAfterSeconds,
    });
    if (admission.reason === "QUOTA") {
      throw new AiScheduleServiceError(
        402,
        "AI_QUOTA_EXHAUSTED",
        "User has no subscription and is out of credits",
      );
    }
    throw new AiScheduleServiceError(
      429,
      `AI_${admission.reason}`,
      "AI request limit reached",
      admission.retryAfterSeconds,
    );
  }

  const claim = await claimAiCallProviderStart(database, {
    callId: admission.callId,
    userId: input.userId,
  });
  if (!claim.claimed) {
    throw new AiScheduleServiceError(
      409,
      "AI_PROVIDER_START_CONFLICT",
      "AI request is no longer eligible to start",
    );
  }

  let providerResult: AiScheduleProviderResult;
  try {
    providerResult = await provider.call(input.tasks, hours);
  } catch (error) {
    const providerError =
      error instanceof AiProviderError
        ? error
        : new AiProviderError("PROVIDER_NETWORK");
    try {
      await finalizeAiCallFailure(database, {
        callId: admission.callId,
        userId: input.userId,
        errorCode: providerError.code,
        metadata: providerError.metadata,
      });
    } catch {
      throw new AiScheduleServiceError(
        503,
        "AI_FINALIZATION_UNCERTAIN",
        "AI request could not be finalized",
        undefined,
        false,
      );
    }
    auditLogger.log({
      event: "AI_CALL_PROVIDER_FAILED",
      userId: input.userId,
      operation: OPERATION,
      callId: admission.callId,
      code: providerError.code,
    });
    throw providerHttpError(providerError.code);
  }

  try {
    const finalized = await finalizeAiCallSuccess(database, {
      callId: admission.callId,
      userId: input.userId,
      content: providerResult.content,
      metadata: providerResult.metadata,
    });
    if (!finalized.finalized) {
      throw new AiScheduleServiceError(
        409,
        "AI_FINALIZATION_CONFLICT",
        "AI request was already finalized",
      );
    }
  } catch (error) {
    if (error instanceof AiScheduleServiceError) {
      throw error;
    }
    throw new AiScheduleServiceError(
      503,
      "AI_FINALIZATION_UNCERTAIN",
      "AI request could not be finalized",
      undefined,
      false,
    );
  }

  return { schedule: providerResult.schedule, replayed: false };
}
