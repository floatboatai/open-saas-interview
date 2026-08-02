import { randomUUID } from "node:crypto";
import {
  generatedScheduleSchema,
  validateScheduleAgainstRequest,
  type GeneratedSchedule,
} from "../../schedule";
import { AiUsageError } from "../domain/aiCall";
import {
  AI_DAILY_BUDGET_MICROS,
  AI_OPERATION_GENERATE_SCHEDULE,
  AI_SETTLEMENT_RETRIES,
  calculateCostMicros,
  hashScheduleRequest,
  validateScheduleRequest,
  type ScheduleRequestTask,
} from "../domain/aiUsagePolicy";
import {
  ScheduleProviderError,
  type AiCallSettlement,
  type AiTelemetry,
  type AiTelemetryEvent,
  type AiUsageStore,
  type PreparedScheduleCall,
  type ScheduleProvider,
  type ScheduleProviderMetadata,
  type ScheduleProviderQuote,
} from "./ports";

type GenerateScheduleInput = {
  userId: string;
  requestId: string;
  hours: number;
  tasks: ScheduleRequestTask[];
};

type GenerateScheduleDependencies = {
  store: AiUsageStore;
  provider: ScheduleProvider;
  telemetry: AiTelemetry;
  generateId?: () => string;
  sleep?: (milliseconds: number) => Promise<void>;
};

