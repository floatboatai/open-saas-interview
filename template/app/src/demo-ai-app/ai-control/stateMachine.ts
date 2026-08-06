import type { AiInvocationStatus } from "./idempotency";

export type AiCreditStatus =
  | "NOT_REQUIRED"
  | "RESERVED"
  | "CONSUMED"
  | "REFUNDED";

export type FinalizerFailureCode =
  | "PROVIDER_REJECTED"
  | "PROVIDER_OUTPUT_INVALID"
  | "LOCAL_DISPATCH_FAILED"
  | "PROVIDER_OUTCOME_UNKNOWN";

export type FinalizerOutcome =
  | { kind: "SUCCESS"; responseId: string }
  | { kind: "FAILURE"; errorCode: FinalizerFailureCode };

export class FinalizerInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinalizerInvariantError";
  }
}

export function planLockedFinalizer(
  invocation: {
    status: AiInvocationStatus;
    creditStatus: AiCreditStatus;
    creditAmount: number;
    responseId: string | null;
  },
  outcome: FinalizerOutcome,
): {
  status: Exclude<AiInvocationStatus, "RUNNING">;
  creditStatus: "NOT_REQUIRED" | "CONSUMED" | "REFUNDED";
  creditDelta: 0 | 1;
  responseId: string | null;
  errorCode: FinalizerFailureCode | null;
} {
  if (invocation.status !== "RUNNING") {
    throw new FinalizerInvariantError(
      "Finalizer acquired a row that is not RUNNING",
    );
  }
  if (invocation.responseId !== null) {
    throw new FinalizerInvariantError(
      "RUNNING invocation already has response",
    );
  }
  if (
    !(
      (invocation.creditStatus === "RESERVED" &&
        invocation.creditAmount === 1) ||
      (invocation.creditStatus === "NOT_REQUIRED" &&
        invocation.creditAmount === 0)
    )
  ) {
    throw new FinalizerInvariantError(
      "RUNNING invocation has invalid credit state",
    );
  }

  if (outcome.kind === "SUCCESS") {
    if (!outcome.responseId) {
      throw new FinalizerInvariantError("Success response ID is required");
    }
    return {
      status: "SUCCEEDED",
      creditStatus:
        invocation.creditStatus === "RESERVED" ? "CONSUMED" : "NOT_REQUIRED",
      creditDelta: 0,
      responseId: outcome.responseId,
      errorCode: null,
    };
  }

  return {
    status:
      outcome.errorCode === "PROVIDER_OUTCOME_UNKNOWN"
        ? "OUTCOME_UNKNOWN"
        : "FAILED",
    creditStatus:
      invocation.creditStatus === "RESERVED" ? "REFUNDED" : "NOT_REQUIRED",
    creditDelta: invocation.creditStatus === "RESERVED" ? 1 : 0,
    responseId: null,
    errorCode: outcome.errorCode,
  };
}

export function resolveInitialFinalizerLockMiss(input: {
  storedStatus: AiInvocationStatus | null;
  storedResponseId: string | null;
  localOutcome: FinalizerOutcome;
}): {
  status: Exclude<AiInvocationStatus, "RUNNING">;
  responseId: string | null;
} {
  if (input.storedStatus === null || input.storedStatus === "RUNNING") {
    throw new FinalizerInvariantError(
      "Finalizer lock miss did not resolve to a terminal invocation",
    );
  }
  if (
    (input.storedStatus === "SUCCEEDED") !==
    (input.storedResponseId !== null)
  ) {
    throw new FinalizerInvariantError(
      "Stored terminal invocation violates response invariant",
    );
  }
  if (
    input.storedStatus === "SUCCEEDED" &&
    input.localOutcome.kind === "SUCCESS" &&
    input.storedResponseId !== input.localOutcome.responseId
  ) {
    throw new FinalizerInvariantError(
      "Stored success response ID differs from the finalizer response ID",
    );
  }
  return {
    status: input.storedStatus,
    responseId: input.storedResponseId,
  };
}
