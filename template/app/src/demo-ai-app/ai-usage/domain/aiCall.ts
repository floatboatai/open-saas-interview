export type AiCallStatus =
  | "RESERVED"
  | "PROVIDER_STARTED"
  | "SUCCEEDED"
  | "FAILED"
  | "OUTCOME_UNKNOWN";

export type AiRecoveryDecision =
  | {
      status: "FAILED";
      errorCode: "LEASE_EXPIRED_BEFORE_PROVIDER";
      refundCredit: true;
      chargeReservedCost: false;
    }
  | {
      status: "OUTCOME_UNKNOWN";
      errorCode: "LEASE_EXPIRED_AFTER_PROVIDER";
      refundCredit: false;
      chargeReservedCost: true;
    };

export type AiUsageErrorCode =
  | "INVALID_INPUT"
  | "NO_CREDITS"
  | "BUDGET_EXCEEDED"
  | "RATE_LIMITED"
  | "CONCURRENT_LIMIT"
  | "IDEMPOTENCY_CONFLICT"
  | "REQUEST_IN_PROGRESS"
  | "REQUEST_ALREADY_FAILED"
  | "OUTCOME_UNKNOWN"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_FAILED"
  | "INVALID_PROVIDER_RESPONSE"
  | "SETTLEMENT_UNCERTAIN"
  | "TRANSACTION_CONFLICT";

export class AiUsageError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: AiUsageErrorCode,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "AiUsageError";
  }
}

export class AiUsageInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiUsageInvariantError";
  }
}

export type AiSettlementAccountingInput =
  | {
      kind: "SUCCESS";
      actualCostMicros: number;
      costEstimated: boolean;
    }
  | { kind: "SAFE_FAILURE"; errorCode: string }
  | {
      kind: "BILLED_FAILURE";
      errorCode: string;
      actualCostMicros: number;
      costEstimated: boolean;
    }
  | { kind: "UNKNOWN"; errorCode: string };

export type AiSettlementAccounting = {
  status: "SUCCEEDED" | "FAILED" | "OUTCOME_UNKNOWN";
  actualCostMicros: number;
  costEstimated: boolean;
  refundCredit: boolean;
  errorCode: string | null;
};

export function accountingForSettlement(
  reservedCostMicros: number,
  settlement: AiSettlementAccountingInput,
): AiSettlementAccounting {
  assertMoneyAmount(reservedCostMicros, "reserved AI cost");

  if (settlement.kind === "SUCCESS") {
    assertMoneyAmount(settlement.actualCostMicros, "actual AI cost");
    return {
      status: "SUCCEEDED",
      actualCostMicros: settlement.actualCostMicros,
      costEstimated: settlement.costEstimated,
      refundCredit: false,
      errorCode: null,
    };
  }
  if (settlement.kind === "SAFE_FAILURE") {
    return {
      status: "FAILED",
      actualCostMicros: 0,
      costEstimated: false,
      refundCredit: true,
      errorCode: settlement.errorCode,
    };
  }
  if (settlement.kind === "BILLED_FAILURE") {
    assertMoneyAmount(settlement.actualCostMicros, "failed AI call cost");
    return {
      status: "FAILED",
      actualCostMicros: settlement.actualCostMicros,
      costEstimated: settlement.costEstimated,
      refundCredit: true,
      errorCode: settlement.errorCode,
    };
  }
  return {
    status: "OUTCOME_UNKNOWN",
    actualCostMicros: reservedCostMicros,
    costEstimated: true,
    refundCredit: false,
    errorCode: settlement.errorCode,
  };
}

export function assertMoneyAmount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647) {
    throw new AiUsageInvariantError(`Invalid ${label}`);
  }
}

export function recoveryDecisionFor(
  status: AiCallStatus,
): AiRecoveryDecision | undefined {
  if (status === "RESERVED") {
    return {
      status: "FAILED",
      errorCode: "LEASE_EXPIRED_BEFORE_PROVIDER",
      refundCredit: true,
      chargeReservedCost: false,
    };
  }
  if (status === "PROVIDER_STARTED") {
    return {
      status: "OUTCOME_UNKNOWN",
      errorCode: "LEASE_EXPIRED_AFTER_PROVIDER",
      refundCredit: false,
      chargeReservedCost: true,
    };
  }
  return undefined;
}