export async function generateSchedule(
  input: GenerateScheduleInput,
  dependencies: GenerateScheduleDependencies,
): Promise<GeneratedSchedule> {
  validateScheduleRequest(input.hours, input.tasks);

  const operation = AI_OPERATION_GENERATE_SCHEDULE;
  const requestHash = hashScheduleRequest(input.hours, input.tasks);
  const preparedCall = dependencies.provider.prepare({
    hours: input.hours,
    tasks: input.tasks,
  });

  let admission;
  try {
    admission = await dependencies.store.admit({
      userId: input.userId,
      requestId: input.requestId,
      requestHash,
      operation,
      quote: preparedCall.quote,
      dailyBudgetMicros: AI_DAILY_BUDGET_MICROS,
    });
  } catch (error) {
    if (error instanceof AiUsageError) {
      await recordSafely(dependencies.telemetry, {
        name: "ai.call.rejected",
        level: "warn",
        userId: input.userId,
        requestId: input.requestId,
        operation,
        errorCode: error.code,
        model: preparedCall.quote.model,
        reservedCostMicros: preparedCall.quote.reservedCostMicros,
        retryAfterSeconds: error.retryAfterSeconds,
      });
    }
    throw error;
  }

  if (admission.kind === "replay") {
    await recordSafely(dependencies.telemetry, {
      name: "ai.call.replayed",
      level: "info",
      userId: input.userId,
      requestId: input.requestId,
      callId: admission.callId,
      operation,
      model: preparedCall.quote.model,
    });
    return admission.schedule;
  }

  await recordSafely(dependencies.telemetry, {
    name: "ai.call.admitted",
    level: "info",
    userId: input.userId,
    requestId: input.requestId,
    callId: admission.callId,
    operation,
    model: preparedCall.quote.model,
    reservedCostMicros: preparedCall.quote.reservedCostMicros,
  });

  const attemptId = (dependencies.generateId ?? randomUUID)();
  let providerStartClaimed: boolean;
  try {
    providerStartClaimed = await retryOperation(
      () =>
        dependencies.store.claimProviderStart({
          callId: admission.callId,
          userId: input.userId,
          attemptId,
        }),
      2,
      dependencies.sleep,
    );
  } catch {
    await recordSettlementUncertain(dependencies.telemetry, {
      input,
      callId: admission.callId,
      operation,
      quote: preparedCall.quote,
    });
    throw settlementUncertainError();
  }

  if (!providerStartClaimed) {
    throw new AiUsageError(
      409,
      "REQUEST_IN_PROGRESS",
      "The AI provider request is already owned by another attempt",
    );
  }

  await recordSafely(dependencies.telemetry, {
    name: "ai.provider.started",
    level: "info",
    userId: input.userId,
    requestId: input.requestId,
    callId: admission.callId,
    operation,
    model: preparedCall.quote.model,
  });

  const providerOutcome = await executeAndValidateProviderCall(
    preparedCall,
    input,
  ).catch(async (error: unknown) => {
    const providerError = normalizeProviderError(error);
    const settlement = settlementForProviderError(
      providerError,
      preparedCall.quote,
    );
    await settleWithRetry(
      dependencies,
      {
        callId: admission.callId,
        userId: input.userId,
        attemptId,
        settlement,
      },
      input,
      operation,
      preparedCall.quote,
    );

    const isUnknown = settlement.kind === "UNKNOWN";
    await recordSafely(dependencies.telemetry, {
      name: isUnknown ? "ai.call.outcome_unknown" : "ai.call.failed",
      level: isUnknown ? "error" : "warn",
      userId: input.userId,
      requestId: input.requestId,
      callId: admission.callId,
      operation,
      errorCode: providerError.code,
      model: preparedCall.quote.model,
      ...telemetryMetadata(providerError.metadata),
      reservedCostMicros: preparedCall.quote.reservedCostMicros,
      actualCostMicros:
        settlement.kind === "BILLED_FAILURE"
          ? settlement.actualCostMicros
          : settlement.kind === "UNKNOWN"
            ? preparedCall.quote.reservedCostMicros
            : 0,
      costOverrunMicros:
        settlement.kind === "BILLED_FAILURE"
          ? Math.max(
              0,
              settlement.actualCostMicros -
                preparedCall.quote.reservedCostMicros,
            )
          : 0,
      costEstimated:
        settlement.kind === "BILLED_FAILURE"
          ? settlement.costEstimated
          : settlement.kind === "UNKNOWN",
      retryAfterSeconds: providerError.retryAfterSeconds,
    });
    if (isUnknown) {
      throw new AiUsageError(
        409,
        "OUTCOME_UNKNOWN",
        "The provider may have processed this request; start a new request only after reviewing the recorded usage",
      );
    }
    throw toUsageError(providerError);
  });

  // Provider failures are handled above. Keeping success settlement outside that
  // catch prevents a database outage from being misclassified as provider usage.
  const cost = actualCostFor(preparedCall.quote, providerOutcome.metadata);
  await settleWithRetry(
    dependencies,
    {
      callId: admission.callId,
      userId: input.userId,
      attemptId,
      settlement: {
        kind: "SUCCESS",
        schedule: providerOutcome.schedule,
        metadata: providerOutcome.metadata,
        ...cost,
      },
    },
    input,
    operation,
    preparedCall.quote,
  );

  const costOverrunMicros = Math.max(
    0,
    cost.actualCostMicros - preparedCall.quote.reservedCostMicros,
  );
  await recordSafely(dependencies.telemetry, {
    // An overrun means the reservation under-estimated the actual usage, which
    // is a cost-control anomaly worth surfacing above the default info level.
    name: "ai.call.succeeded",
    level: costOverrunMicros > 0 ? "warn" : "info",
    userId: input.userId,
    requestId: input.requestId,
    callId: admission.callId,
    operation,
    ...telemetryMetadata(providerOutcome.metadata),
    reservedCostMicros: preparedCall.quote.reservedCostMicros,
    actualCostMicros: cost.actualCostMicros,
    costOverrunMicros,
    costEstimated: cost.costEstimated,
  });
  return providerOutcome.schedule;
}

async function executeAndValidateProviderCall(
  preparedCall: PreparedScheduleCall,
  input: Pick<GenerateScheduleInput, "hours" | "tasks">,
): Promise<{
  schedule: GeneratedSchedule;
  metadata: ScheduleProviderMetadata;
}> {
  const startedAt = performance.now();
  const providerResult = await preparedCall.execute();
  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  const metadata = { ...providerResult.metadata, latencyMs };
  const parsedSchedule = generatedScheduleSchema.safeParse(
    providerResult.schedule,
  );
  if (
    !parsedSchedule.success ||
    !validateScheduleAgainstRequest(
      parsedSchedule.data,
      input.tasks,
      input.hours,
    )
  ) {
    throw new ScheduleProviderError(
      "INVALID_PROVIDER_RESPONSE",
      "CHARGE_REPORTED_USAGE",
      "The AI provider returned a schedule that violates domain rules",
      metadata,
    );
  }

  return { schedule: parsedSchedule.data, metadata };
}

function settlementForProviderError(
  error: ScheduleProviderError,
  quote: ScheduleProviderQuote,
): AiCallSettlement {
  if (error.disposition === "SAFE_TO_REFUND") {
    return {
      kind: "SAFE_FAILURE",
      errorCode: error.code,
      metadata: error.metadata,
    };
  }
  if (error.disposition === "OUTCOME_UNKNOWN") {
    return {
      kind: "UNKNOWN",
      errorCode: error.code,
      metadata: error.metadata,
    };
  }
  return {
    kind: "BILLED_FAILURE",
    errorCode: error.code,
    metadata: error.metadata,
    ...actualCostFor(quote, error.metadata),
  };
}

