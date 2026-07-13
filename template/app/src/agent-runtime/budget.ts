import type { Prisma, UsageLedgerType } from "@prisma/client";
import { getUtcBudgetDate } from "./cost";

/** Returns the signed daily ledger total, including outstanding reservations. */
export async function getDailyCommittedCostMicros(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
): Promise<number> {
  const budgetDate = getUtcBudgetDate(now);
  const nextBudgetDate = new Date(budgetDate.getTime() + 24 * 60 * 60 * 1_000);
  const aggregate = await tx.usageLedger.aggregate({
    where: {
      userId,
      budgetDate: { gte: budgetDate, lt: nextBudgetDate },
    },
    _sum: { amountMicros: true },
  });
  return aggregate._sum.amountMicros ?? 0;
}

/** Creates one immutable ledger entry and relies on its unique run/type key. */
export async function createLedgerEntry(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    runId?: string;
    promptOptimizationJobId?: string;
    type: UsageLedgerType;
    amountMicros: number;
    now: Date;
    description: string;
  },
): Promise<void> {
  await tx.usageLedger.create({
    data: {
      userId: input.userId,
      runId: input.runId,
      promptOptimizationJobId: input.promptOptimizationJobId,
      type: input.type,
      amountMicros: input.amountMicros,
      budgetDate: getUtcBudgetDate(input.now),
      description: input.description,
    },
  });
}

/** Settles one prompt optimizer reservation exactly once. */
export async function settlePromptOptimizationBudget(
  tx: Prisma.TransactionClient,
  job: {
    id: string;
    userId: string;
    reservedCostMicros: number;
    actualCostMicros: number;
  },
  now: Date,
): Promise<void> {
  const existing = await tx.usageLedger.findUnique({
    where: {
      promptOptimizationJobId_type: {
        promptOptimizationJobId: job.id,
        type: "SETTLE",
      },
    },
    select: { id: true },
  });
  if (existing) return;
  await createLedgerEntry(tx, {
    userId: job.userId,
    promptOptimizationJobId: job.id,
    type: "SETTLE",
    amountMicros: job.actualCostMicros,
    now,
    description: "Actual prompt optimization usage settlement",
  });
  await createLedgerEntry(tx, {
    userId: job.userId,
    promptOptimizationJobId: job.id,
    type: "RELEASE",
    amountMicros: -job.reservedCostMicros,
    now,
    description: "Release prompt optimization reservation",
  });
}

/** Settles actual usage and releases the complete reservation exactly once. */
export async function settleRunBudget(
  tx: Prisma.TransactionClient,
  run: {
    id: string;
    userId: string;
    reservedCostMicros: number;
    actualCostMicros: number;
  },
  now: Date,
): Promise<void> {
  const existingSettlement = await tx.usageLedger.findUnique({
    where: { runId_type: { runId: run.id, type: "SETTLE" } },
    select: { id: true },
  });
  if (existingSettlement) return;
  await createLedgerEntry(tx, {
    userId: run.userId,
    runId: run.id,
    type: "SETTLE",
    amountMicros: run.actualCostMicros,
    now,
    description: "Actual model usage settlement",
  });
  await createLedgerEntry(tx, {
    userId: run.userId,
    runId: run.id,
    type: "RELEASE",
    amountMicros: -run.reservedCostMicros,
    now,
    description: "Release the run cost reservation",
  });
}
