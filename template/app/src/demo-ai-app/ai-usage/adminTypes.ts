export const AI_USAGE_PERIODS = [
  "TODAY",
  "LAST_7_DAYS",
  "LAST_30_DAYS",
] as const;

export type AiUsagePeriod = (typeof AI_USAGE_PERIODS)[number];

export const AI_CALL_STATUSES = [
  "RESERVED",
  "PROVIDER_STARTED",
  "SUCCEEDED",
  "FAILED",
  "OUTCOME_UNKNOWN",
] as const;

export type AiCallStatus = (typeof AI_CALL_STATUSES)[number];

export type AdminAiUsageInput = {
  page?: number;
  pageSize?: number;
  period?: AiUsagePeriod;
  status?: AiCallStatus;
  operation?: string;
  search?: string;
};

export type AdminAiUsageSummary = {
  totalCalls: number;
  succeededCalls: number;
  failedCalls: number;
  unknownCalls: number;
  activeCalls: number;
  successRate: number;
  totalTokens: number;
  averageLatencyMs: number | null;
  budgetLimitMicros: number;
  budgetReservedMicros: number;
  budgetSpentMicros: number;
  budgetUserDays: number;
};

export type AdminAiCallRow = {
  id: string;
  createdAt: string;
  updatedAt: string;
  providerStartedAt: string | null;
  leaseExpiresAt: string;
  completedAt: string | null;
  operation: string;
  requestId: string;
  status: AiCallStatus;
  creditReserved: boolean;
  creditCharged: boolean;
  providerAttemptId: string | null;
  pricingVersion: string;
  reservedCostMicros: number;
  actualCostMicros: number | null;
  costEstimated: boolean;
  costOverrunMicros: number;
  model: string | null;
  providerRequestId: string | null;
  providerResponseId: string | null;
  promptTokens: number | null;
  cachedPromptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  latencyMs: number | null;
  errorCode: string | null;
  user: {
    id: string;
    email: string | null;
    username: string | null;
  };
};

export type AdminAiUsageOutput = {
  generatedAt: string;
  period: {
    key: AiUsagePeriod;
    from: string;
    to: string;
  };
  summary: AdminAiUsageSummary;
  calls: AdminAiCallRow[];
  operations: string[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
};