function actualCostFor(
  quote: ScheduleProviderQuote,
  metadata?: ScheduleProviderMetadata,
): { actualCostMicros: number; costEstimated: boolean } {
  if (
    metadata?.promptTokens !== undefined &&
    metadata.completionTokens !== undefined
  ) {
    const cachedPromptTokens = metadata.cachedPromptTokens ?? 0;
    try {
      return {
        actualCostMicros: calculateCostMicros(
          quote.pricing,
          metadata.promptTokens,
          metadata.completionTokens,
          cachedPromptTokens,
        ),
        costEstimated: metadata.cachedPromptTokens === undefined,
      };
    } catch (error) {
      if (!(error instanceof AiUsageError)) throw error;
    }
  }
  return {
    actualCostMicros: quote.reservedCostMicros,
    costEstimated: true,
  };
}

async function settleWithRetry(
  dependencies: GenerateScheduleDependencies,
  input: Parameters<AiUsageStore["settle"]>[0],
  request: GenerateScheduleInput,
  operation: string,
  quote: ScheduleProviderQuote,
): Promise<void> {
  try {
    await retryOperation(
      () => dependencies.store.settle(input),
      AI_SETTLEMENT_RETRIES,
      dependencies.sleep,
    );
  } catch {
    await recordSettlementUncertain(dependencies.telemetry, {
      input: request,
      callId: input.callId,
      operation,
      quote,
    });
    throw settlementUncertainError();
  }
}

async function retryOperation<T>(
  operation: () => Promise<T>,
  attempts: number,
  sleep: ((milliseconds: number) => Promise<void>) | undefined,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) {
        await (sleep ?? defaultSleep)((attempt + 1) * 10);
      }
    }
  }
  throw lastError;
}

function normalizeProviderError(error: unknown): ScheduleProviderError {
  return error instanceof ScheduleProviderError
    ? error
    : new ScheduleProviderError(
        "PROVIDER_FAILED",
        "OUTCOME_UNKNOWN",
        "The AI provider request failed with an unknown outcome",
      );
}

function toUsageError(error: ScheduleProviderError): AiUsageError {
  const statusCode =
    error.code === "PROVIDER_TIMEOUT"
      ? 504
      : error.code === "PROVIDER_RATE_LIMITED"
        ? 503
        : error.code === "INVALID_PROVIDER_RESPONSE"
          ? 502
          : 503;
  return new AiUsageError(
    statusCode,
    error.code,
    error.message,
    error.retryAfterSeconds,
  );
}

function settlementUncertainError(): AiUsageError {
  return new AiUsageError(
    503,
    "SETTLEMENT_UNCERTAIN",
    "The AI call result could not be settled safely; retry with the same request id",
  );
}

async function recordSettlementUncertain(
  telemetry: AiTelemetry,
  context: {
    input: GenerateScheduleInput;
    callId: string;
    operation: string;
    quote: ScheduleProviderQuote;
  },
): Promise<void> {
  await recordSafely(telemetry, {
    name: "ai.call.settlement_uncertain",
    level: "error",
    userId: context.input.userId,
    requestId: context.input.requestId,
    callId: context.callId,
    operation: context.operation,
    errorCode: "SETTLEMENT_UNCERTAIN",
    model: context.quote.model,
    reservedCostMicros: context.quote.reservedCostMicros,
  });
}

async function recordSafely(
  telemetry: AiTelemetry,
  event: AiTelemetryEvent,
): Promise<void> {
  try {
    await telemetry.record(event);
  } catch {
    // Telemetry must not change the business result.
  }
}

function telemetryMetadata(metadata?: ScheduleProviderMetadata) {
  return metadata
    ? {
        model: metadata.model,
        providerRequestId: metadata.providerRequestId,
        providerResponseId: metadata.providerResponseId,
        latencyMs: metadata.latencyMs,
        promptTokens: metadata.promptTokens,
        cachedPromptTokens: metadata.cachedPromptTokens,
        completionTokens: metadata.completionTokens,
        totalTokens: metadata.totalTokens,
      }
    : {};
}

async function defaultSleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}
