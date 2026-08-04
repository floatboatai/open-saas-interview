import { calculateActualCostMicroUsd } from "./cost";
import { AiProviderError } from "./provider-error";
import type { GenerateScheduleRequest } from "./request";

type ProviderResult<T> = {
  value: T;
  usage: { inputTokens: number; outputTokens: number };
  providerRequestId?: string;
  latencyMs: number;
};

type ScheduleProvider<T> = {
  generateSchedule(
    request: GenerateScheduleRequest,
    idempotencyKey: string,
  ): Promise<ProviderResult<T>>;
};

export class AiSettlementError extends Error {
  constructor(public readonly phase: "success" | "failure") {
    super("AI result settlement is temporarily unavailable");
    this.name = "AiSettlementError";
  }
}

type SettleSuccess = (input: {
  aiCallId: string;
  responseContent: string;
  providerRequestId?: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  actualMicroUsd: bigint;
}) => Promise<void>;

type SettleFailure = (input: {
  aiCallId: string;
  kind: AiProviderError["kind"];
  errorCode: string;
  errorMessage: string;
  providerRequestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  actualMicroUsd?: bigint;
}) => Promise<void>;

export async function executeClaimedSchedule<T>({
  provider,
  request,
  aiCallId,
  providerAttemptId,
  settleSuccess,
  settleFailure,
}: {
  provider: ScheduleProvider<T>;
  request: GenerateScheduleRequest;
  aiCallId: string;
  providerAttemptId: string;
  settleSuccess: SettleSuccess;
  settleFailure: SettleFailure;
}): Promise<T> {
  let result: ProviderResult<T>;
  try {
    result = await provider.generateSchedule(request, providerAttemptId);
  } catch (error) {
    const providerError =
      error instanceof AiProviderError
        ? error
        : new AiProviderError(
            error instanceof Error ? error.message : "Unknown provider error",
            "ambiguous",
            "AI_PROVIDER_UNKNOWN",
          );
    try {
      await settleFailure({
        aiCallId,
        kind: providerError.kind,
        errorCode:
          providerError.kind === "ambiguous"
            ? "AI_OUTCOME_UNKNOWN"
            : providerError.code,
        errorMessage: providerError.message,
        providerRequestId: providerError.providerRequestId,
        inputTokens: providerError.usage?.inputTokens,
        outputTokens: providerError.usage?.outputTokens,
        latencyMs: providerError.latencyMs,
        actualMicroUsd: providerError.usage
          ? calculateActualCostMicroUsd(providerError.usage)
          : undefined,
      });
    } catch {
      throw new AiSettlementError("failure");
    }
    throw providerError;
  }

  try {
    await settleSuccess({
      aiCallId,
      responseContent: JSON.stringify(result.value),
      providerRequestId: result.providerRequestId,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      latencyMs: result.latencyMs,
      actualMicroUsd: calculateActualCostMicroUsd(result.usage),
    });
  } catch {
    throw new AiSettlementError("success");
  }
  return result.value;
}
