import type { AiControlScope } from "@prisma/client";
import { HttpError, prisma } from "wasp/server";
import type { RecoverStaleAiCallsJob } from "wasp/server/jobs";
import type {
  GetAiSpendGuardDashboard,
  UpdateAiSpendPolicy,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { getAdminAuthorizationFailure, type AdminContext } from "./admin-auth";
import { AI_OPERATION, PLATFORM_SCOPE_KEY } from "./constants";
import {
  ensurePolicyAndWindow,
  lockAiPolicies,
  OPERATION_SCOPE,
  PLATFORM_SCOPE,
  recoverStaleAiCalls,
  runSerializableTransaction,
  startOfUtcDay,
} from "./guard";

const scopeSchema = z.enum([PLATFORM_SCOPE, OPERATION_SCOPE]);
const updateAiSpendPolicyInputSchema = z.object({
  scope: scopeSchema,
  scopeKey: z.string(),
  enabled: z.boolean(),
  dailyBudgetMicroUsd: z.string().regex(/^\d+$/),
  reason: z.string().trim().min(3).max(500),
});

type UpdateAiSpendPolicyInput = z.infer<typeof updateAiSpendPolicyInputSchema>;
type PolicySnapshot = {
  enabled: boolean;
  dailyBudgetMicroUsd: string;
};

type DashboardPolicy = PolicySnapshot & {
  scope: AiControlScope;
  scopeKey: string;
  periodStart: Date;
  budgetMicroUsd: string;
  spentMicroUsd: string;
  reservedMicroUsd: string;
  remainingMicroUsd: string;
};

type DashboardCall = {
  id: string;
  createdAt: Date;
  operation: string;
  status: string;
  model: string;
  reservedMicroUsd: string;
  actualMicroUsd: string | null;
  settledMicroUsd: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  errorCode: string | null;
  userReference: string;
};

type DashboardAudit = {
  id: string;
  createdAt: Date;
  actorUserId: string | null;
  scope: AiControlScope;
  scopeKey: string;
  action: string;
  before: unknown;
  after: unknown;
  reason: string;
  aiCallId: string | null;
};

export type AiSpendGuardDashboard = {
  policies: DashboardPolicy[];
  calls: DashboardCall[];
  audits: DashboardAudit[];
};

function requireAdmin(
  context: AdminContext,
): asserts context is { user: { id: string; isAdmin: true } } {
  const failure = getAdminAuthorizationFailure(context);
  if (failure) {
    throw new HttpError(failure.statusCode, failure.message, {
      code: failure.code,
    });
  }
}

function normalizeScopeKey(scope: AiControlScope, scopeKey: string): string {
  if (scope === PLATFORM_SCOPE && scopeKey === PLATFORM_SCOPE_KEY) {
    return PLATFORM_SCOPE_KEY;
  }
  if (scope === OPERATION_SCOPE && scopeKey === AI_OPERATION) {
    return AI_OPERATION;
  }
  throw new HttpError(400, "Unsupported AI policy scope", {
    code: "AI_POLICY_SCOPE_INVALID",
  });
}

function policySnapshot(policy: {
  enabled: boolean;
  dailyBudgetMicroUsd: bigint;
}): PolicySnapshot {
  return {
    enabled: policy.enabled,
    dailyBudgetMicroUsd: policy.dailyBudgetMicroUsd.toString(),
  };
}

export const getAiSpendGuardDashboard: GetAiSpendGuardDashboard<
  void,
  AiSpendGuardDashboard
> = async (_args, context) => {
  requireAdmin(context);
  const periodStart = startOfUtcDay(new Date());

  return runSerializableTransaction(prisma, async (tx) => {
    await lockAiPolicies(tx, AI_OPERATION);
    await ensurePolicyAndWindow(
      tx,
      PLATFORM_SCOPE,
      PLATFORM_SCOPE_KEY,
      periodStart,
    );
    await ensurePolicyAndWindow(tx, OPERATION_SCOPE, AI_OPERATION, periodStart);

    const [policies, windows, calls, audits] = await Promise.all([
      tx.aiSpendPolicy.findMany({
        where: {
          OR: [
            { scope: PLATFORM_SCOPE, scopeKey: PLATFORM_SCOPE_KEY },
            { scope: OPERATION_SCOPE, scopeKey: AI_OPERATION },
          ],
        },
        orderBy: [{ scope: "asc" }, { scopeKey: "asc" }],
      }),
      tx.aiSpendWindow.findMany({
        where: {
          periodStart,
          OR: [
            { scope: PLATFORM_SCOPE, scopeKey: PLATFORM_SCOPE_KEY },
            { scope: OPERATION_SCOPE, scopeKey: AI_OPERATION },
          ],
        },
      }),
      tx.aiCall.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          createdAt: true,
          userId: true,
          operation: true,
          status: true,
          model: true,
          reservedMicroUsd: true,
          actualMicroUsd: true,
          settledMicroUsd: true,
          inputTokens: true,
          outputTokens: true,
          latencyMs: true,
          errorCode: true,
        },
      }),
      tx.aiControlAudit.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    const windowByScope = new Map(
      windows.map((window) => [`${window.scope}:${window.scopeKey}`, window]),
    );

    return {
      policies: policies.map((policy): DashboardPolicy => {
        const window = windowByScope.get(`${policy.scope}:${policy.scopeKey}`);
        if (!window) {
          throw new Error(`Missing current window for policy ${policy.id}`);
        }
        const remaining =
          window.budgetMicroUsd -
          window.spentMicroUsd -
          window.reservedMicroUsd;
        return {
          scope: policy.scope,
          scopeKey: policy.scopeKey,
          enabled: policy.enabled,
          dailyBudgetMicroUsd: policy.dailyBudgetMicroUsd.toString(),
          periodStart: window.periodStart,
          budgetMicroUsd: window.budgetMicroUsd.toString(),
          spentMicroUsd: window.spentMicroUsd.toString(),
          reservedMicroUsd: window.reservedMicroUsd.toString(),
          remainingMicroUsd: (remaining > 0n ? remaining : 0n).toString(),
        };
      }),
      calls: calls.map((call) => ({
        id: call.id,
        createdAt: call.createdAt,
        operation: call.operation,
        status: call.status,
        model: call.model,
        reservedMicroUsd: call.reservedMicroUsd.toString(),
        actualMicroUsd: call.actualMicroUsd?.toString() ?? null,
        settledMicroUsd: call.settledMicroUsd?.toString() ?? null,
        inputTokens: call.inputTokens,
        outputTokens: call.outputTokens,
        latencyMs: call.latencyMs,
        errorCode: call.errorCode,
        userReference: call.userId.slice(0, 8),
      })),
      audits: audits.map((audit) => ({
        id: audit.id,
        createdAt: audit.createdAt,
        actorUserId: audit.actorUserId,
        scope: audit.scope,
        scopeKey: audit.scopeKey,
        action: audit.action,
        before: audit.before,
        after: audit.after,
        reason: audit.reason,
        aiCallId: audit.aiCallId,
      })),
    };
  });
};

