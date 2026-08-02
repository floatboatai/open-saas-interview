import type { GeneratedSchedule } from "../../schedule";
import type {
  ModelPricing,
  ScheduleRequestTask,
} from "../domain/aiUsagePolicy";

export type ScheduleProviderUsage = {
  promptTokens?: number;
  cachedPromptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
};

export type ScheduleProviderMetadata = ScheduleProviderUsage & {
  model: string;
  providerRequestId?: string;
  providerResponseId?: string;
  latencyMs?: number;
};

export type ScheduleProviderResult = {
  schedule: GeneratedSchedule;
  metadata: ScheduleProviderMetadata;
};

export type ScheduleProviderQuote = {
  model: string;
  pricing: ModelPricing;
  estimatedPromptTokens: number;
  maxOutputTokens: number;
  reservedCostMicros: number;
};

export type PreparedScheduleCall = {
  quote: ScheduleProviderQuote;
  execute(): Promise<ScheduleProviderResult>;
};

export interface ScheduleProvider {
  prepare(input: {
    hours: number;
    tasks: ScheduleRequestTask[];
  }): PreparedScheduleCall;
}

export type ProviderFailureDisposition =
  | "SAFE_TO_REFUND"
  | "CHARGE_REPORTED_USAGE"
  | "OUTCOME_UNKNOWN";

export type ScheduleProviderErrorCode =
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_FAILED"
  | "INVALID_PROVIDER_RESPONSE";

export class ScheduleProviderError extends Error {
  constructor(
    public readonly code: ScheduleProviderErrorCode,
    public readonly disposition: ProviderFailureDisposition,
    message: string,
    public readonly metadata?: ScheduleProviderMetadata,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ScheduleProviderError";
  }
}

export type AiCallAdmission =
  | {
      kind: "new";
      callId: string;
      creditReserved: boolean;
      leaseExpiresAt: Date;
    }
  | {
      kind: "replay";
      callId: string;
      schedule: GeneratedSchedule;
    };

export type AiCallSettlement =
  | {
      kind: "SUCCESS";
      schedule: GeneratedSchedule;
      metadata: ScheduleProviderMetadata;
      actualCostMicros: number;
      costEstimated: boolean;
    }
  | {
      kind: "SAFE_FAILURE";
      errorCode: ScheduleProviderErrorCode;
      metadata?: ScheduleProviderMetadata;
    }
  | {
      kind: "BILLED_FAILURE";
      errorCode: ScheduleProviderErrorCode;
      metadata?: ScheduleProviderMetadata;
      actualCostMicros: number;
      costEstimated: boolean;
    }
  | {
      kind: "UNKNOWN";
      errorCode: ScheduleProviderErrorCode | "LEASE_EXPIRED_AFTER_PROVIDER";
      metadata?: ScheduleProviderMetadata;
    };

export type AiRecoveryResult = {
  callId: string;
  userId: string;
  requestId: string;
  operation: string;
  status: "FAILED" | "OUTCOME_UNKNOWN";
  errorCode: "LEASE_EXPIRED_BEFORE_PROVIDER" | "LEASE_EXPIRED_AFTER_PROVIDER";
  actualCostMicros: number;
};

export interface AiUsageStore {
  admit(input: {
    userId: string;
    requestId: string;
    requestHash: string;
    operation: string;
    quote: ScheduleProviderQuote;
    dailyBudgetMicros: number;
  }): Promise<AiCallAdmission>;

  claimProviderStart(input: {
    callId: string;
    userId: string;
    attemptId: string;
  }): Promise<boolean>;

  settle(input: {
    callId: string;
    userId: string;
    attemptId: string;
    settlement: AiCallSettlement;
  }): Promise<void>;

  recoverExpiredBatch(limit: number): Promise<AiRecoveryResult[]>;
}

export type AiTelemetryLevel = "info" | "warn" | "error";

export type AiTelemetryEvent = {
  name:
    | "ai.call.admitted"
    | "ai.call.replayed"
    | "ai.call.rejected"
    | "ai.provider.started"
    | "ai.call.succeeded"
    | "ai.call.failed"
    | "ai.call.outcome_unknown"
    | "ai.call.settlement_uncertain"
    | "ai.call.recovered";
  level: AiTelemetryLevel;
  userId: string;
  requestId?: string;
  callId?: string;
  operation: string;
  errorCode?: string;
  model?: string;
  providerRequestId?: string;
  providerResponseId?: string;
  latencyMs?: number;
  promptTokens?: number;
  cachedPromptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  reservedCostMicros?: number;
  actualCostMicros?: number;
  costOverrunMicros?: number;
  costEstimated?: boolean;
  retryAfterSeconds?: number;
};

export interface AiTelemetry {
  record(event: AiTelemetryEvent): void | Promise<void>;
}
