export type AiUsageBreakdownInput = {
  key: string | null;
  totalCalls: number;
  totalEstimatedCostCents?: number | null;
  totalTokens?: number | null;
  averageDurationMs?: number | null;
};

export type AiUsageBreakdown = {
  key: string;
  totalCalls: number;
  totalEstimatedCostCents: number;
  totalTokens: number;
  averageDurationMs: number;
};

export type AiUsageSummary = {
  totalCalls: number;
  succeededCalls: number;
  failedCalls: number;
  rateLimitedCalls: number;
  insufficientCreditCalls: number;
  pendingCalls: number;
  totalEstimatedCostCents: number;
  totalTokens: number;
  averageDurationMs: number;
  byOperation: AiUsageBreakdown[];
  byProvider: AiUsageBreakdown[];
  byModel: AiUsageBreakdown[];
};

export type AiUsageSummaryInput = {
  totalCalls: number;
  succeededCalls: number;
  failedCalls: number;
  rateLimitedCalls: number;
  insufficientCreditCalls: number;
  pendingCalls: number;
  totalEstimatedCostCents: number | null;
  totalTokens: number | null;
  averageDurationMs: number | null;
  byOperation?: AiUsageBreakdownInput[];
  byProvider?: AiUsageBreakdownInput[];
  byModel?: AiUsageBreakdownInput[];
};

export type AiUsageCreatedAtWhere = {
  createdAt?: {
    gte?: Date;
    lte?: Date;
  };
};

export function buildAiUsageCreatedAtWhere({
  from,
  to,
}: {
  from?: Date;
  to?: Date;
}): AiUsageCreatedAtWhere {
  if (!from && !to) {
    return {};
  }

  return {
    createdAt: {
      ...(from ? { gte: from } : {}),
      ...(to ? { lte: to } : {}),
    },
  };
}

export function buildAiUsageSummary({
  totalCalls,
  succeededCalls,
  failedCalls,
  rateLimitedCalls,
  insufficientCreditCalls,
  pendingCalls,
  totalEstimatedCostCents,
  totalTokens,
  averageDurationMs,
  byOperation = [],
  byProvider = [],
  byModel = [],
}: AiUsageSummaryInput): AiUsageSummary {
  return {
    totalCalls,
    succeededCalls,
    failedCalls,
    rateLimitedCalls,
    insufficientCreditCalls,
    pendingCalls,
    totalEstimatedCostCents: totalEstimatedCostCents ?? 0,
    totalTokens: totalTokens ?? 0,
    averageDurationMs: averageDurationMs ?? 0,
    byOperation: normalizeBreakdown(byOperation),
    byProvider: normalizeBreakdown(byProvider),
    byModel: normalizeBreakdown(byModel),
  };
}

function normalizeBreakdown(
  breakdown: AiUsageBreakdownInput[],
): AiUsageBreakdown[] {
  return breakdown.map(
    ({
      key,
      totalCalls,
      totalEstimatedCostCents,
      totalTokens,
      averageDurationMs,
    }) => ({
      key: key ?? "unknown",
      totalCalls,
      totalEstimatedCostCents: totalEstimatedCostCents ?? 0,
      totalTokens: totalTokens ?? 0,
      averageDurationMs: averageDurationMs ?? 0,
    }),
  );
}