export const updateAiSpendPolicy: UpdateAiSpendPolicy<
  UpdateAiSpendPolicyInput,
  PolicySnapshot
> = async (rawArgs, context) => {
  requireAdmin(context);
  const input = ensureArgsSchemaOrThrowHttpError(
    updateAiSpendPolicyInputSchema,
    rawArgs,
  );
  const scopeKey = normalizeScopeKey(input.scope, input.scopeKey);
  const dailyBudgetMicroUsd = BigInt(input.dailyBudgetMicroUsd);

  return runSerializableTransaction(prisma, async (tx) => {
    await lockAiPolicies(
      tx,
      input.scope === OPERATION_SCOPE ? scopeKey : undefined,
    );
    const periodStart = startOfUtcDay(new Date());
    await ensurePolicyAndWindow(tx, input.scope, scopeKey, periodStart);
    const current = await tx.aiSpendPolicy.findUniqueOrThrow({
      where: { scope_scopeKey: { scope: input.scope, scopeKey } },
      select: { enabled: true, dailyBudgetMicroUsd: true },
    });
    const before = policySnapshot(current);
    const after = { enabled: input.enabled, dailyBudgetMicroUsd };

    const updated = await tx.aiSpendPolicy.update({
      where: { scope_scopeKey: { scope: input.scope, scopeKey } },
      data: after,
      select: { enabled: true, dailyBudgetMicroUsd: true },
    });
    await tx.aiSpendWindow.update({
      where: {
        scope_scopeKey_periodStart: {
          scope: input.scope,
          scopeKey,
          periodStart,
        },
      },
      data: { budgetMicroUsd: dailyBudgetMicroUsd },
    });
    const afterSnapshot = policySnapshot(updated);
    await tx.aiControlAudit.create({
      data: {
        actorUserId: context.user.id,
        scope: input.scope,
        scopeKey,
        action: "UPDATE_POLICY",
        before,
        after: afterSnapshot,
        reason: input.reason,
      },
    });
    return afterSnapshot;
  });
};

export const recoverStaleAiCallsJob: RecoverStaleAiCallsJob<
  never,
  void
> = async () => {
  const recovered = await recoverStaleAiCalls();
  if (recovered > 0) {
    console.warn(`Recovered ${recovered} stale AI call(s)`);
  }
};
